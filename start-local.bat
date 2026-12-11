@echo off
rem Start shioaji server (quotes) + ibforder (Waterland orders) + Vite dev (app)
powershell -ExecutionPolicy Bypass -File "%~dp0scripts\start-local.ps1" %*
pause
