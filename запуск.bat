@echo off
rem ============================================================
rem  This is the teacher's entry point: double-click this file.
rem  It starts a small local server (gui-server.js), the page
rem  opens in the browser automatically.
rem  The window can be closed at any time; or press "Exit"
rem  on the page. All texts here are ASCII-only on purpose:
rem  cmd.exe reads .bat files in the system codepage.
rem ============================================================
cd /d "%~dp0"

if exist "node\node.exe" (
  "node\node.exe" gui-server.js
) else (
  node gui-server.js
)
