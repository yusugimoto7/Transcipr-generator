@echo off
rem Starts the Sugimoto alerts icon next to the clock, with no window.
start "" powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0SugimotoAlerts.ps1"
