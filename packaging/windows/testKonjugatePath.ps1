# Copyright © 2026 Zenin Easa Panthakkalakath
#
# Checks packaging/windows/konjugatePath.ps1 on a scratch key under HKCU, never the real PATH: a long value (past the 1,024 characters
# NSIS's own registry calls would cut it to), an entry written with %SystemRoot% (kept unexpanded, and the value kept REG_EXPAND_SZ),
# the folder added once however often it is added, matched without case or a trailing backslash, and removed wherever it stood. Run on
# the release workflow's Windows runner, before the silent install that does it for real.

$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'konjugatePath.ps1'
$key = 'Software\KonjugatePathTest'
$folder = 'C:\Program Files\Konjugate'

function Fail($message) { Write-Error $message; exit 1 }
function Stored {
    $k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($key)
    try { return @{ Value = $k.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); Kind = $k.GetValueKind('Path') } } finally { $k.Close() }
}
# Switches passed by a hashtable: an array would pass '-Add' as a positional string.
function Run([string] $mode) { $switch = @{ $mode = $true }; & $script -Folder $folder -Hive CurrentUser -Key $key @switch }

[Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($key, $false)
$filler = (1..120 | ForEach-Object { "C:\Tools\Some long folder name number $_" }) -join ';'
$start = "%SystemRoot%\system32;$filler;C:\Other"
$k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($key)
$k.SetValue('Path', $start, [Microsoft.Win32.RegistryValueKind]::ExpandString)
$k.Close()
if ($start.Length -le 1024) { Fail 'The test PATH should be longer than NSIS could read.' }

try {
    Run 'Add'
    $after = Stored
    if ($after.Kind -ne [Microsoft.Win32.RegistryValueKind]::ExpandString) { Fail "The value became $($after.Kind)." }
    if ($after.Value -cne "$start;$folder") { Fail "Added wrongly: ...$($after.Value.Substring([Math]::Max(0, $after.Value.Length - 120)))" }

    Run 'Add'
    & $script -Folder 'c:\program files\konjugate\' -Hive CurrentUser -Key $key -Add
    if ((Stored).Value -cne "$start;$folder") { Fail 'The folder was added more than once.' }

    # Removed wherever it is, and whatever case it was written in.
    $k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($key)
    $k.SetValue('Path', "C:\PROGRAM FILES\KONJUGATE\;$start", [Microsoft.Win32.RegistryValueKind]::ExpandString)
    $k.Close()
    Run 'Remove'
    $after = Stored
    if ($after.Value -cne $start) { Fail "Removed wrongly: $($after.Value.Substring(0, [Math]::Min(120, $after.Value.Length)))" }
    if (-not $after.Value.StartsWith('%SystemRoot%')) { Fail 'An unexpanded entry was expanded.' }

    Run 'Remove'
    if ((Stored).Value -cne $start) { Fail 'Removing what is not there changed the value.' }
    Write-Host 'konjugatePath.ps1: adds once, removes wherever it is, keeps the value unexpanded and REG_EXPAND_SZ, past 1,024 characters.'
} finally {
    [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($key, $false)
}
