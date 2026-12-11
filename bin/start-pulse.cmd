@echo off
rem Starts Pulse and opens its window.
rem   Double-click: Claude works in the Pulse folder.
rem   Drop a folder onto this file: Claude works in that folder.
title Pulse
rem Never run a program just because it sits in the project folder.
set "NoDefaultCurrentDirectoryInExePath=1"
set "DIR=%~1"
if "%DIR%"=="" set "DIR=%~dp0.."
cd /d "%DIR%"
if not defined PULSE_ARGS set "PULSE_ARGS=%CLAUDE_GLASS_ARGS%"
node "%~dp0pulse.mjs" %PULSE_ARGS%
if errorlevel 1 (
  echo.
  echo   Pulse stopped with an error.
  pause
)
