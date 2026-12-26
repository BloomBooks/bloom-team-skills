# Watches the clipboard for the blocks of answers of deciders, for decider/watcher.mjs, which starts
# this, reads its stdout and answers on its stdin.
#
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File clipboard.ps1 -Start <words> -End <last line> -ParentPid <pid>
#
# -Start is what the first line of every block starts with, and -End is a block's last line. Both
# come from decider-format.mjs (BLOCK_MARK and BLOCK_END), the one place that defines them.
#
# Only one program can have the clipboard open at a time, and a copy in another program fails when
# it finds the clipboard open. So this script never opens the clipboard on a timer: it asks Windows
# for the clipboard's sequence number (GetClipboardSequenceNumber, which opens nothing) every 10 to
# 15 ms, and looks at the clipboard only when that number changed. A look opens the clipboard once and
# reads everything while it is open, so it never sees a copy that is only half written. (The
# clipboard class of Windows Forms does: it then gives no text, or none of the formats, and no error.)
#
# Content that a password manager copies carries one of the clipboard formats
# ExcludeClipboardContentFromMonitorProcessing, CanIncludeInClipboardHistory or
# CanUploadToCloudClipboard, which ask programs that watch the clipboard to leave it alone. So on
# every change this script checks for those formats first, and when one is there it never reads
# the content, whatever its kind: it keeps only the fact that something private was there, and
# never puts it back.
#
# Otherwise it keeps what the clipboard holds, in memory, as the content to put back: its text
# when it has text (a copy with text and other formats too is kept as text), else a picture, as its
# device-independent bitmap (CF_DIB), else a list of files (CF_HDROP), each as its raw bytes. A
# picture of more than 16 MB is not kept, since this process lives for days. Anything else is kept as
# nothing. It keeps only the one latest content, replacing it on each change.
#
# When the clipboard's text holds a block (the -Start words, and an -End line after them), this
# writes one line to stdout: "ANSWERS <number> " and the base64 of the UTF-8 text. It looks at the
# clipboard as soon as it starts, so a block that is there already (the developer clicked while no
# watcher ran) is reported too; nothing was kept before it then. The developer may click the button
# of the next question while the answer to the last one is still on its way to its chat, so it goes on
# watching, and the watcher's words on stdin carry the number of the text that they are about:
#   restore 3  the answers reached their chats: put back the kept content (its text, picture or list
#              of files; for something private, a picture over 16 MB or anything else, an empty
#              clipboard), but only when the clipboard still holds the block, so that a newer copy
#              by the developer stays
#   keep 3     the answers did not reach a chat: leave the text, so that the developer can paste it
#   ignore 3   nothing waits for the answers in the text: keep it as content to put back
# It acts on a word only while that text is the last one with a block that came, and puts back what
# the clipboard held before the first of them. When stdin closes (the watcher is gone), it exits and
# leaves the clipboard as it is.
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
  [int]$ParentPid = 0
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms   # for the window that Put-Back needs
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Threading;
namespace BloomDecider {
  // What the clipboard held at the sequence number Sequence: the raw bytes of one format. A Format
  // of 0 is nothing that can be put back.
  public class Content { public uint Sequence, Format; public byte[] Bytes; public string Text; }

  public static class Clip {
    [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll", SetLastError = true)] static extern bool OpenClipboard(IntPtr owner);
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll")] static extern bool EmptyClipboard();
    [DllImport("user32.dll")] static extern bool IsClipboardFormatAvailable(uint format);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr GetClipboardData(uint format);
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetClipboardData(uint format, IntPtr memory);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint flags, UIntPtr bytes);
    [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr memory);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr memory);
    [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr memory);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalFree(IntPtr memory);
    const uint CF_DIB = 8, CF_UNICODETEXT = 13, CF_HDROP = 15, GMEM_MOVEABLE = 2, MaxPictureBytes = 16 << 20;
    static readonly string[] Private = { "ExcludeClipboardContentFromMonitorProcessing", "CanIncludeInClipboardHistory", "CanUploadToCloudClipboard" };

    // Throws when the clipboard stays open in another program for about a second.
    static void Open(IntPtr owner) {
      for (int tries = 0; !OpenClipboard(owner); tries++) {
        if (tries >= 40) throw new Win32Exception("the clipboard stayed open in another program");
        Thread.Sleep(25);
      }
    }

    // Waits until the clipboard's sequence number is not `seen`, for `ms` at most, looking about
    // every 10 to 15 ms. It opens nothing.
    public static void WaitForChange(uint seen, int ms) {
      int start = Environment.TickCount;
      while (GetClipboardSequenceNumber() == seen && unchecked(Environment.TickCount - start) < ms) Thread.Sleep(10);
    }

