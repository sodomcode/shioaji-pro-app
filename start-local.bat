@echo off
rem 一次啟動 shioaji server（報價）+ ibforder（國票下單）+ Vite dev（App）
powershell -ExecutionPolicy Bypass -File "%~dp0scripts\start-local.ps1" %*
pause
