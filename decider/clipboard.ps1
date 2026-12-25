# Watches the clipboard for the answers block of one decider form, for decider/watcher.mjs, which
# starts this once, reads its stdout and answers on its stdin.
#
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File clipboard.ps1 -Start <first line> -End <last line> -ParentPid <pid> [-Many]
#
# -Start and -End are the first and last lines of the form's answers block, which watcher.mjs takes
# from decider-format.mjs (blockStart and BLOCK_END), the one place that defines them.
#
# Only one program can have the clipboard open at a time, and a copy in another program fails when
# it finds the clipboard open. So this script never opens the clipboard on a timer: it asks Windows
# for the clipboard's sequence number (GetClipboardSequenceNumber, which opens nothing) four times a
# second, and looks at the clipboard only when that number changed, taking its data object once.
#
# Content that a password manager copies carries one of the clipboard formats
# ExcludeClipboardContentFromMonitorProcessing, CanIncludeInClipboardHistory or
# CanUploadToCloudClipboard, which ask programs that watch the clipboard to leave it alone. So on
# every change this script checks for those formats first, and when one is there it never reads
# the content, whatever its kind: it keeps only the fact that something private was there, and
# never puts it back.
#
# Otherwise it keeps what the clipboard holds, in memory, as the content to put back: its text
# when it has text (a copy with text and other formats too is kept as text), else a picture, as the
# raw bytes of its device-independent bitmap (DataFormats.Dib), else a list of files (a file drop
# list). A picture of more than 16 MB is not kept, since this process lives for days, one for each
# form that waits. Anything else is kept as nothing. It keeps only the one latest content,
# replacing it on each change.
#
# When the clipboard's text holds the answers block (the -Start line, and an -End line after it),
# this writes one line to stdout, "ANSWERS " and the base64 of the UTF-8 text. It looks at the
# clipboard as soon as it starts, so a block that is there already (the developer pressed Send
# while PowerShell was loading) is reported too; nothing was kept before it then. Each form shown
# in a chat has a new id, so a block of this form can only be this form's answers. After the
# ANSWERS line it leaves the clipboard alone and waits for one line on stdin from the watcher:
#   restore  the answers reached the chat: put back the kept content (its text, picture or list of
#            files; for something private, a picture over 16 MB or anything else, an empty
#            clipboard), but only when the clipboard still holds the block, so that a newer copy by
#            the developer stays
#   keep     the answers did not reach the chat: leave the block, so that the developer can paste it
#   ignore   the watcher found no answers of this form in the text: carry on watching
# After restore or keep it exits. When stdin closes (the watcher is gone), it exits and leaves the
# block on the clipboard.
#
# With -Many it serves every mini-decider at once, for decider/mini-watcher.mjs, and -Start is
# what the first lines of all their blocks start with. The developer may click the button of the
# next question while the answer to the last one is still on its way to its chat, so it goes on
# watching without waiting for the watcher: each block goes out as "ANSWERS <number> <base64>", and
# the watcher's words carry the number, as in "restore 3". It acts on a word only while that block
# is the last one that came, and puts back what the clipboard held before the first of them. It
# keeps the content of an ignored block as content to put back. It exits when stdin closes.
#
# A block of another form or question is never kept as the content to put back.
#
# It writes no clipboard content anywhere but the ANSWERS line, because the developer copies
# passwords. Its other lines are "READY" once it is listening and "ERROR <what failed>", which
# names no clipboard content.
#
# It also ends when the process <ParentPid> is gone, or is gone already when it starts. With
# -ParentPid 0 it watches no process.
#
# Windows PowerShell 5.1 reads a file with no byte order mark as ANSI, so this file holds only
# ASCII characters.
param(
  [Parameter(Mandatory = $true)][string]$Start,
  [Parameter(Mandatory = $true)][string]$End,
  [int]$ParentPid = 0,
  [switch]$Many
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
namespace BloomDecider {
  public static class Clip {
    [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll", SetLastError = true)] static extern bool OpenClipboard(IntPtr owner);
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll")] static extern bool EmptyClipboard();
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetClipboardData(uint format, IntPtr memory);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint flags, UIntPtr bytes);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr memory);
    [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr memory);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalFree(IntPtr memory);
    const uint CF_DIB = 8, CF_UNICODETEXT = 13, CF_HDROP = 15, GMEM_MOVEABLE = 2;

    static void Set(uint format, byte[] bytes) {
      IntPtr memory = GlobalAlloc(GMEM_MOVEABLE, (UIntPtr)bytes.Length);
      if (memory == IntPtr.Zero) throw new OutOfMemoryException();
      Marshal.Copy(bytes, 0, GlobalLock(memory), bytes.Length);
      GlobalUnlock(memory);
      if (SetClipboardData(format, memory) == IntPtr.Zero) { GlobalFree(memory); throw new Win32Exception(); }
    }

    // A DROPFILES header (where the names start, a point, whether it is in the non-client area,
    // and that the names are wide characters) and then each name, each ending in a null, with a
    // null after the last.
    static byte[] DropFiles(string[] files) {
      byte[] names = Encoding.Unicode.GetBytes(string.Join("\0", files) + "\0\0");
      byte[] all = new byte[20 + names.Length];
      BitConverter.GetBytes(20).CopyTo(all, 0);
      BitConverter.GetBytes(1).CopyTo(all, 16);
      names.CopyTo(all, 20);
      return all;
    }

    // Waits until the clipboard's sequence number is not `seen`, for `ms` at most, looking about
    // every 10 to 15 ms. It opens nothing.
    public static void WaitForChange(uint seen, int ms) {
      int start = Environment.TickCount;
      while (GetClipboardSequenceNumber() == seen && unchecked(Environment.TickCount - start) < ms) Thread.Sleep(10);
    }

    // Puts `kind`'s content on the clipboard (text, a device-independent bitmap, a list of files,
    // or nothing for any other kind), but only when the clipboard's sequence number is still
    // `sequence`. The number is compared while this process holds the clipboard open, so no copy
    // can come between the comparison and the write. Returns true when it wrote, false when a
    // newer copy was there and stays. Throws when the clipboard stays busy for about a second.
    public static bool PutBackIfUnchanged(IntPtr owner, uint sequence, string kind, string text, byte[] dib, string[] files) {
      for (int tries = 0; !OpenClipboard(owner); tries++) {
        if (tries >= 40) throw new Win32Exception("the clipboard stayed open in another program");
        Thread.Sleep(25);
      }
      try {
        if (GetClipboardSequenceNumber() != sequence) return false;
        EmptyClipboard();
        if (kind == "text" && !string.IsNullOrEmpty(text)) Set(CF_UNICODETEXT, Encoding.Unicode.GetBytes(text + "\0"));
        else if (kind == "picture") Set(CF_DIB, dib);
        else if (kind == "files") Set(CF_HDROP, DropFiles(files));
        return true;
      } finally { CloseClipboard(); }
    }
  }
}
'@
$clip = [System.Windows.Forms.Clipboard]