    // Private content is never read, and content that its program fails to give cannot be: the Format is 0.
    public static Content Look() {
      Open(IntPtr.Zero);
      try {
        Content found = new Content { Sequence = GetClipboardSequenceNumber() };
        foreach (string name in Private) if (IsClipboardFormatAvailable(RegisterClipboardFormat(name))) return found;
        foreach (uint format in new uint[] { CF_UNICODETEXT, CF_DIB, CF_HDROP }) {
          if (!IsClipboardFormatAvailable(format)) continue;
          IntPtr memory = GetClipboardData(format);
          if (memory == IntPtr.Zero) return found;
          ulong size = GlobalSize(memory).ToUInt64();
          if (format == CF_DIB && size > MaxPictureBytes) return found;
          found.Format = format;
          found.Bytes = new byte[size];
          IntPtr start = GlobalLock(memory);
          Marshal.Copy(start, found.Bytes, 0, found.Bytes.Length);
          if (format == CF_UNICODETEXT) found.Text = Marshal.PtrToStringUni(start);
          GlobalUnlock(memory);
          return found;
        }
        return found;
      } finally { CloseClipboard(); }
    }

    // Puts `content` on the clipboard, but only when the clipboard's sequence number is still
    // `sequence`. The number is compared while this process holds the clipboard open, so no copy can
    // come between the comparison and the write.
    public static void PutBackIfUnchanged(IntPtr owner, uint sequence, Content content) {
      Open(owner);
      try {
        if (GetClipboardSequenceNumber() != sequence) return;
        EmptyClipboard();
        if (content.Format == 0) return;
        IntPtr memory = GlobalAlloc(GMEM_MOVEABLE, (UIntPtr)content.Bytes.Length);
        if (memory == IntPtr.Zero) throw new OutOfMemoryException();
        Marshal.Copy(content.Bytes, 0, GlobalLock(memory), content.Bytes.Length);
        GlobalUnlock(memory);
        if (SetClipboardData(content.Format, memory) == IntPtr.Zero) { GlobalFree(memory); throw new Win32Exception(); }
      } finally { CloseClipboard(); }
    }
  }
}
'@

$parent = $null
if ($ParentPid -gt 0) {
  try { $parent = [Diagnostics.Process]::GetProcessById($ParentPid) } catch { exit 0 }
}
$out = [Console]::Out

function Say([string]$line) { $out.WriteLine($line); $out.Flush() }

# Puts the kept content back on the clipboard, or empties it when nothing was kept, but only when
# the clipboard's sequence number is still $sequence: a copy that the developer made after the
# block came stays. Windows makes the other picture formats (CF_BITMAP among them) from the
# device-independent bitmap. The clipboard takes a window as the owner of what is written, so a
# hidden one is made for it.
function Put-Back([uint32]$sequence) {
  $owner = New-Object System.Windows.Forms.NativeWindow
  $owner.CreateHandle((New-Object System.Windows.Forms.CreateParams))
  try { [BloomDecider.Clip]::PutBackIfUnchanged($owner.Handle, $sequence, $script:before) } finally { $owner.DestroyHandle() }
}

# Keeps $content to put back. Its bytes hold all of it, and it may stay for days, so its text goes.
function Keep($content) { $content.Text = $null; $script:before = $content }

function Has-Block([string]$text) {
  if (-not $text) { return $false }
  $from = $text.IndexOf($Start, [StringComparison]::Ordinal)
  return $from -ge 0 -and $text.IndexOf($End, $from + $Start.Length, [StringComparison]::Ordinal) -ge 0
}

# What the clipboard held before the answers came. The first pass looks at once, whatever the
# sequence number.
$before = New-Object BloomDecider.Content
$seen = $null
Say 'READY'

# Console.In blocks even when it is read asynchronously, so stdin is read as a stream.
$in = New-Object System.IO.StreamReader ([Console]::OpenStandardInput())
$reading = $in.ReadLineAsync()
# The last text with a block that came, and its number.
$held = $null
$n = 0
while ($true) {
  while ($reading.IsCompleted) {
    if ($null -eq $reading.Result) { exit 0 }
    $word, $of = $reading.Result.Split(' ')
    if ($held -and $of -eq [string]$n) {
      if ($word -eq 'restore') { try { Put-Back $held.Sequence } catch { Say ('ERROR could not put back what the clipboard held: ' + $_.Exception.GetType().Name) } }
      if ($word -eq 'ignore') { Keep $held }
      $held = $null
    }
    $reading = $in.ReadLineAsync()
  }
  if ($parent -and $parent.HasExited) { exit 0 }
  if ($null -ne $seen) { [BloomDecider.Clip]::WaitForChange($seen, 100) }
  if ([BloomDecider.Clip]::GetClipboardSequenceNumber() -eq $seen) { continue }
  # Many programs write a copy in two steps, and a look between them makes the second one fail, and so
  # the copy. So this looks only once the clipboard has not changed for a tenth of a second.
  do {
    $now = [BloomDecider.Clip]::GetClipboardSequenceNumber()
    [BloomDecider.Clip]::WaitForChange($now, 100)
  } while ([BloomDecider.Clip]::GetClipboardSequenceNumber() -ne $now)
  try { $found = [BloomDecider.Clip]::Look() } catch {
    Say ("ERROR could not look at the clipboard: " + $_.Exception.GetType().Name)
    Start-Sleep -Milliseconds 20
    continue
  }
  $seen = $found.Sequence
  if (Has-Block $found.Text) {
    # A program may write its copy in two steps, so the same text can come twice.
    if ($held -and $held.Text -ceq $found.Text) { $held = $found; continue }
    $n++
    $held = $found
    Say ("ANSWERS $n " + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($found.Text)))
  } else { Keep $found }
}
