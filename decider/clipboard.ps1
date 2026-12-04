# Watches the clipboard for the answers block of one decider form, for decider/watcher.mjs, which
# starts this once, reads its stdout and answers on its stdin.
#
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File clipboard.ps1 -Start <first line> -End <last line> -ParentPid <pid>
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
# every change this script checks for those formats first, and when one is there it never reads the
# text: it keeps only the fact that something private was there, and never puts it back.
#
# When the clipboard's text holds the answers block (the -Start line, and an -End line after it),
# this writes one line to stdout, "ANSWERS " and the base64 of the UTF-8 text. It then
# leaves the clipboard alone and waits for one line on stdin from the watcher:
#   restore  the answers reached the chat: put back what the clipboard held before the block (its
#            text; nothing, for something private or for anything that is not text), but only when
#            the clipboard still holds the block, so that a newer copy by the developer stays
#   keep     the answers did not reach the chat: leave the block, so that the developer can paste it
#   ignore   the watcher found no answers of this form in the text: carry on watching
# After restore or keep it exits. When stdin closes (the watcher is gone), it exits and leaves the
# block on the clipboard.
#
# It keeps only the one earlier text, in memory, and writes no clipboard text anywhere but the
# ANSWERS line, because the developer copies passwords. Its other lines are "READY" once it is
# listening and "ERROR <what failed>", which names no clipboard text.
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
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Namespace BloomDecider -Name Clip -MemberDefinition @'
[DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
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

# What the clipboard holds: @{ kind = 'private' | 'text' | 'other'; text }, from one data object
# taken from the clipboard. Private content's text is never read. Windows Forms retries for a
# moment when another program has the clipboard open; a look that still fails throws.
function Look {
  $data = $clip::GetDataObject()
  if ($null -eq $data) { return @{ kind = 'other'; text = $null } }
  foreach ($f in $private) { if ($data.GetDataPresent($f)) { return @{ kind = 'private'; text = $null } } }
  if ($data.GetDataPresent([System.Windows.Forms.DataFormats]::UnicodeText)) {
    return @{ kind = 'text'; text = [string]$data.GetData([System.Windows.Forms.DataFormats]::UnicodeText) }
  }
  return @{ kind = 'other'; text = $null }
}

function Has-Block([string]$text) {
  if (-not $text) { return $false }
  $from = $text.IndexOf($Start, [StringComparison]::Ordinal)
  return $from -ge 0 -and $text.IndexOf($End, $from + $Start.Length, [StringComparison]::Ordinal) -ge 0
}

# Waits a quarter of a second, and says whether the parent process ended meanwhile.
function Parent-Gone {
  if ($parent) { return $parent.WaitForExit(250) }
  Start-Sleep -Milliseconds 250
  return $false
}

# What the clipboard held before the answers came.
$before = @{ kind = 'other'; text = $null }
$seen = Seq
try { $before = Look } catch { Say ("ERROR could not look at the clipboard at the start: " + $_.Exception.GetType().Name) }
Say 'READY'

while ($true) {
  if (Parent-Gone) { exit 0 }
  $now = Seq
  if ($now -eq $seen) { continue }
  try { $found = Look } catch {
    # The number stays unseen, so the look is tried again on the next pass.
    Say ("ERROR could not look at the clipboard: " + $_.Exception.GetType().Name)
    continue
  }
  $seen = $now
  if (-not ($found.kind -eq 'text' -and (Has-Block $found.text))) { $before = $found; continue }

  Say ('ANSWERS ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($found.text)))
  $found = $null
  $word = [Console]::In.ReadLine()
  if ($null -eq $word -or $word -eq 'keep') { exit 0 }
  if ($word -eq 'ignore') { $seen = Seq; continue }
  if ($word -ne 'restore') { Say 'ERROR unknown answer on stdin; the block stays on the clipboard'; exit 2 }
  # A copy made since the block came has changed the number: that newer content stays.
  if ((Seq) -ne $now) { exit 0 }
  try {
    if ($before.kind -eq 'text' -and $before.text) { $clip::SetText($before.text) } else { $clip::Clear() }
  } catch { Say ('ERROR could not put back what the clipboard held: ' + $_.Exception.GetType().Name); exit 1 }
  exit 0
}
