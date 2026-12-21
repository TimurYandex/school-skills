@echo off
rem DRY RUN (nothing is saved): every journal whose name matches filter-trud.txt.
rem Your own Chrome may stay open: the script uses its own profile (chrome-automation-profile).
cd /d "%~dp0"
node school-skills.js --dry-run --journal-file filter-trud.txt
echo.
echo Exit code: %ERRORLEVEL%. Full log: progress.jsonl, errors: errors.log.
pause
