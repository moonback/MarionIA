$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $root '.env'))) { Write-Error "Fichier .env introuvable ($root). Copie .env.example en .env et ajoute OPENROUTER_API_KEY."; exit 1 }
if (-not (Test-Path (Join-Path $root 'web\dist\index.html'))) { Write-Error "web\dist\index.html introuvable. Lance d'abord : npm run build"; exit 1 }
$action = New-ScheduledTaskAction -Execute (Get-Command node).Source -Argument 'server\src\index.ts' -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Hidden
Register-ScheduledTask -TaskName Marion -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName Marion
Write-Host 'Marion est installée et démarrée : http://127.0.0.1:3737'
