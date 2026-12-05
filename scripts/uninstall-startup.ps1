Stop-ScheduledTask -TaskName Marion -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName Marion -Confirm:$false
Write-Host 'Tâche Marion supprimée.'
