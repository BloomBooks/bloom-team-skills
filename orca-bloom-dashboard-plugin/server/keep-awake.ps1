# Keeps the machine from sleeping, with a Windows power request that `powercfg /requests` lists
# under SYSTEM with -Reason as its reason, and under DISPLAY too with -Display.
#   -Seconds n   hold it for n seconds, then exit (the wake timer's task runs it so)
#   no -Seconds  hold it until standard input closes: the dashboard service runs it so, and ends it
#                by closing the pipe, which also happens when the service itself ends
#   -Log file -LogLine text   first append "<UTC time> <text>" to the file (the service's log)
param(
  [Parameter(Mandatory)][string]$Reason,
  [int]$Seconds = 0,
  [switch]$Display,
  [string]$Log = "",
  [string]$LogLine = ""
)
if ($Log -and $LogLine) {
  $stamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd'T'HH':'mm':'ss.fff'Z'", [Globalization.CultureInfo]::InvariantCulture)
  try { [IO.File]::AppendAllText($Log, "$stamp $LogLine`n", (New-Object Text.UTF8Encoding $false)) } catch {}
}
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class KeepAwake {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct ReasonContext { public uint Version; public uint Flags; public string SimpleReasonString; }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr PowerCreateRequest(ref ReasonContext context);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool PowerSetRequest(IntPtr request, int type);
  // POWER_REQUEST_TYPE: PowerRequestDisplayRequired = 0, PowerRequestSystemRequired = 1.
  public static IntPtr Hold(string reason, bool display) {
    var context = new ReasonContext { Version = 0, Flags = 1, SimpleReasonString = reason };
    IntPtr request = PowerCreateRequest(ref context);
    if (request == new IntPtr(-1) || !PowerSetRequest(request, 1)) throw new System.ComponentModel.Win32Exception();
    if (display) PowerSetRequest(request, 0);
    return request;
  }
}
"@
# The request lasts as long as this process; Windows drops it when the process ends.
$null = [KeepAwake]::Hold($Reason, $Display.IsPresent)
# Tells the service that Windows has the request.
[Console]::Out.WriteLine("held")
[Console]::Out.Flush()
if ($Seconds -gt 0) { Start-Sleep -Seconds $Seconds }
else { while ($null -ne [Console]::In.ReadLine()) {} }
