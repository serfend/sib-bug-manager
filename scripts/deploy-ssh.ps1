$ErrorActionPreference = 'Stop'
$dir = Join-Path $PSScriptRoot '..\.data\deploy'
$config = Join-Path $dir 'ssh_config'
$credential = Join-Path $dir 'credential.xml'

$target = @{}
ssh.exe -G -F $config default | ForEach-Object {
    if ($_ -match '^(user|hostname|port) (.+)$') { $target[$Matches[1]] = $Matches[2] }
}
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$endpoint = "$($target.user)@$($target.hostname):$($target.port)"
if ($args[0] -eq '--check') {
    Write-Output $endpoint
    exit 0
}

# Keep the first host-key confirmation interactive. Never reuse a password on a different target.
$knownHost = if ($target.port -eq '22') { $target.hostname } else { "[$($target.hostname)]:$($target.port)" }
$knownHosts = Join-Path $HOME '.ssh\known_hosts'
if ((Test-Path $credential) -and (Test-Path $knownHosts) -and
    (Import-Clixml -LiteralPath $credential).UserName -ceq $endpoint -and
    (ssh-keygen.exe -F $knownHost -f $knownHosts)) {
    $previous = $env:SSH_ASKPASS, $env:SSH_ASKPASS_REQUIRE, $env:SIB_DEPLOY_CREDENTIAL
    try {
        $env:SSH_ASKPASS = Join-Path $PSScriptRoot '..\src\deploy\scripts\askpass.bat'
        $env:SSH_ASKPASS_REQUIRE = 'force'
        $env:SIB_DEPLOY_CREDENTIAL = $credential
        ssh.exe -F $config -o StrictHostKeyChecking=yes -o PreferredAuthentications=password default @args
        exit $LASTEXITCODE
    } finally {
        $env:SSH_ASKPASS, $env:SSH_ASKPASS_REQUIRE, $env:SIB_DEPLOY_CREDENTIAL = $previous
    }
}
ssh.exe -F $config default @args
exit $LASTEXITCODE
