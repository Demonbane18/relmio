@echo off
setlocal
pushd "%~dp0"
if errorlevel 1 (
  echo Could not open the wizard folder.
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 24 ^(24.24.0 or newer^) or Node.js 26 ^(26.15.0 or newer^) is required.
  echo Install it from https://nodejs.org/ and double-click this file again.
  pause
  set "WIZARD_STATUS=1"
  goto finish
)

rem Floors from the Node.js security release of 2026-12-09; raise them with each security release.
node -e "const [major,minor,patch]=process.versions.node.split('.').map(Number);const floor={24:[24,0],26:[15,0]}[major];process.exit(floor&&(minor>floor[0]||(minor===floor[0]&&patch>=floor[1]))?0:1)"
if not errorlevel 1 goto node_ready
echo Your Node.js version is too old. Node.js 24 ^(24.24.0 or newer^) or Node.js 26 ^(26.15.0 or newer^) is required.
echo Update it from https://nodejs.org/ and double-click this file again.
pause
set "WIZARD_STATUS=1"
goto finish

:node_ready
node -e "const fs=require('node:fs');const deps=JSON.parse(fs.readFileSync('package.json','utf8')).dependencies||{};for(const [name,version] of Object.entries(deps)){let installed;try{installed=JSON.parse(fs.readFileSync('node_modules/'+name+'/package.json','utf8')).version}catch{process.exit(1)}if(installed!==version)process.exit(1)}"
if errorlevel 1 (
  echo Preparing the local setup wizard...
  call npm ci --ignore-scripts
  if errorlevel 1 (
    echo The wizard could not install its local dependency.
    pause
    set "WIZARD_STATUS=1"
    goto finish
  )
)

call npm start
set "WIZARD_STATUS=%ERRORLEVEL%"

if not "%WIZARD_STATUS%"=="0" (
  echo The local wizard stopped.
  pause
)

goto finish

:finish
popd
exit /b %WIZARD_STATUS%
