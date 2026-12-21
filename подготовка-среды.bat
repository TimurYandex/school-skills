@echo off
rem Environment setup: installs dependencies from package.json.
rem Run once before the first starts (tests need Node 21+, the script itself runs on Node 20+).
cd /d "%~dp0"
call npm install
if errorlevel 1 (
  echo Failed to install dependencies. Check Node.js installation and network access.
  pause
  exit /b 1
)
echo Done. All tests: npm test. Runs: the other .bat files or node school-skills.js ...
pause
