# Start the authoritative-benchmark lanes as detached processes (idempotent).
# Detached so a tool-call/session event cannot double-spawn or orphan them;
# each lane records its PID under .run\<lane>.pid and logs under logs\<lane>.*.log
$ErrorActionPreference = 'Stop'

$BENCH = 'D:\Agent-Studio\Antigravity-Workspace\Paper-DoneGate-ZoomCockpit\04-待补外部实验脚手架\public-benchmarks'
$PY    = Join-Path $BENCH '.arb-venv\Scripts\python.exe'
$REPO  = 'D:\Agent-Studio\Antigravity-Workspace\ZoomCockpit-evidence-dev'
$CBM   = Join-Path $env:USERPROFILE '.cache\zoom-cockpit\bin\codebase-memory-mcp.exe'
$REPOS = 'D:\Agent-Studio\Antigravity-Workspace\.zc-swe-lite-repos'
$MSWEREPOS = 'D:\Agent-Studio\Antigravity-Workspace\.zc-multiswe\_snap'

New-Item -ItemType Directory -Force -Path "$BENCH\.run", "$BENCH\logs" | Out-Null

function Start-Lane {
    param([string]$Name, [string]$Script, [string[]]$ScriptArgs)
    $pidFile = Join-Path "$BENCH\.run" "$Name.pid"
    if (Test-Path $pidFile) {
        $old = (Get-Content $pidFile -Raw).Trim()
        if ($old -and (Get-Process -Id $old -ErrorAction SilentlyContinue)) {
            Write-Output "SKIP   $Name already running (pid=$old)"
            return
        }
    }
    $out = Join-Path "$BENCH\logs" "$Name.out.log"
    $err = Join-Path "$BENCH\logs" "$Name.err.log"
    $p = Start-Process -FilePath $PY -ArgumentList (@($Script) + $ScriptArgs) `
        -RedirectStandardOutput $out -RedirectStandardError $err `
        -WindowStyle Hidden -PassThru
    Set-Content -Path $pidFile -Value $p.Id -NoNewline
    Write-Output "START  $Name pid=$($p.Id)"
}

Start-Lane -Name 'swe0' -Script "$BENCH\run-swe-lite.py" -ScriptArgs @(
    '--cockpit', $REPO, '--cbm', $CBM,
    '--repos-dir', $REPOS, '--index-cache', (Join-Path $env:TEMP 'zc-swe\s0'),
    '--output-dir', "$BENCH\swe-lite-results",
    '--keep-checkouts', '--clear-index-cache', '--cbm-workers', '2',
    '--shards', '2', '--shard', '0'
)

Start-Lane -Name 'swe1' -Script "$BENCH\run-swe-lite.py" -ScriptArgs @(
    '--cockpit', $REPO, '--cbm', $CBM,
    '--repos-dir', $REPOS, '--index-cache', (Join-Path $env:TEMP 'zc-swe\s1'),
    '--output-dir', "$BENCH\swe-lite-results",
    '--keep-checkouts', '--clear-index-cache', '--cbm-workers', '2',
    '--shards', '2', '--shard', '1'
)

Start-Lane -Name 'mswe' -Script "$BENCH\run-multiswe.py" -ScriptArgs @(
    '--cockpit', $REPO, '--cbm', $CBM,
    '--repos-dir', $MSWEREPOS, '--index-cache', (Join-Path $env:TEMP 'zc-mswe-idx'),
    '--output-dir', "$BENCH\multiswe-results",
    '--langs', 'python,ts,go,java', '--per-lang', '25', '--seed', '13', '--cbm-workers', '2'
)

Write-Output '--- active python runners ---'
Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
    Where-Object { $_.CommandLine -match 'run-(swe-lite|multiswe)\.py' } |
    Select-Object ProcessId, @{n='lane'; e={ if ($_.CommandLine -match 'run-multiswe') { 'mswe' } elseif ($_.CommandLine -match '--shard 0') { 'swe0' } else { 'swe1' } }} |
    Format-Table -AutoSize
