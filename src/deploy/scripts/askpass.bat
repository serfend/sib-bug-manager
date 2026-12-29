@echo off
if not defined SIB_DEPLOY_CREDENTIAL exit /b 1
if defined SSH_ASKPASS_PROMPT exit /b 1
powershell.exe -NoProfile -NonInteractive -Command "[Console]::WriteLine((Import-Clixml -LiteralPath $env:SIB_DEPLOY_CREDENTIAL).GetNetworkCredential().Password)"
