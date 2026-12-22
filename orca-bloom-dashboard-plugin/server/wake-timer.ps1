# Sets or removes the dashboard service's wake timer for the Greenhouse worker: a task of the
# developer's in Task Scheduler, with "Wake the computer to run this task", that runs every week on
# -Days (Sunday = 0, comma-separated) at -Start (HH:mm, local time), and then every -RepeatMinutes
# for -ForMinutes (no repetition when they are 0). The task runs keep-awake.ps1, which notes the
# wake in the service's log and holds the machine awake for -Seconds, so that the service has time
# to check the Greenhouse and start a session of the worker, which then keeps it awake itself.
# A task of the developer's own, that runs only while they are signed in, needs no administrator.
# -Signature ends the task's description, so that the service can tell its own task, as it set it,
# from one that someone has changed.
param(
  [Parameter(Mandatory)][string]$Task,
  [switch]$Remove,
  [string]$Days,
  [string]$Start,
  [int]$RepeatMinutes,
  [int]$ForMinutes,
  [string]$KeepAwake,
  [string]$Log,
  [int]$Seconds,
  [string]$Signature
)
$ErrorActionPreference = "Stop"
if ($Remove) {
  if (Get-ScheduledTask -TaskName $Task -TaskPath "\" -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $Task -TaskPath "\" -Confirm:$false
  }
  return
}
$at = [datetime]::ParseExact($Start, "HH:mm", [Globalization.CultureInfo]::InvariantCulture)
$weekdays = $Days -split "," | ForEach-Object { [DayOfWeek][int]$_ }
$trigger = New-ScheduledTaskTrigger -Weekly -WeeksInterval 1 -DaysOfWeek $weekdays -At $at
# A start with no time zone offset keeps to the clock on the wall across a change to or from summer time.
# "s" is ISO 8601 in the invariant culture, so the year is Gregorian whatever calendar the account uses.
$trigger.StartBoundary = $at.ToString("s")
# A weekly trigger takes its repetition from a one-time trigger's.
if ($RepeatMinutes -gt 0) {
  $trigger.Repetition = (New-ScheduledTaskTrigger -Once -At $at -RepetitionInterval (New-TimeSpan -Minutes $RepeatMinutes) -RepetitionDuration (New-TimeSpan -Minutes $ForMinutes)).Repetition
}
$line = "greenhouse worker: the wake timer ran"
# conhost --headless runs PowerShell with no console window, so nothing flashes on the screen.
$arguments = "--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$KeepAwake`" -Seconds $Seconds -Display -Reason `"Bloom Greenhouse worker: woken for its hours`" -Log `"$Log`" -LogLine `"$line`""
$action = New-ScheduledTaskAction -Execute "conhost.exe" -Argument $arguments
# The worker never runs on battery, so neither does the task.
$settings = New-ScheduledTaskSettingsSet -WakeToRun -ExecutionTimeLimit (New-TimeSpan -Seconds ($Seconds + 300)) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$description = "Set by the Bloom dashboard service while 'Wake it when these hours begin' is on in the Greenhouse worker's settings. It wakes the machine when the worker's hours begin, and every two hours while they run. The service removes it when the setting is off. $Signature"
$null = Register-ScheduledTask -TaskName $Task -TaskPath "\" -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description $description -Force
