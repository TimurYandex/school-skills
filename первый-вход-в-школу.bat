@echo off
rem One-time operation: sign in to school.mos.ru in the profile used by the script
rem (chrome-automation-profile in this folder). Chrome finds its own location
rem (the same search the script uses), opens a window - sign in there, then close it.
cd /d "%~dp0"
if exist "node\node.exe" (
  for /f "usebackq delims=" %%I in (`"node\node.exe" school-skills.js --chrome-path`) do set "CHROME=%%I"
) else (
  for /f "usebackq delims=" %%I in (`node school-skills.js --chrome-path`) do set "CHROME=%%I"
)
if not defined CHROME (
  echo Chrome was not found by the script. Install Google Chrome or set "chromePath" in school-config.json.
  pause
  exit /b 1
)
start "" "%CHROME%" --no-first-run --no-default-browser-check --user-data-dir="%~dp0chrome-automation-profile" --profile-directory=Default "https://school.mos.ru/teacher/study-process/journal/my"
echo Chrome opened with the script's profile. Sign in to school.mos.ru, then close that window.
pause
