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
  echo Node.js 24 ^(24.24.0 or newer^) or Node.js 26 ^(26.15.1 or newer^) is required.
  echo Install it from https://nodejs.org/ and double-click this file again.
  pause
  set "WIZARD_STATUS=1"
  goto finish
)

rem engines.node in package.json names the newest security fix of each Node.js line.
node -e "const [major,minor,patch]=process.versions.node.split('.').map(Number);const floor=require('./package.json').engines.node.match(/\d+\.\d+\.\d+/g).map(v=>v.split('.').map(Number)).find(v=>v[0]===major);process.exit(floor&&(minor>floor[1]||(minor===floor[1]&&patch>=floor[2]))?0:1)"
if not errorlevel 1 goto node_ready
echo Your Node.js version is too old. Node.js 24 ^(24.24.0 or newer^) or Node.js 26 ^(26.15.1 or newer^) is required.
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