$parent = $null
if ($ParentPid -gt 0) {
  try { $parent = [Diagnostics.Process]::GetProcessById($ParentPid) } catch { exit 0 }
}
$private = @('ExcludeClipboardContentFromMonitorProcessing', 'CanIncludeInClipboardHistory', 'CanUploadToCloudClipboard')
$out = [Console]::Out

function Say([string]$line) { $out.WriteLine($line); $out.Flush() }
function Seq { [BloomDecider.Clip]::GetClipboardSequenceNumber() }

$formats = [System.Windows.Forms.DataFormats]
$maxPictureBytes = 16MB

# What the clipboard holds: @{ kind = 'private' | 'text' | 'picture' | 'files' | 'other'; value },
# from one data object taken from the clipboard. Private content is never read. Windows Forms
# retries for a moment when another program has the clipboard open; a look that still fails throws.
function Look {
  $data = $clip::GetDataObject()
  if ($null -eq $data) { return @{ kind = 'other'; value = $null } }
  foreach ($f in $private) { if ($data.GetDataPresent($f)) { return @{ kind = 'private'; value = $null } } }
  if ($data.GetDataPresent($formats::UnicodeText)) { return @{ kind = 'text'; value = [string]$data.GetData($formats::UnicodeText) } }
  if ($data.GetDataPresent($formats::Dib)) {
    $dib = $data.GetData($formats::Dib)
    if ($dib -is [System.IO.MemoryStream] -and $dib.Length -le $maxPictureBytes) { return @{ kind = 'picture'; value = $dib.ToArray() } }
    return @{ kind = 'other'; value = $null }
  }
  if ($data.GetDataPresent($formats::FileDrop)) {
    $files = New-Object System.Collections.Specialized.StringCollection
    foreach ($p in [string[]]$data.GetData($formats::FileDrop)) { [void]$files.Add($p) }
    return @{ kind = 'files'; value = $files }
  }
  return @{ kind = 'other'; value = $null }
}

