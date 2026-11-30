# Chunked SWE-bench Lite driver.
# Why: building one CBM index per worktree (~150-300 MB) for 274 instances in a single
# run overflows the temp drive, while clearing the cache inside the runner races with the
# still-exiting CBM daemon (observed as cold=120s, cbm=False). Running in fixed-size chunks
# bounds the disk, and the cache is wiped only between chunks, when no daemon is alive.
$ErrorActionPreference = 'Stop'

$BENCH = 'D:\Agent-Studio\Antigravity-Workspace\Paper-DoneGate-ZoomCockpit\04-待补外部实验脚手架\public-benchmarks'
$PY    = Join-Path $BENCH '.arb-venv\Scripts\python.exe'
$REPO  = 'D:\Agent-Studio\Antigravity-Workspace\ZoomCockpit-evidence-dev'
$CBM   = Join-Path $env:USERPROFILE '.cache\zoom-cockpit\bin\codebase-memory-mcp.exe'
$REPOS = 'D:\Agent-Studio\Antigravity-Workspace\.zc-swe-lite-repos'
$OUT   = Join-Path $BENCH 'swe-lite-results'
$CACHE = Join-Path $env:TEMP 'zc-swe-chunk'
$LogDir = Join-Path $BENCH 'logs'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

$CHUNK = 40
$round = 0

function Pending-Count {
    $lines = 0
    foreach ($f in Get-ChildItem "$OUT\cases*.jsonl" -ErrorAction SilentlyContinue) {
        $lines += (Get-Content $f.FullName | Where-Object { $_.Trim() } | Measure-Object -Line).Lines
    }
    return $lines
}

while ($true) {
    $done = Pending-Count
    if ($done -ge 274) { break }
    $round++
    Write-Output ("=== round {0}: {1}/274 done ===" -f $round, $done)

    # both shards run concurrently; one chunk of ~40 pending instances each
    $procs = @()
    foreach ($shard in 0, 1) {
        $chunkLog = Join-Path $LogDir ("chunk-r{0}-s{1}.log" -f $round, $shard)
        $chunkErr = Join-Path $LogDir ("chunk-r{0}-s{1}.err.log" -f $round, $shard)
        $args = @(
            "$BENCH\run-swe-lite.py",
            '--cockpit', $REPO, '--cbm', $CBM,
            '--repos-dir', $REPOS,
            '--index-cache', (Join-Path $CACHE "s$shard"),
            '--output-dir', $OUT,
            '--keep-checkouts', '--cbm-workers', '2',
            '--shards', '2', '--shard', "$shard", '--limit', "$CHUNK"
        )
        $procs += Start-Process -FilePath $PY -ArgumentList $args -RedirectStandardOutput $chunkLog -RedirectStandardError $chunkErr -WindowStyle Hidden -PassThru
    }
    foreach ($p in $procs) { Wait-Process -Id $p.Id -ErrorAction SilentlyContinue }
    # the venv launcher may return before the real interpreter exits; wait for the work to end
    for ($i = 0; $i -lt 900; $i++) {
        $left = Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
            Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match 'run-swe-lite\.py' }
        if (-not $left) { break }
        Start-Sleep -Seconds 2
    }
    foreach ($shard in 0, 1) {
        $chunkLog = Join-Path $LogDir ("chunk-r{0}-s{1}.log" -f $round, $shard)
        if (Test-Path $chunkLog) {
            Write-Output ("--- shard {0} tail ---" -f $shard)
            Get-Content $chunkLog | Where-Object { $_ -match '^\[|pending' } | Select-Object -Last 2
        }
    }

    # between chunks: nobody holds the index DBs any more
    Start-Sleep -Seconds 5
    Remove-Item -Recurse -Force $CACHE -ErrorAction SilentlyContinue
    $after = Pending-Count
    Write-Output ("=== round {0} finished: {1}/274 ===" -f $round, $after)
    if ($after -le $done) {
        Write-Output 'no progress in this round; stopping to avoid a busy loop'
        break
    }
}
Write-Output 'SWE-bench Lite chunked driver finished'
