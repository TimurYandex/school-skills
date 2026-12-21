@echo off
rem REAL RUN (grades are saved): every journal whose name matches filter-informatika.txt.
rem Students already done are skipped (already_done/skipped_done in progress.jsonl).
rem Your own Chrome may stay open: the script uses its own profile (chrome-automation-profile).
cd /d "%~dp0"
node school-skills.js --journal-file filter-informatika.txt
echo.
echo Exit code: %ERRORLEVEL%. Full log: progress.jsonl, errors: errors.log.
pause
