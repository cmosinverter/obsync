# Finds out which WebDAV MOVE variants a server accepts, to debug HTTP 412 on MOVE.
# Works only inside a temporary folder /<Share>/_obsync-diag-xxxxxxxx/ and deletes it at the end.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File .\scripts\diagnose-move.ps1 -Base https://webdav.example.com
#   Optional: -LanBase https://192.168.1.10:5006 (also test directly, skipping the reverse proxy;
#             certificate checks are skipped for this one) -User obsidian-user -Share obsidian

param(
    [Parameter(Mandatory = $true)][string]$Base,
    [string]$LanBase = "",
    [string]$Share = "obsidian",
    [string]$User = "obsidian-user"
)

$ErrorActionPreference = "Stop"

function Read-Pass([string]$prompt) {
    $s = Read-Host $prompt -AsSecureString
    $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

# Credentials go to a curl config file, so the password is not on the command line.
$cfg = Join-Path $env:TEMP ("obsync-diag-" + [guid]::NewGuid().ToString("N") + ".cfg")
$pass = Read-Pass "Password for $User"
$v = "${User}:${pass}".Replace('\', '\\').Replace('"', '\"')
[IO.File]::WriteAllText($cfg, "user = `"$v`"`n", (New-Object Text.UTF8Encoding($false)))
$body = Join-Path $env:TEMP ("obsync-diag-" + [guid]::NewGuid().ToString("N") + ".txt")
$src = Join-Path $env:TEMP ("obsync-diag-" + [guid]::NewGuid().ToString("N") + ".md")
[IO.File]::WriteAllText($src, "diagnostic file`n", (New-Object Text.UTF8Encoding($false)))

function Invoke-Dav([string]$root, [bool]$insecure, [string]$method, [string]$path, [string[]]$extra = @()) {
    $a = @("-s", "-K", $cfg, "-o", $body, "-w", "%{http_code}", "-X", $method)
    if ($insecure) { $a += "-k" }
    $code = & curl.exe @($a + $extra + @("$root$path"))
    return ([string]$code).Trim()
}

function Show([string]$label, [string]$code, [string]$expect) {
    $mark = if ($code -like $expect) { "ok  " } else { "FAIL" }
    $line = "[{0}] {1,-62} {2}" -f $mark, $label, $code
    if ($code -notlike "2*") {
        $text = ""
        if (Test-Path $body) { $text = (Get-Content $body -Raw -ErrorAction SilentlyContinue) }
        if ($text) { $line += "  | " + (($text -replace '<[^>]+>', ' ' -replace '\s+', ' ').Trim()).Substring(0, [Math]::Min(160, ($text -replace '<[^>]+>', ' ' -replace '\s+', ' ').Trim().Length)) }
    }
    Write-Host $line
}

function Test-Base([string]$root, [bool]$insecure, [string]$name) {
    $dir = "/$Share/_obsync-diag-" + [guid]::NewGuid().ToString("N").Substring(0, 8) + "/"
    $dest = { param($p) @("-H", "Destination: $root$dir$p") }
    $put = { param($p) Invoke-Dav $root $insecure "PUT" "$dir$p" @("-T", $src) }

    Write-Host ""
    Write-Host "== $name ($root) =="
    Show "MKCOL test folder" (Invoke-Dav $root $insecure "MKCOL" $dir) "201"
    foreach ($d in @(".sync/", ".sync/trash/", ".sync/trash/run1/", ".sync/tmp/", "trash/", "trash/run1/")) {
        Show "MKCOL $d" (Invoke-Dav $root $insecure "MKCOL" "$dir$d") "201"
    }

    & $put "a1.md" | Out-Null
    Show "MOVE a1 -> b1 (no Overwrite header)" (Invoke-Dav $root $insecure "MOVE" "${dir}a1.md" (& $dest "b1.md")) "201"
    & $put "a2.md" | Out-Null
    Show "MOVE a2 -> b2 (Overwrite: T, new destination)" (Invoke-Dav $root $insecure "MOVE" "${dir}a2.md" ((& $dest "b2.md") + @("-H", "Overwrite: T"))) "201"
    & $put "a3.md" | Out-Null
    Show "MOVE a3 -> b2 (Overwrite: T, existing destination)" (Invoke-Dav $root $insecure "MOVE" "${dir}a3.md" ((& $dest "b2.md") + @("-H", "Overwrite: T"))) "20?"
    & $put "a4.md" | Out-Null
    Show "MOVE a4 -> b4 (Overwrite: F, new destination)" (Invoke-Dav $root $insecure "MOVE" "${dir}a4.md" ((& $dest "b4.md") + @("-H", "Overwrite: F"))) "201"

    & $put "a5.md" | Out-Null
    Show "MOVE a5 -> trash/run1/a5 (plain folder, Overwrite: T)" (Invoke-Dav $root $insecure "MOVE" "${dir}a5.md" ((& $dest "trash/run1/a5.md") + @("-H", "Overwrite: T"))) "201"
    & $put "a6.md" | Out-Null
    Show "MOVE a6 -> .sync/trash/run1/a6 (dot folder, Overwrite: T)" (Invoke-Dav $root $insecure "MOVE" "${dir}a6.md" ((& $dest ".sync/trash/run1/a6.md") + @("-H", "Overwrite: T"))) "201"
    & $put "a7.md" | Out-Null
    Show "MOVE a7 -> .sync/trash/run1/a7 (dot folder, no Overwrite)" (Invoke-Dav $root $insecure "MOVE" "${dir}a7.md" (& $dest ".sync/trash/run1/a7.md")) "201"

    # Same as the plugin's upload: PUT to .sync/tmp, MOVE into place, then MOVE that file to the trash.
    Show "PUT .sync/tmp/u1" (& $put ".sync/tmp/u1") "201"
    Show "MOVE .sync/tmp/u1 -> up.md (Overwrite: T)  [plugin upload]" (Invoke-Dav $root $insecure "MOVE" "${dir}.sync/tmp/u1" ((& $dest "up.md") + @("-H", "Overwrite: T"))) "201"
    Show "MOVE up.md -> .sync/trash/run1/up.md (Overwrite: T)  [plugin delete]" (Invoke-Dav $root $insecure "MOVE" "${dir}up.md" ((& $dest ".sync/trash/run1/up.md") + @("-H", "Overwrite: T"))) "201"
    Show "PUT .sync/tmp/u2" (& $put ".sync/tmp/u2") "201"
    Show "MOVE .sync/tmp/u2 -> up2.md (Overwrite: T)" (Invoke-Dav $root $insecure "MOVE" "${dir}.sync/tmp/u2" ((& $dest "up2.md") + @("-H", "Overwrite: T"))) "201"
    Show "MOVE up2.md -> trash/run1/up2.md (plain folder, Overwrite: T)" (Invoke-Dav $root $insecure "MOVE" "${dir}up2.md" ((& $dest "trash/run1/up2.md") + @("-H", "Overwrite: T"))) "201"

    # The iOS HTTP cache adds If-None-Match with a cached ETag; does that alone cause the 412?
    & $put "c1.md" | Out-Null
    # Apache gives weak ETags (W/...) to files modified within the last second, and weak ETags
    # never match for MOVE; files on a device are older, so wait for a strong ETag.
    Start-Sleep -Seconds 2
    Invoke-Dav $root $insecure "PROPFIND" "${dir}c1.md" @("-H", "Depth: 0") | Out-Null
    $etag = ""
    $m = [regex]::Match((Get-Content $body -Raw), "getetag>([^<]+)<")
    if ($m.Success) { $etag = $m.Groups[1].Value }
    Write-Host "       ETag of c1.md: $etag"
    Show "MOVE c1 -> .sync/trash/run1/c1 with If-None-Match: <its ETag>" (Invoke-Dav $root $insecure "MOVE" "${dir}c1.md" ((& $dest ".sync/trash/run1/c1.md") + @("-H", "Overwrite: T", "-H", "If-None-Match: $etag"))) "412"

    # The fix: a unique query on every request. The server must ignore it.
    $q = "?obsync=diag" + [guid]::NewGuid().ToString("N").Substring(0, 6)
    Show "PUT q1.md$q" (Invoke-Dav $root $insecure "PUT" "${dir}q1.md$q" @("-T", $src, "-H", "Cache-Control: no-store")) "201"
    Show "GET q1.md$q" (Invoke-Dav $root $insecure "GET" "${dir}q1.md$q") "200"
    Show "PROPFIND q1.md$q (Depth 0)" (Invoke-Dav $root $insecure "PROPFIND" "${dir}q1.md$q" @("-H", "Depth: 0")) "207"
    Show "MOVE q1.md$q -> .sync/trash/run1/q1.md" (Invoke-Dav $root $insecure "MOVE" "${dir}q1.md$q" ((& $dest ".sync/trash/run1/q1.md") + @("-H", "Overwrite: T"))) "201"
    Show "  -> .sync/trash/run1/q1.md exists (no query in the name)" (Invoke-Dav $root $insecure "GET" "${dir}.sync/trash/run1/q1.md") "200"
    Show "MKCOL qdir/$q" (Invoke-Dav $root $insecure "MKCOL" "${dir}qdir/$q") "201"
    Show "PROPFIND qdir/$q (Depth 1)" (Invoke-Dav $root $insecure "PROPFIND" "${dir}qdir/$q" @("-H", "Depth: 1")) "207"
    Show "DELETE qdir/$q" (Invoke-Dav $root $insecure "DELETE" "${dir}qdir/$q") "20?"
    Invoke-Dav $root $insecure "PROPFIND" $dir @("-H", "Depth: 1") | Out-Null
    $stray = ([regex]::Matches((Get-Content $body -Raw), "href>([^<]+)<") | ForEach-Object { [uri]::UnescapeDataString($_.Groups[1].Value) }) -match "obsync="
    if ($stray) { Write-Host "[FAIL] files named after the query exist: $($stray -join ', ')" }
    else { Write-Host "[ok  ] no file or folder name contains the query" }

    Show "DELETE test folder" (Invoke-Dav $root $insecure "DELETE" $dir) "20?"
}

try {
    Test-Base $Base $false "Through the given address"
    if ($LanBase) { Test-Base $LanBase $true "Directly over the LAN (certificate not checked)" }
}
finally {
    Remove-Item $cfg, $body, $src -ErrorAction SilentlyContinue
}
Write-Host ""
Write-Host "Done. Paste everything above."
