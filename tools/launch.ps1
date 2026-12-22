$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $instance = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($project.ToLowerInvariant()))).Replace('-', '').ToLowerInvariant()
} finally { $sha.Dispose() }

function Get-StudioIdentity([string]$address) {
    try { Invoke-RestMethod "$address/api/identity" -UseBasicParsing -TimeoutSec 1 -MaximumRedirection 0 }
    catch { $null }
}

function Open-StudioBrowser {
    param([string]$Address)
    if ($env:STUDIO_NO_BROWSER -eq '1') { return }
    try {
        Start-Process -FilePath $Address -WorkingDirectory $env:SystemRoot
        return
    } catch {
        # Windows may deny the URL association while still allowing direct browser launch.
    }
    $locations = @(
        'BraveSoftware\Brave-Browser\Application\brave.exe'
        'Microsoft\Edge\Application\msedge.exe'
        'Google\Chrome\Application\chrome.exe'
    )
    $installRoots = @($env:ProgramW6432, $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) |
        Where-Object { $_ } | Select-Object -Unique
    foreach ($location in $locations) {
        foreach ($installRoot in $installRoots) {
            $browser = Join-Path $installRoot $location
            if (-not (Test-Path -LiteralPath $browser -PathType Leaf)) { continue }
            try {
                Start-Process -FilePath $browser -ArgumentList $Address -WorkingDirectory $env:SystemRoot
                return
            } catch {
                # Try the next installed browser.
            }
        }
    }
    throw "Windows could not open a browser. Open $Address in your browser. The studio is running."
}

try {
    $node = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $node) { throw 'Install Node.js 20 or later and reopen the launcher.' }
    if ($env:STUDIO_PORT) {
        $requested = 0
        if (-not [int]::TryParse($env:STUDIO_PORT, [ref]$requested) -or $requested -lt 1024 -or $requested -gt 65535) {
            throw 'STUDIO_PORT must be between 1024 and 65535.'
        }
        $ports = @($requested)
    } else {
        $ports = 41752..41756
    }
    # Windows PowerShell can spend a full second probing each unused port.
    # Keep the identity handshake for listeners and fall back if enumeration is unavailable.
    $listening = $null
    try {
        $listening = @([System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
            ForEach-Object { $_.Port })
    } catch { $listening = $null }
    $free = @()
    foreach ($port in $ports) {
        if ($null -ne $listening -and $port -notin $listening) {
            $free += $port
            continue
        }
        $address = 'http://127.0.0.1:' + $port
        $running = Get-StudioIdentity $address
        if ($running.instance -eq $instance -and $running.sessionShutdown -and $running.revisionRetirement) {
            Write-Host "Beamer Presenter Studio is running at $address"
            Open-StudioBrowser -Address $address
            exit 0
        }
        if ($running.instance -eq $instance) { throw 'A previous or foreground studio is running. Save its drafts and exit it before launching this version.' }
        if (-not $running) { $free += $port }
    }
    $startupSeconds = 180
    foreach ($port in $free) {
        $address = 'http://127.0.0.1:' + $port
        $env:STUDIO_PORT = [string]$port
        $env:STUDIO_ISOLATE_ASSETS = $null
        $env:STUDIO_HANDOVER_KEY = $null
        $env:STUDIO_MANAGED = '1'
        $process = Start-Process -FilePath $node.Source -ArgumentList ('"{0}"' -f (Join-Path $project 'tools\server.mjs')) -WorkingDirectory $env:SystemRoot -WindowStyle Hidden -PassThru
        $startup = [Diagnostics.Stopwatch]::StartNew()
        while ($startup.Elapsed.TotalSeconds -lt $startupSeconds) {
            $running = Get-StudioIdentity $address
            if ($running.instance -eq $instance -and $running.sessionShutdown -and $running.revisionRetirement) {
                Write-Host "Beamer Presenter Studio is running at $address"
                Open-StudioBrowser -Address $address
                exit 0
            }
            if ($process.HasExited) { break }
            Start-Sleep -Milliseconds 200
        }
        if (-not $process.HasExited) { throw 'The local service is taking longer to start. Reopen the launcher to check again.' }
    }
    throw ('The local studio could not start. Check the Beamer source, TeX and Poppler tools, and local ports {0}.' -f ($ports -join ', '))
} catch {
    Write-Host $_.Exception.Message
    exit 1
}

