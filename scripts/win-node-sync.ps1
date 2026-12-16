param(
    [switch]$Force
)

$ErrorActionPreference = 'Stop'

$RootDir = 'C:\wyx-api'
$RepoDir = Join-Path $RootDir 'repo'
$LogFile = Join-Path $RootDir 'logs\sync.log'
$LockPath = Join-Path $RootDir 'sync.lock'
$EnvPath = Join-Path $RootDir '.env'

New-Item -ItemType Directory -Force -Path (Join-Path $RootDir 'logs') | Out-Null

function Write-SyncLog {
    param([string]$Message)
    $ts = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    Add-Content -Path $LogFile -Value "[$ts] $Message" -Encoding UTF8
}

# Эксклюзивная блокировка, чтобы Task Scheduler и SSH-триггер не гонялись друг с другом.
$lockStream = $null
try {
    $lockStream = [System.IO.File]::Open($LockPath, [System.IO.FileMode]::OpenOrCreate, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
} catch {
    exit 0
}

try {
    $gitExe = if (Test-Path 'C:\wyx-api\git\cmd\git.exe') {
        'C:\wyx-api\git\cmd\git.exe'
    } elseif (Test-Path 'C:\Program Files\Git\cmd\git.exe') {
        'C:\Program Files\Git\cmd\git.exe'
    } else {
        (Get-Command git.exe -ErrorAction Stop).Source
    }

    & $gitExe -C $RepoDir fetch -q origin main
    if ($LASTEXITCODE -ne 0) {
        throw "git fetch failed with exit code $LASTEXITCODE"
    }

    $local = (& $gitExe -C $RepoDir rev-parse HEAD).Trim()
    $remote = (& $gitExe -C $RepoDir rev-parse origin/main).Trim()

    if (($local -eq $remote) -and (-not $Force)) {
        exit 0
    }

    $reqChanged = ''
    $torrentReqChanged = ''
    $backendChanged = ''
    if ($local -ne $remote) {
        $reqChanged = ((& $gitExe -C $RepoDir diff --name-only $local $remote -- backend/requirements.txt) -join "`n").Trim()
        $torrentReqChanged = ((& $gitExe -C $RepoDir diff --name-only $local $remote -- backend/requirements-torrent.txt) -join "`n").Trim()
        $backendChanged = ((& $gitExe -C $RepoDir diff --name-only $local $remote -- backend/) -join "`n").Trim()
        Write-SyncLog "Updating $local -> $remote"
        & $gitExe -C $RepoDir reset --hard origin/main | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "git reset failed with exit code $LASTEXITCODE"
        }
    } else {
        Write-SyncLog "Forced sync on $local"
    }

    $repoScript = Join-Path $RepoDir 'scripts\win-node-sync.ps1'
    $selfScript = Join-Path $RootDir 'win-node-sync.ps1'
    if (Test-Path $repoScript) {
        Copy-Item -Path $repoScript -Destination $selfScript -Force
    }

    if (Test-Path $EnvPath) {
        $envRaw = Get-Content -Path $EnvPath -Raw
        $envFixed = $envRaw
        if ($envFixed -match '(?m)^DEBUG=True\s*$') {
            $envFixed = [regex]::Replace($envFixed, '(?m)^DEBUG=True\s*$', 'DEBUG=False')
            Write-SyncLog 'Enforced DEBUG=False in .env'
        }
        if ($envFixed -match '/app/certs/') {
            $certsDir = (Join-Path $RepoDir 'backend\certs') + '\'
            $envFixed = $envFixed.Replace('/app/certs/', $certsDir)
            Write-SyncLog 'Rewrote /app/certs/ paths to Windows repo certs directory in .env'
        }
        if ($envFixed -ne $envRaw) {
            Set-Content -Path $EnvPath -Value $envFixed -NoNewline -Encoding UTF8
        }
    }

    if ($reqChanged -or $Force) {
        Write-SyncLog 'Installing Windows Python dependencies from requirements.txt'
        $reqSrc = Join-Path $RepoDir 'backend\requirements.txt'
        $reqWin = Join-Path $RootDir 'requirements-win.txt'
        $filtered = Get-Content -Path $reqSrc | Where-Object {
            $line = $_.Trim()
            $line -and (-not $line.StartsWith('#')) -and ($line -notmatch '^(gunicorn|uvicorn-worker|daphne|faster-whisper|av)\b')
        }
        Set-Content -Path $reqWin -Value $filtered -Encoding Ascii
        cmd /c "`"C:\wyx-api\venv\Scripts\pip.exe`" install -r `"$reqWin`" >> `"$LogFile`" 2>&1"
        if ($LASTEXITCODE -ne 0) {
            throw "pip install failed with exit code $LASTEXITCODE"
        }
    }

    $reqTorrent = Join-Path $RepoDir 'backend\requirements-torrent.txt'
    if ((Test-Path $reqTorrent) -and ($torrentReqChanged -or $Force)) {
        Write-SyncLog 'Installing torrent worker dependencies from requirements-torrent.txt'
        cmd /c "`"C:\wyx-api\venv\Scripts\pip.exe`" install -r `"$reqTorrent`" >> `"$LogFile`" 2>&1"
        if ($LASTEXITCODE -ne 0) {
            throw "pip install torrent deps failed with exit code $LASTEXITCODE"
        }
    }

    if ($backendChanged -or $Force) {
        Write-SyncLog 'Restarting wyx-api scheduled task'
        Stop-ScheduledTask -TaskName 'wyx-api' -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 1

        # Останавливаем ТОЛЬКО процессы внутри C:\wyx-api\, никогда не трогая C:\wyx-whisper.
        Get-CimInstance Win32_Process -Filter "Name='python.exe' OR Name='uvicorn.exe'" |
            Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('C:\wyx-api\', [System.StringComparison]::OrdinalIgnoreCase) } |
            ForEach-Object {
                Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
            }

        Start-Sleep -Seconds 1
        Start-ScheduledTask -TaskName 'wyx-api'

        $statusCode = 0
        for ($i = 0; $i -lt 20; $i++) {
            Start-Sleep -Seconds 1
            try {
                $resp = Invoke-WebRequest -Uri 'http://10.10.0.2:8000/api/wall/' -Headers @{ Host = 'hyax.ru' } -TimeoutSec 3 -UseBasicParsing
                $statusCode = [int]$resp.StatusCode
            } catch [System.Net.WebException] {
                if ($_.Exception.Response) {
                    $statusCode = [int]$_.Exception.Response.StatusCode
                } else {
                    $statusCode = 0
                }
            } catch {
                $statusCode = 0
            }
            if ($statusCode -eq 401) {
                break
            }
        }

        $headNow = (& $gitExe -C $RepoDir rev-parse --short HEAD).Trim()
        Write-SyncLog "Health check http://10.10.0.2:8000/api/wall/ on $headNow -> HTTP $statusCode"
        if ($statusCode -ne 401) {
            throw "Health check failed with HTTP $statusCode"
        }
    }
} finally {
    if ($lockStream) {
        $lockStream.Close()
        $lockStream.Dispose()
    }
}
