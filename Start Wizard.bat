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
  echo Node.js 24 or newer is required.
  echo Install it from https://nodejs.org/ and double-click this file again.
  pause
  set "WIZARD_STATUS=1"
  goto finish
)

for /f "delims=" %%V in ('node -p "parseInt(process.versions.node)"') do set "NODE_MAJOR=%%V"
if %NODE_MAJOR% GEQ 24 goto node_ready
echo Your Node.js version is too old. Version 24 or newer is required.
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
