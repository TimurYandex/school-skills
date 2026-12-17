@echo off
rem Репетиция (ничего не сохраняется): все журналы, в имени которых есть "Информатика",
rem только ученик "Илюшик Ольга" (в каждом совпавшем журнале).
rem Перед запуском закройте ВСЕ окна Chrome с рабочим профилем.
chcp 65001 >nul
cd /d "%~dp0"
node school-skills.js --dry-run --journal "Информатика" --student "Илюшик Ольга"
echo.
echo Код выхода: %ERRORLEVEL%. Подробный лог: progress.jsonl, ошибки: errors.log.
pause