@echo off
cd /d "%~dp0"
title SK Prospection
if not exist node_modules (
  echo Installation des modules...
  call npm.cmd install
)
start "" http://localhost:3002
call npm.cmd start
pause
