# Copyright © 2026 Zenin Easa Panthakkalakath
#
# Puts Konjugate's install folder on the machine's PATH (-Add) or takes it off (-Remove), so `konjugate` works from any shell and
# from an AI agent's client (`konjugate --cli mcp`, docs/proposals/mcpServer.md). Run by packaging/windows/installer.nsi, which
# carries this file in the installer and in the uninstaller.
#
# Why a script and not NSIS's own registry calls: NSIS reads a registry string into a buffer of 1,024 characters on its usual build,
# so a long PATH read and written back that way is cut short. And .NET's SetEnvironmentVariable writes the value expanded, which would
# turn every %SystemRoot% entry into a fixed path for good. This reads the value as stored, keeps its type (REG_EXPAND_SZ), and changes
# only the one entry: the folder, compared without case and without a trailing backslash, added once at the end, or removed wherever
# it is. Then it tells running programs the environment changed (WM_SETTINGCHANGE), so a newly started shell or client sees it.

param(
    [Parameter(Mandatory = $true)][string] $Folder,
    [switch] $Add,
    [switch] $Remove,
    # The key holding Path; the machine's by default. A test can name another (HKCU:\Software\...) to leave the real PATH alone.
    [string] $Key = 'SYSTEM\CurrentControlSet\Control\Session Manager\Environment',
    [ValidateSet('LocalMachine', 'CurrentUser')][string] $Hive = 'LocalMachine'
)

$ErrorActionPreference = 'Stop'
if ($Add -eq $Remove) { throw 'Say -Add or -Remove.' }

$normal = { param($entry) $entry.Trim().TrimEnd('\').ToLowerInvariant() }
$target = & $normal $Folder

$root = if ($Hive -eq 'LocalMachine') { [Microsoft.Win32.Registry]::LocalMachine } else { [Microsoft.Win32.Registry]::CurrentUser }
$environment = $root.OpenSubKey($Key, $true)
if (-not $environment) { $environment = $root.CreateSubKey($Key) }
try {
    $stored = $environment.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $kind = if ($environment.GetValueNames() -contains 'Path') { $environment.GetValueKind('Path') } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }
    if ($kind -ne [Microsoft.Win32.RegistryValueKind]::String -and $kind -ne [Microsoft.Win32.RegistryValueKind]::ExpandString) {
        throw "Path is a $kind value here, not a string; left as it is."
    }
    $entries = @($stored -split ';' | Where-Object { $_.Trim() -ne '' })
    $present = @($entries | Where-Object { (& $normal $_) -eq $target }).Count -gt 0

    # Joined first: in an argument list the comma binds tighter than -join.
    if ($Add -and -not $present) {
        $changed = (@($entries) + $Folder.TrimEnd('\')) -join ';'
    } elseif ($Remove -and $present) {
        $changed = @($entries | Where-Object { (& $normal $_) -ne $target }) -join ';'
    } else {
        return
    }
    $environment.SetValue('Path', $changed, $kind)
} finally {
    $environment.Close()
}

# Tell running programs (Explorer first) that the environment changed, as setx does; a program started afterwards gets the new PATH.
Add-Type -Namespace KonjugateInstaller -Name Native -MemberDefinition @'
[DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
public static extern System.IntPtr SendMessageTimeout(System.IntPtr window, uint message, System.UIntPtr wParam, string lParam,
    uint flags, uint timeout, out System.UIntPtr result);
'@
$ignored = [System.UIntPtr]::Zero
[void][KonjugateInstaller.Native]::SendMessageTimeout([System.IntPtr]0xffff, 0x001A, [System.UIntPtr]::Zero, 'Environment', 0x0002, 5000, [ref]$ignored)
