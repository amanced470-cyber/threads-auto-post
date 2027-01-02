@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Apex AI Partner

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed. Install the LTS version from https://nodejs.org/
  pause
  exit /b 1
)

if not exist .env (
  copy .env.example .env >nul
  echo Paste your API key into .env, save it, then close Notepad.
  start /wait notepad .env
)

if not exist node_modules (
  echo Installing... first time only
  call npm ci
  if errorlevel 1 (
    echo [ERROR] npm ci failed.
    pause
    exit /b 1
  )
)

node src/server.js --open
pause
