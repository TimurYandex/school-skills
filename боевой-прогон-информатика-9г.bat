@echo off
rem БОЕВОЙ прогон (сохраняет оценки): только журнал "Информатика 9-Г 1гр", все ученики.
rem Уже сделанные ученики будут пропущены (already_done/skipped_done).
rem Chrome закрывать не нужно: у скрипта свой профиль (chrome-automation-profile).
chcp 65001 >nul
cd /d "%~dp0"
node school-skills.js --journal "Информатика 9-Г 1гр"
echo.
echo Код выхода: %ERRORLEVEL%. Подробный лог: progress.jsonl, ошибки: errors.log.
pause