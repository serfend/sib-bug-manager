@echo off
setlocal DisableDelayedExpansion
"%~dp0..\scripts\release.bat" clients %*
