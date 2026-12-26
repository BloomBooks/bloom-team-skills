# Runs a command with a clipboard of its own, so that a test can copy and paste without touching
# the developer's clipboard. Windows keeps one clipboard for each window station, and every
# process that the command starts is in the same window station as the command.
#
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File private-clipboard.ps1 "<command line>"
#
# Its exit code is the command's. The command has no console, so it writes its results to a file.
#
# Windows PowerShell 5.1 reads a file with no byte order mark as ANSI, so this file holds only
# ASCII characters.
param([Parameter(Mandatory = $true)][string]$CommandLine)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
public static class PrivateClipboard {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct StartupInfo { public int cb; public string reserved, desktop, title; public int x, y, xSize, ySize, xChars, yChars, fill, flags; public short show, reserved2; public IntPtr reserved3, stdIn, stdOut, stdErr; }
  [StructLayout(LayoutKind.Sequential)]
  struct ProcessInfo { public IntPtr process, thread; public int pid, tid; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateWindowStation(string name, int flags, uint access, IntPtr security);
  [DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetProcessWindowStation(IntPtr station);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, int flags, uint access, IntPtr security);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool GetUserObjectInformation(IntPtr obj, int index, StringBuilder info, int length, out int needed);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string app, StringBuilder command, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string dir, ref StartupInfo si, out ProcessInfo pi);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out int code);
  const uint GenericAll = 0x10000000, NoWindow = 0x08000000;
  static IntPtr Need(IntPtr handle) { if (handle == IntPtr.Zero) throw new Win32Exception(); return handle; }

  public static int Run(string command) {
    IntPtr own = GetProcessWindowStation();
    // Without a name, Windows names the station after the logon, which needs no administrator.
    IntPtr station = Need(CreateWindowStation(null, 0, GenericAll, IntPtr.Zero));
    if (station == own) throw new Exception("no window station of its own");
    if (!SetProcessWindowStation(station)) throw new Win32Exception();
    Need(CreateDesktop("test", IntPtr.Zero, IntPtr.Zero, 0, GenericAll, IntPtr.Zero));
    StringBuilder name = new StringBuilder(256); int needed;
    if (!GetUserObjectInformation(station, 2, name, 512, out needed)) throw new Win32Exception();
    if (name.ToString().Equals("WinSta0", StringComparison.OrdinalIgnoreCase)) throw new Exception("this is the developer's own window station");
    StartupInfo si = new StartupInfo(); si.cb = Marshal.SizeOf(typeof(StartupInfo)); si.desktop = name + "\\test";
    ProcessInfo pi;
    if (!CreateProcess(null, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero, false, NoWindow, IntPtr.Zero, null, ref si, out pi)) throw new Win32Exception();
    WaitForSingleObject(pi.process, 0xFFFFFFFF);
    int code; GetExitCodeProcess(pi.process, out code);
    return code;
  }
}
'@
# Without administrator rights, every run gets the same window station, so the runs take turns.
$turn = New-Object System.Threading.Mutex $false, 'bloom-private-clipboard'
try { [void]$turn.WaitOne() } catch [System.Threading.AbandonedMutexException] {}
exit [PrivateClipboard]::Run($CommandLine)
