@echo off
cd /d "%~dp0"
curl -fsS http://localhost:3001/api/config >nul 2>nul
if errorlevel 1 (
  start "Radar B3 - servidor" cmd /k node server.js
  timeout /t 2 /nobreak >nul
)
start "" http://localhost:3001
