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

# Puts the kept content back on the clipboard, or empties it when nothing was kept. Windows makes
# the other picture formats (CF_BITMAP among them) from the device-independent bitmap.
function Put-Back {
  $v = $script:before.value
  switch ($script:before.kind) {
    'text' { if ($v) { $clip::SetText($v) } else { $clip::Clear() } }
    'picture' {
      $d = New-Object System.Windows.Forms.DataObject
      $d.SetData($formats::Dib, (New-Object System.IO.MemoryStream (,$v)))
      $clip::SetDataObject($d, $true)
    }
    'files' { $clip::SetFileDropList($v) }
    default { $clip::Clear() }
  }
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

# What the clipboard held before the answers came. The first pass looks at once, whatever the
# sequence number.
$before = @{ kind = 'other'; value = $null }
$seen = $null
Say 'READY'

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
  if (-not ($found.kind -eq 'text' -and (Has-Block $found.value))) { $before = $found; continue }

  Say ('ANSWERS ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($found.value)))
  $found = $null
  $word = [Console]::In.ReadLine()
  if ($null -eq $word -or $word -eq 'keep') { exit 0 }
  if ($word -eq 'ignore') { $seen = Seq; continue }
  if ($word -ne 'restore') { Say 'ERROR unknown answer on stdin; the block stays on the clipboard'; exit 2 }
  # A copy made since the block came has changed the number: that newer content stays.
  if ((Seq) -ne $now) { exit 0 }
  try { Put-Back } catch { Say ('ERROR could not put back what the clipboard held: ' + $_.Exception.GetType().Name); exit 1 }
  exit 0
}
