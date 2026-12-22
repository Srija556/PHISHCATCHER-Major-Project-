@echo off
rem Double-click to start PhishCatcher, then open http://127.0.0.1:5000
cd /d "%~dp0"
title PhishCatcher server
if not exist ".venv\Scripts\python.exe" (
  echo Virtual environment not found. Run: python -m venv .venv ^&^& .venv\Scripts\pip install -r requirements.txt
  pause
  exit /b 1
)
echo Starting PhishCatcher on http://127.0.0.1:5000  (close this window to stop)
".venv\Scripts\python.exe" run.py
pause
