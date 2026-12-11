@echo off
rem Plays the sample session through Pulse. No Claude, no credits, nothing to install.
title Pulse demo
set "PULSE_ARGS=--replay "%~dp0..\demo\sample-session.jsonl" --speed 3"
call "%~dp0start-pulse.cmd"
