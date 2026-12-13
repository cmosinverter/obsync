# Local WebDAV test server (rclone serve webdav), standing in for the Synology NAS.
# Serves dev/remote over http://127.0.0.1:8080 with user "test" / password "test".
# dev/remote/obsidian mirrors the NAS's "obsidian" share: each folder under it is one vault.
param(
    [int]$Port = 8080,
    [string]$User = 'test',
    [string]$Pass = 'test'
)
$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot '..\dev\remote'
New-Item -ItemType Directory -Force (Join-Path $root 'obsidian') | Out-Null

$rclone = Get-Command rclone -ErrorAction SilentlyContinue
if ($rclone) { $exe = $rclone.Source }
else {
    $exe = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Rclone.Rclone*\*\rclone.exe" -ErrorAction SilentlyContinue |
        Select-Object -First 1 -ExpandProperty FullName
    if (-not $exe) { throw 'rclone not found. Install it: winget install Rclone.Rclone' }
}

Write-Host "WebDAV: http://127.0.0.1:$Port/obsidian/  (user $User / pass $Pass)  root: $((Resolve-Path $root).Path)"
& $exe serve webdav $root --addr "127.0.0.1:$Port" --user $User --pass $Pass
