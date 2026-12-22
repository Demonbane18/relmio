@echo off
setlocal EnableExtensions DisableDelayedExpansion

set "RELMIO_EXIT_CODE=1"
call :main
set "RELMIO_EXIT_CODE=%errorlevel%"

:cleanup
if defined RELMIO_TEMPORARY_DIRECTORY if exist "%RELMIO_TEMPORARY_DIRECTORY%\" (
  call :remove_temporary_directory
  if errorlevel 1 (
    >&2 echo Relmio installer: Temporary installer files remain at "%RELMIO_TEMPORARY_DIRECTORY%"; you can delete this directory.
  )
)
if defined RELMIO_DIRECTORY_PUSHED (
  popd
  set "RELMIO_DIRECTORY_PUSHED="
)
if defined RELMIO_SELF_DELETE if /i "%RELMIO_SELF_DELETE%"=="%~f0" (
  start "" /b "%ComSpec%" /d /q /c ""%SystemRoot%\System32\ping.exe" 127.0.0.1 -n 2 >nul 2>&1 & del /q ^"%~f0^" >nul 2>&1"
)
endlocal & exit /b %RELMIO_EXIT_CODE%

:main
set "RELMIO_SYSTEM32=%SystemRoot%\System32"
set "RELMIO_CURL=%RELMIO_SYSTEM32%\curl.exe"
set "RELMIO_CERTUTIL=%RELMIO_SYSTEM32%\certutil.exe"
set "RELMIO_TAR=%RELMIO_SYSTEM32%\tar.exe"
set "RELMIO_WHERE=%RELMIO_SYSTEM32%\where.exe"
set "RELMIO_FINDSTR=%RELMIO_SYSTEM32%\findstr.exe"
set "RELMIO_TEMPORARY_DIRECTORY="
pushd "%USERPROFILE%"
if errorlevel 1 (
  call :failure "Could not open your profile directory."
  exit /b 1
)
set "RELMIO_DIRECTORY_PUSHED=1"

call :findnode
if not errorlevel 1 goto :use_installed_node
if defined RELMIO_NODE_REJECT_REASON call :message "%RELMIO_NODE_REJECT_REASON%; using a verified temporary runtime."
goto :portable_runtime

:use_installed_node
call :message "Using installed Node.js %RELMIO_INSTALLED_NODE_VERSION% runtime."
call :message "Starting the newest Relmio wizard. Please wait..."
set "RELMIO_FOREGROUND_WIZARD=1"
rem One npm connection: some networks stall npm's default burst of up to 15.
call "%RELMIO_INSTALLED_NPX%" --yes --ignore-scripts --maxsockets=1 relmio@latest
set "RELMIO_CHILD_EXIT_CODE=%errorlevel%"
set "RELMIO_FOREGROUND_WIZARD="
exit /b %RELMIO_CHILD_EXIT_CODE%

:portable_runtime
call :needtool "%RELMIO_CURL%" "curl.exe is required to download the temporary Node.js runtime."
if errorlevel 1 exit /b 1
call :needtool "%RELMIO_CERTUTIL%" "certutil.exe is required to verify the temporary Node.js runtime."
if errorlevel 1 exit /b 1
call :needtool "%RELMIO_TAR%" "tar.exe is required to extract the temporary Node.js runtime."
if errorlevel 1 exit /b 1
call :needtool "%RELMIO_WHERE%" "where.exe is required to find an installed Node.js runtime."
if errorlevel 1 exit /b 1
call :needtool "%RELMIO_FINDSTR%" "findstr.exe is required to validate Node.js version and checksum output."
if errorlevel 1 exit /b 1

set "RELMIO_ARCHITECTURE=%PROCESSOR_ARCHITEW6432%"
if not defined RELMIO_ARCHITECTURE set "RELMIO_ARCHITECTURE=%PROCESSOR_ARCHITECTURE%"
if /i "%RELMIO_ARCHITECTURE%"=="AMD64" set "RELMIO_NODE_ARCHITECTURE=x64"
if /i "%RELMIO_ARCHITECTURE%"=="ARM64" set "RELMIO_NODE_ARCHITECTURE=arm64"
if not defined RELMIO_NODE_ARCHITECTURE (
  call :failure "Unsupported CPU architecture. Relmio supports Windows x64 and ARM64."
  exit /b 1
)

