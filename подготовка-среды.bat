@echo off
rem Подготовка среды: установка зависимостей из package.json.
rem Делать один раз перед тестами и первыми запусками (тестам нужен Node 21+, скрипту - 20+).
chcp 65001 >nul
cd /d "%~dp0"
call npm install
if errorlevel 1 (
  echo Не удалось установить зависимости. Проверьте установку Node.js и доступ в сеть.
  pause
  exit /b 1
)
echo Готово. Все тесты: npm test. Запуски: остальные батники или node school-skills.js ...
pause