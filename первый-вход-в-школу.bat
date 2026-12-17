@echo off
rem Однократная операция: вход в school.mos.ru в профиле, которым пользуется скрипт
rem (chrome-automation-profile в этой папке). Делается один раз: вход запоминается.
rem Откроется окно Chrome - войдите в нём под учителем, потом просто закройте это окно.
chcp 65001 >nul
start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" --no-first-run --no-default-browser-check --user-data-dir="%~dp0chrome-automation-profile" --profile-directory=Default "https://school.mos.ru/teacher/study-process/journal/my"
echo Открылось окно Chrome с профилем скрипта. Войдите в school.mos.ru и закройте это окно.
pause