set "RELMIO_CANDIDATE_DIRECTORY=%TEMP%\relmio-%RANDOM%%RANDOM%%RANDOM%"
for %%I in ("%RELMIO_CANDIDATE_DIRECTORY%") do set "RELMIO_CANDIDATE_DIRECTORY=%%~fI"
mkdir "%RELMIO_CANDIDATE_DIRECTORY%" >nul 2>&1
if errorlevel 1 (
  call :failure "Could not create a temporary directory for the Node.js runtime."
  exit /b 1
)
set "RELMIO_TEMPORARY_DIRECTORY=%RELMIO_CANDIDATE_DIRECTORY%"

rem Official SHA-256 values of the Node.js 24.24.0 Windows archives (security release of 2026-12-09).
set "RELMIO_NODE_VERSION=v24.24.0"
set "RELMIO_ARCHIVE_NAME=node-%RELMIO_NODE_VERSION%-win-%RELMIO_NODE_ARCHITECTURE%.zip"
set "RELMIO_EXPECTED_CHECKSUM="
if /i "%RELMIO_NODE_ARCHITECTURE%"=="x64" set "RELMIO_EXPECTED_CHECKSUM=97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc"
if /i "%RELMIO_NODE_ARCHITECTURE%"=="arm64" set "RELMIO_EXPECTED_CHECKSUM=e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f"
if not defined RELMIO_EXPECTED_CHECKSUM (
  call :failure "No reviewed Node.js checksum is available for this architecture."
  exit /b 1
)
set "RELMIO_ARCHIVE_PATH=%RELMIO_TEMPORARY_DIRECTORY%\%RELMIO_ARCHIVE_NAME%"
set "RELMIO_ARCHIVE_URL=https://nodejs.org/download/release/%RELMIO_NODE_VERSION%/%RELMIO_ARCHIVE_NAME%"
call :message "[1/4] Installing a temporary Node.js 24 runtime. Please wait; this does not install Node.js system-wide."
call :message "[2/4] Downloading the reviewed official Node.js runtime. Please wait..."
call :download
if %errorlevel% neq 0 (
  call :failure "Could not download the official Node.js runtime. Check your HTTPS connection and try again."
  exit /b 1
)

call :message "[3/4] Verifying the Node.js SHA-256 checksum. Please wait..."
set "RELMIO_HASH_OUTPUT=%RELMIO_TEMPORARY_DIRECTORY%\runtime-sha256.txt"
"%RELMIO_CERTUTIL%" -hashfile "%RELMIO_ARCHIVE_PATH%" SHA256 > "%RELMIO_HASH_OUTPUT%"
if errorlevel 1 (
  call :failure "certutil.exe could not calculate the Node.js SHA-256 checksum; nothing was executed."
  exit /b 1
)
set "RELMIO_ACTUAL_CHECKSUM="
set "RELMIO_HASH_MATCHES=0"
for /f "usebackq tokens=1" %%A in ("%RELMIO_HASH_OUTPUT%") do (
  call :checksum "%%A"
  if not errorlevel 1 (
    set /a RELMIO_HASH_MATCHES+=1
    set "RELMIO_ACTUAL_CHECKSUM=%%A"
  )
)
if not "%RELMIO_HASH_MATCHES%"=="1" (
  call :failure "certutil.exe returned an invalid Node.js SHA-256 checksum; nothing was executed."
  exit /b 1
)
call :checksum "%RELMIO_ACTUAL_CHECKSUM%"
if errorlevel 1 (
  call :failure "certutil.exe returned an invalid Node.js SHA-256 checksum; nothing was executed."
  exit /b 1
)
if /i not "%RELMIO_ACTUAL_CHECKSUM%"=="%RELMIO_EXPECTED_CHECKSUM%" (
  call :failure "Node.js download checksum did not match; nothing was executed."
  exit /b 1
)

