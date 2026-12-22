& {
  $ErrorActionPreference = "Stop"
  $ProgressPreference = "SilentlyContinue"
  Set-StrictMode -Version 3.0

  $nodeDistributionUrl = "https://nodejs.org/download/release"
  $temporaryDirectory = $null
  $previousSecurityProtocol = $null
  $securityProtocolChanged = $false
  $previousPath = $null
  $pathChanged = $false
  $locationPushed = $false
  $foregroundWizardEnvironmentExisted = Test-Path Env:RELMIO_FOREGROUND_WIZARD
  $previousForegroundWizardEnvironment = if ($foregroundWizardEnvironmentExisted) {
    [Environment]::GetEnvironmentVariable("RELMIO_FOREGROUND_WIZARD", "Process")
  } else {
    $null
  }

  function Write-RelmioInstallerMessage {
    param([Parameter(Mandatory = $true)][string]$Message)

    Write-Host "Relmio installer: $Message"
  }

  function Save-RelmioHttpsFile {
    param(
      [Parameter(Mandatory = $true)][string]$Uri,
      [Parameter(Mandatory = $true)][string]$Destination
    )

    if (-not $Uri.StartsWith("https://", [System.StringComparison]::Ordinal)) {
      throw "Refusing to download from a non-HTTPS address."
    }

    # On some networks part of all new connections never open. Waiting does not help, a new one does.
    # The timeout ends once the server answers, so it does not limit the download itself.
    for ($attempt = 1; ; $attempt++) {
      try {
        Invoke-WebRequest `
          -Uri $Uri `
          -OutFile $Destination `
          -UseBasicParsing `
          -MaximumRedirection 0 `
          -TimeoutSec 20 `
          -ErrorAction Stop
        return
      } catch {
        # An error page, a rejected certificate or a local problem would only repeat.
        $failure = $_.Exception
        $timedOut = $failure -is [System.OperationCanceledException] -or
          ($failure -is [System.Net.WebException] -and $failure.Status -eq "Timeout")
        $neverOpened = $failure.InnerException -is [System.Net.Sockets.SocketException]
        if ($attempt -eq 9 -or -not ($timedOut -or $neverOpened)) {
          throw
        }
        Write-RelmioInstallerMessage "The connection stalled. Trying again..."
        Start-Sleep -Seconds 1
      }
    }
  }

  # Node.js floors from the security release of 2026-12-09 and, for 26, the JSON.parse fix of
  # 2026-12-17 (https://nodejs.org/en/blog/vulnerability).
  # Only lines 24 and 26 are reused. Raise both floors with each Node.js security release.
  $patchedNodeFloors = @{ 24 = @(24, 0); 26 = @(15, 1) }

  # Returns why a Node.js version cannot be reused, or $null when it can.
  function Get-RelmioNodeVersionProblem {
    param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$VersionText)

    $major = 0
    $minor = 0
    $patch = 0
    if ($VersionText -notmatch '^v(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)$' -or
        -not [int]::TryParse($Matches["major"], [ref]$major) -or
        -not [int]::TryParse($Matches["minor"], [ref]$minor) -or
        -not [int]::TryParse($Matches["patch"], [ref]$patch)) {
      return "Installed Node.js reported a version Relmio does not recognize"
    }
    if (-not $patchedNodeFloors.ContainsKey($major)) {
      return "Installed Node.js $VersionText is not Node.js 24 or 26, the release lines Relmio reuses"
    }
    $floor = $patchedNodeFloors[$major]
    if ($minor -gt $floor[0] -or ($minor -eq $floor[0] -and $patch -ge $floor[1])) {
      return $null
    }
    return "Installed Node.js $VersionText is older than the patched $major.$($floor[0]).$($floor[1])"
  }

  try {
    Push-Location -LiteralPath $HOME
    $locationPushed = $true
    # Reuse only the node program this shell runs, found on an absolute PATH entry, and the
    # npx beside it, so npm and Relmio run on the runtime that was checked.
    $nodeCommand = Get-Command "node" -ErrorAction SilentlyContinue | Select-Object -First 1

    if ($null -ne $nodeCommand) {
      $onWindows = [IO.Path]::DirectorySeparatorChar -eq [char]"\"
      $absolutePathPattern = if ($onWindows) { '^(?:[A-Za-z]:[\\/]|[\\/]{2})' } else { '^/' }
      $npxName = if ($onWindows) { "npx.cmd" } else { "npx" }
      $installedNodeVersion = ""
      $nodeProblem = $null
      if ($nodeCommand.CommandType -ne "Application") {
        $nodeProblem = "The node command is not a program file"
      } elseif ($nodeCommand.Source -notmatch $absolutePathPattern) {
        # A node found through a relative PATH entry can have a relative Source, which this
        # script cannot test from the home folder it moved to.
        $nodeProblem = "The node command comes from a relative PATH entry"
      } elseif (-not (Test-Path -LiteralPath $nodeCommand.Source -PathType Leaf)) {
        $nodeProblem = "The node command is not a program file"
      } else {
        $nodeDirectory = Split-Path -Parent $nodeCommand.Source
        $absolutePathEntries = @(
          $env:PATH.Split([IO.Path]::PathSeparator) |
            ForEach-Object { $_.Trim('"') } |
            Where-Object { $_ -match $absolutePathPattern } |
            ForEach-Object { $_.TrimEnd("\", "/") }
        )
        if ($absolutePathEntries -notcontains $nodeDirectory.TrimEnd("\", "/")) {
          $nodeProblem = "The node command comes from a relative PATH entry"
        }
      }
      if ($null -eq $nodeProblem) {
        $installedNodeVersion = & $nodeCommand.Source --version 2>$null
        $installedNodeVersion = if ($LASTEXITCODE -eq 0) { ([string]$installedNodeVersion).Trim() } else { "" }
        $nodeProblem = Get-RelmioNodeVersionProblem -VersionText $installedNodeVersion
      }
      if ($null -ne $nodeProblem) {
        Write-RelmioInstallerMessage "$nodeProblem; using a verified temporary runtime."
      } elseif (-not (Test-Path -LiteralPath (Join-Path $nodeDirectory $npxName) -PathType Leaf)) {
        Write-RelmioInstallerMessage "Installed Node.js $installedNodeVersion has no $npxName in its folder; using a verified temporary runtime."
      } else {
        Write-RelmioInstallerMessage "Using installed Node.js $installedNodeVersion runtime."
        Write-RelmioInstallerMessage "Starting the newest Relmio wizard. Please wait..."
        [Environment]::SetEnvironmentVariable("RELMIO_FOREGROUND_WIZARD", "1", "Process")
        # One npm connection: some networks stall npm's default burst of up to 15.
        & (Join-Path $nodeDirectory $npxName) --yes --ignore-scripts --maxsockets=1 relmio@latest
        $relmioStatus = $LASTEXITCODE
        if ($relmioStatus -ne 0) {
          throw "Relmio finished with status $relmioStatus."
        }
        return
      }
    }

    $windowsArchitecture = if (
      -not [string]::IsNullOrWhiteSpace($env:PROCESSOR_ARCHITEW6432)
    ) {
      $env:PROCESSOR_ARCHITEW6432
    } else {
      $env:PROCESSOR_ARCHITECTURE
    }

    $nodeArchitecture = switch ($windowsArchitecture.ToUpperInvariant()) {
      "AMD64" { "x64"; break }
      "ARM64" { "arm64"; break }
      default {
        throw "Unsupported CPU architecture. Relmio supports Windows x64 and ARM64."
      }
    }

    $previousSecurityProtocol = [Net.ServicePointManager]::SecurityProtocol
    [Net.ServicePointManager]::SecurityProtocol = $previousSecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $securityProtocolChanged = $true

    $temporaryDirectory = Join-Path `
      ([IO.Path]::GetTempPath()) `
      ("relmio-" + [Guid]::NewGuid().ToString("N"))
    [IO.Directory]::CreateDirectory($temporaryDirectory) | Out-Null

    $manifestPath = Join-Path $temporaryDirectory "SHASUMS256.txt"
    $manifestUrl = "https://nodejs.org/download/release/latest-v24.x/SHASUMS256.txt"

    Write-RelmioInstallerMessage "[1/4] Installing a temporary Node.js 24 runtime. Please wait; this does not install Node.js system-wide."
    Write-RelmioInstallerMessage "[2/4] Downloading the official Node.js checksum manifest and runtime. Please wait..."
    Save-RelmioHttpsFile -Uri $manifestUrl -Destination $manifestPath

    $manifestPattern = '^(?<checksum>[0-9A-Fa-f]{64})\s+(?<filename>node-(?<version>v24\.\d+\.\d+)-win-(?<architecture>x64|arm64)\.zip)$'
    $runtimeEntries = @(
      foreach ($line in Get-Content -LiteralPath $manifestPath) {
        if ($line -match $manifestPattern -and $Matches["architecture"] -eq $nodeArchitecture) {
          [PSCustomObject]@{
            Checksum = $Matches["checksum"].ToLowerInvariant()
            Filename = $Matches["filename"]
            Version = $Matches["version"]
          }
        }
      }
    )

    if ($runtimeEntries.Count -ne 1) {
      throw "The Node.js manifest did not contain exactly one supported Windows runtime."
    }

    $runtime = $runtimeEntries[0]
    if ($null -ne (Get-RelmioNodeVersionProblem -VersionText $runtime.Version)) {
      throw "The Node.js manifest offered $($runtime.Version), which is older than the patched 24.24.0."
    }
    $archivePath = Join-Path $temporaryDirectory $runtime.Filename
    $archiveUrl = "$nodeDistributionUrl/$($runtime.Version)/$($runtime.Filename)"
    Save-RelmioHttpsFile -Uri $archiveUrl -Destination $archivePath

    Write-RelmioInstallerMessage "[3/4] Verifying the Node.js SHA-256 checksum. Please wait..."
    $actualChecksum = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if (-not [string]::Equals($actualChecksum, $runtime.Checksum, [StringComparison]::Ordinal)) {
      throw "Node.js download checksum did not match; nothing was executed."
    }
    Write-RelmioInstallerMessage "Verified Node.js download."

    Write-RelmioInstallerMessage "[4/4] Extracting the verified temporary Node.js 24 runtime. Please wait..."
    Expand-Archive -LiteralPath $archivePath -DestinationPath $temporaryDirectory -Force
    $archiveRoot = [IO.Path]::GetFileNameWithoutExtension($runtime.Filename)
    $nodeBinary = Join-Path $temporaryDirectory "$archiveRoot\node.exe"
    $npxCli = Join-Path $temporaryDirectory "$archiveRoot\node_modules\npm\bin\npx-cli.js"

    if (-not (Test-Path -LiteralPath $nodeBinary -PathType Leaf)) {
      throw "The verified Node.js archive did not contain its runtime."
    }
    if (-not (Test-Path -LiteralPath $npxCli -PathType Leaf)) {
      throw "The verified Node.js archive did not contain npm."
    }

    Write-RelmioInstallerMessage "Starting the newest Relmio wizard. Please wait..."
    [Environment]::SetEnvironmentVariable("RELMIO_FOREGROUND_WIZARD", "1", "Process")
    # npm's .cmd bin shims call `node` from PATH, so expose the portable runtime to the child.
    $previousPath = $env:Path
    $pathChanged = $true
    $env:Path = (Split-Path -Parent $nodeBinary) + [IO.Path]::PathSeparator + $env:Path
    & $nodeBinary $npxCli --yes --ignore-scripts --maxsockets=1 relmio@latest
    $relmioStatus = $LASTEXITCODE
    if ($relmioStatus -ne 0) {
      throw "Relmio finished with status $relmioStatus."
    }
  } catch {
    throw "Relmio installer: $($_.Exception.Message)"
  } finally {
    if ($locationPushed) {
      Pop-Location
    }
    if ($pathChanged) {
      $env:Path = $previousPath
    }
    try {
      if ($null -ne $temporaryDirectory -and (Test-Path -LiteralPath $temporaryDirectory)) {
        for ($attempt = 1; $attempt -le 3; $attempt++) {
          try {
            Remove-Item -LiteralPath $temporaryDirectory -Recurse -Force -ErrorAction Stop
            break
          } catch {
            if ($attempt -eq 3) {
              Write-RelmioInstallerMessage "Temporary installer files remain at `"$temporaryDirectory`"; you can delete this directory."
            } else {
              Start-Sleep -Seconds 1
            }
          }
        }
      }
    } finally {
      try {
        if ($securityProtocolChanged) {
          [Net.ServicePointManager]::SecurityProtocol = $previousSecurityProtocol
        }
      } finally {
        if ($foregroundWizardEnvironmentExisted) {
          [Environment]::SetEnvironmentVariable("RELMIO_FOREGROUND_WIZARD", $previousForegroundWizardEnvironment, "Process")
        } else {
          Remove-Item Env:RELMIO_FOREGROUND_WIZARD -ErrorAction SilentlyContinue
        }
      }
    }
  }
}