# Puts the kept content back on the clipboard, or empties it when nothing was kept, but only when
# the clipboard's sequence number is still $sequence: a copy that the developer made after the
# block came stays. Windows makes the other picture formats (CF_BITMAP among them) from the
# device-independent bitmap. The clipboard takes a window as the owner of what is written, so a
# hidden one is made for it.
function Put-Back([uint32]$sequence) {
  $owner = New-Object System.Windows.Forms.NativeWindow
  $owner.CreateHandle((New-Object System.Windows.Forms.CreateParams))
  try {
    $v = $script:before.value
    $kind = [string]$script:before.kind
    $text = $null; $dib = $null; $files = $null
    switch ($kind) {
      'text' { $text = [string]$v }
      'picture' { $dib = [byte[]]$v }
      'files' { $files = [string[]]@($v) }
    }
    [void][BloomDecider.Clip]::PutBackIfUnchanged($owner.Handle, $sequence, $kind, $text, $dib, $files)
  } finally { $owner.DestroyHandle() }
}

function Has-Block([string]$text) {
  if (-not $text) { return $false }
  $from = $text.IndexOf($Start, [StringComparison]::Ordinal)
  return $from -ge 0 -and $text.IndexOf($End, $from + $Start.Length, [StringComparison]::Ordinal) -ge 0
}

# Whether the text is a block of any form or question, by the words that they all start with.
function Is-Block([string]$text) {
  return $text -and $text.StartsWith($Start.Substring(0, $Start.IndexOf(' ') + 1), [StringComparison]::Ordinal)
}

# Waits a quarter of a second, and says whether the parent process ended meanwhile.
function Parent-Gone {
  if ($parent) { return $parent.WaitForExit(250) }
  Start-Sleep -Milliseconds 250
  return $false
}

# What the clipboard held before the answers came. The first pass looks at once, whatever the
# sequence number.
$before = @{ kind = 'other'; value = $null }
$seen = $null
Say 'READY'

if ($Many) {
  # Console.In blocks even when it is read asynchronously, so stdin is read as a stream.
  $in = New-Object System.IO.StreamReader ([Console]::OpenStandardInput())
  $reading = $in.ReadLineAsync()
  # The last block that came: @{ n = its number; text; seq = the sequence number it was seen at }.
  $held = $null
  $n = 0
  while ($true) {
    while ($reading.IsCompleted) {
      if ($null -eq $reading.Result) { exit 0 }
      $word, $of = $reading.Result.Split(' ')
      if ($held -and $of -eq [string]$held.n) {
        if ($word -eq 'restore') { try { Put-Back $held.seq } catch { Say ('ERROR could not put back what the clipboard held: ' + $_.Exception.GetType().Name) } }
        if ($word -eq 'ignore') { $before = @{ kind = 'text'; value = $held.text } }
        $held = $null
      }
      $reading = $in.ReadLineAsync()
    }
    if ($parent -and $parent.HasExited) { exit 0 }
    if ($null -ne $seen) { [BloomDecider.Clip]::WaitForChange($seen, 100) }
    $now = Seq
    if ($now -eq $seen) { continue }
    try { $found = Look } catch {
      Say ("ERROR could not look at the clipboard: " + $_.Exception.GetType().Name)
      Start-Sleep -Milliseconds 20
      continue
    }
    $seen = $now
    if ($found.kind -eq 'text' -and (Has-Block $found.value)) {
      # The number can change while a copy is being written, so the same block can be seen twice.
      if ($held -and $held.text -ceq $found.value) { $held.seq = $now; continue }
      $n++
      $held = @{ n = $n; text = $found.value; seq = $now }
      Say ("ANSWERS $n " + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($found.value)))
    } elseif (-not ($found.kind -eq 'text' -and (Is-Block $found.value))) { $before = $found }
  }
}

while ($true) {
  $now = Seq
  if ($null -ne $seen -and $now -eq $seen) {
    if (Parent-Gone) { exit 0 }
    continue
  }
  try { $found = Look } catch {
    # The number stays unseen, so the look is tried again on the next pass.
    Say ("ERROR could not look at the clipboard: " + $_.Exception.GetType().Name)
    if (Parent-Gone) { exit 0 }
    continue
  }
  $seen = $now
  if (-not ($found.kind -eq 'text' -and (Has-Block $found.value))) {
    if (-not ($found.kind -eq 'text' -and (Is-Block $found.value))) { $before = $found }
    continue
  }

  Say ('ANSWERS ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($found.value)))
  $found = $null
  $word = [Console]::In.ReadLine()
  if ($null -eq $word -or $word -eq 'keep') { exit 0 }
  if ($word -eq 'ignore') { $seen = Seq; continue }
  if ($word -ne 'restore') { Say 'ERROR unknown answer on stdin; the block stays on the clipboard'; exit 2 }
  try { Put-Back $now } catch { Say ('ERROR could not put back what the clipboard held: ' + $_.Exception.GetType().Name); exit 1 }
  exit 0
}