call :message "Verified Node.js download."
call :message "[4/4] Extracting the verified temporary Node.js 24 runtime. Please wait..."
"%RELMIO_TAR%" -xf "%RELMIO_ARCHIVE_PATH%" -C "%RELMIO_TEMPORARY_DIRECTORY%"
if errorlevel 1 (
  call :failure "tar.exe could not extract the verified Node.js runtime."
  exit /b 1
)

set "RELMIO_RUNTIME_DIRECTORY=%RELMIO_TEMPORARY_DIRECTORY%\%RELMIO_ARCHIVE_NAME:.zip=%"
set "RELMIO_NODE_BINARY=%RELMIO_RUNTIME_DIRECTORY%\node.exe"
set "RELMIO_NPX_CLI=%RELMIO_RUNTIME_DIRECTORY%\node_modules\npm\bin\npx-cli.js"
if not exist "%RELMIO_NODE_BINARY%" (
  call :failure "The verified Node.js archive did not contain its runtime."
  exit /b 1
)
if not exist "%RELMIO_NPX_CLI%" (
  call :failure "The verified Node.js archive did not contain npm."
  exit /b 1
)

call :message "Starting the newest Relmio wizard. Please wait..."
set "PATH=%RELMIO_RUNTIME_DIRECTORY%;%PATH%"
set "RELMIO_FOREGROUND_WIZARD=1"
"%RELMIO_NODE_BINARY%" "%RELMIO_NPX_CLI%" --yes --ignore-scripts --maxsockets=1 relmio@latest
set "RELMIO_CHILD_EXIT_CODE=%errorlevel%"
set "RELMIO_FOREGROUND_WIZARD="
exit /b %RELMIO_CHILD_EXIT_CODE%

:findnode
rem Judge only the first node.exe, the one Command Prompt runs, and reuse only the
rem npx.cmd beside it, which runs that same node.exe.
set "RELMIO_INSTALLED_NODE="
set "RELMIO_INSTALLED_NPX="
set "RELMIO_INSTALLED_NODE_VERSION="
set "RELMIO_NODE_REJECT_REASON="
if not exist "%RELMIO_WHERE%" exit /b 1
for /f "usebackq delims=" %%P in (`"%RELMIO_WHERE%" node.exe 2^>nul`) do (
  set "RELMIO_INSTALLED_NODE=%%~fP"
  set "RELMIO_INSTALLED_NPX=%%~dpPnpx.cmd"
  goto :check_installed_node
)
exit /b 1

:check_installed_node
call :nodeok "%RELMIO_INSTALLED_NODE%"
if errorlevel 1 exit /b 1
set "RELMIO_INSTALLED_NODE_VERSION=%RELMIO_SUPPORTED_NODE_VERSION%"
if exist "%RELMIO_INSTALLED_NPX%" exit /b 0
set "RELMIO_NODE_REJECT_REASON=Installed Node.js %RELMIO_INSTALLED_NODE_VERSION% has no npx.cmd in its folder"
exit /b 1

