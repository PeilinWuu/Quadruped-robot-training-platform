param(
    [ValidateSet('Set','Get','Status')][string]$Mode='Status',
    [ValidateSet('default','dashscope')][string]$Provider='default'
)
$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1')
$credentialDirectory=Join-Path $env:LOCALAPPDATA 'QuadrupedFireResearch'
$credentialName=if($Provider -eq 'dashscope'){ 'dashscope-key.dpapi' }else{ 'model-key.dpapi' }
$credentialFile=Join-Path $credentialDirectory $credentialName
if($Mode -eq 'Status'){ Write-Output (Test-Path -LiteralPath $credentialFile); exit }
if($Mode -eq 'Set'){
    $secretLine=[Console]::ReadLine()
    if([string]::IsNullOrWhiteSpace($secretLine)){throw 'No credential supplied on stdin'}
    New-Item -ItemType Directory -Path $credentialDirectory -Force | Out-Null
    $secureValue=ConvertTo-SecureString $secretLine -AsPlainText -Force
    $secureValue | ConvertFrom-SecureString | Set-Content -LiteralPath $credentialFile -Encoding ascii
    $secretLine=$null
    Write-Output 'Credential stored with current-user Windows DPAPI; no plaintext file created.'
    exit
}
if(!(Test-Path -LiteralPath $credentialFile)){throw 'Model credential not configured'}
$secureValue=(Get-Content -LiteralPath $credentialFile -Raw).Trim() | ConvertTo-SecureString
$temporaryCredential=New-Object System.Management.Automation.PSCredential('model',$secureValue)
# Get is consumed only by a local server child process; never call it for diagnostics.
[Console]::Write($temporaryCredential.GetNetworkCredential().Password)
