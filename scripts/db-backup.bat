@echo off
setlocal DisableDelayedExpansion
"%~dp0menu.bat" db-backup %*