:nodeok
setlocal DisableDelayedExpansion
set "RELMIO_NODE_VERSION="
for /f "usebackq delims=" %%V in (`"%~1" --version 2^>nul`) do if not defined RELMIO_NODE_VERSION set "RELMIO_NODE_VERSION=%%V"
if not defined RELMIO_NODE_VERSION endlocal & set "RELMIO_NODE_REJECT_REASON=Installed Node.js reported a version Relmio does not recognize" & exit /b 1
echo(%RELMIO_NODE_VERSION%| "%RELMIO_FINDSTR%" /r /x "v[1-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*" >nul
if errorlevel 1 endlocal & set "RELMIO_NODE_REJECT_REASON=Installed Node.js reported a version Relmio does not recognize" & exit /b 1
for /f "tokens=1-3 delims=." %%A in ("%RELMIO_NODE_VERSION:~1%") do (
  set "RELMIO_NODE_MAJOR=%%A"
  set "RELMIO_NODE_MINOR=%%B"
  set "RELMIO_NODE_PATCH=%%C"
)
rem Floors from the Node.js security fixes of 2026-12-09 and, for 26, 2026-12-17. Only lines
rem 24 and 26 are reused; raise both floors with each Node.js security release.
set "RELMIO_NODE_FLOOR="
if "%RELMIO_NODE_MAJOR%"=="24" set "RELMIO_NODE_FLOOR=24.24.0"
if "%RELMIO_NODE_MAJOR%"=="26" set "RELMIO_NODE_FLOOR=26.15.1"
if not defined RELMIO_NODE_FLOOR endlocal & set "RELMIO_NODE_REJECT_REASON=Installed Node.js %RELMIO_NODE_VERSION% is not Node.js 24 or 26, the release lines Relmio reuses" & exit /b 1
for /f "tokens=2,3 delims=." %%B in ("%RELMIO_NODE_FLOOR%") do (
  set "RELMIO_FLOOR_MINOR=%%B"
  set "RELMIO_FLOOR_PATCH=%%C"
)
if %RELMIO_NODE_MINOR% GTR %RELMIO_FLOOR_MINOR% endlocal & set "RELMIO_SUPPORTED_NODE_VERSION=%RELMIO_NODE_VERSION%" & exit /b 0
if %RELMIO_NODE_MINOR% EQU %RELMIO_FLOOR_MINOR% if %RELMIO_NODE_PATCH% GEQ %RELMIO_FLOOR_PATCH% endlocal & set "RELMIO_SUPPORTED_NODE_VERSION=%RELMIO_NODE_VERSION%" & exit /b 0
endlocal & set "RELMIO_NODE_REJECT_REASON=Installed Node.js %RELMIO_NODE_VERSION% is older than the patched %RELMIO_NODE_FLOOR%" & exit /b 1

:checksum
setlocal DisableDelayedExpansion
set "RELMIO_CHECKSUM=%~1"
if "%RELMIO_CHECKSUM:~63,1%"=="" endlocal & exit /b 1
if not "%RELMIO_CHECKSUM:~64,1%"=="" endlocal & exit /b 1
echo(%RELMIO_CHECKSUM%| "%RELMIO_FINDSTR%" /r /x "[0-9A-Fa-f][0-9A-Fa-f]*" >nul
if errorlevel 1 endlocal & exit /b 1
endlocal & exit /b 0

:archive
setlocal DisableDelayedExpansion
set "RELMIO_CANDIDATE_ARCHIVE=%~1"
set "RELMIO_CANDIDATE_ARCHITECTURE=%~2"
echo(%RELMIO_CANDIDATE_ARCHIVE%| "%RELMIO_FINDSTR%" /r /x "node-v24\.[0-9][0-9]*\.[0-9][0-9]*-win-%RELMIO_CANDIDATE_ARCHITECTURE%\.zip" >nul
if errorlevel 1 endlocal & exit /b 1
endlocal & exit /b 0

:needtool
if exist "%~1" exit /b 0
call :failure "%~2"
exit /b 1

:remove_temporary_directory
setlocal
set "RELMIO_REMOVE_ATTEMPTS=0"
:remove_temporary_directory_retry
rmdir /s /q "%RELMIO_TEMPORARY_DIRECTORY%" >nul 2>&1
if not exist "%RELMIO_TEMPORARY_DIRECTORY%\" endlocal & exit /b 0
set /a RELMIO_REMOVE_ATTEMPTS+=1 >nul
if %RELMIO_REMOVE_ATTEMPTS% GEQ 3 endlocal & exit /b 1
"%SystemRoot%\System32\ping.exe" 127.0.0.1 -n 2 -w 1000 >nul 2>&1
goto :remove_temporary_directory_retry

:download
"%RELMIO_CURL%" --fail --silent --show-error --proto "=https" --proto-redir "=https" --max-redirs 0 --connect-timeout 10 --max-time 600 --retry 8 --retry-delay 1 "%RELMIO_ARCHIVE_URL%" -o "%RELMIO_ARCHIVE_PATH%"
exit /b %errorlevel%

:message
echo Relmio installer: %~1
exit /b 0

:failure
>&2 echo Relmio installer: %~1
exit /b 1
