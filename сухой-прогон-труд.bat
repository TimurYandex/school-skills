@echo off
rem Репетиция (ничего не сохраняется): все журналы, в имени которых есть "Труд".
rem Chrome закрывать не нужно: у скрипта свой профиль (chrome-automation-profile).
chcp 65001 >nul
cd /d "%~dp0"
node school-skills.js --dry-run --journal "Труд"
echo.
echo Код выхода: %ERRORLEVEL%. Подробный лог: progress.jsonl, ошибки: errors.log.
pause