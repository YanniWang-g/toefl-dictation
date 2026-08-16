$ErrorActionPreference = "Stop"

function Stop-PlayerProcessTree {
    param([int]$ProcessId)

    $Children = Get-CimInstance Win32_Process -Filter "ParentProcessId = $ProcessId" -ErrorAction SilentlyContinue
    foreach ($Child in $Children) {
        Stop-PlayerProcessTree -ProcessId $Child.ProcessId
    }
    Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
}

$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$NodeCommand = Get-Command node.exe -ErrorAction Stop
$VinextCli = Join-Path $ProjectRoot "node_modules\vinext\dist\cli.js"
$VinextArguments = '"' + $VinextCli + '" dev'
$PlayerUrl = "http://localhost:3000/"
$LogFolder = Join-Path $ProjectRoot ".tmp\player"
$OutputLog = Join-Path $LogFolder "output.log"
$ErrorLog = Join-Path $LogFolder "error.log"

New-Item -ItemType Directory -Path $LogFolder -Force | Out-Null

try {
    $ExistingResponse = Invoke-WebRequest -Uri $PlayerUrl -UseBasicParsing -TimeoutSec 2
    if ($ExistingResponse.StatusCode -eq 200) {
        if ($env:TOEFL_PLAYER_SKIP_OPEN -ne "1") {
            Start-Process $PlayerUrl
        }
        Write-Host "TOEFL dictation player is already running." -ForegroundColor Green
        exit 0
    }
}
catch {
    # No existing player is running; start a new local server below.
}

$env:WRANGLER_LOG_PATH = ".wrangler/wrangler.log"
$ServerProcess = Start-Process `
    -FilePath $NodeCommand.Source `
    -ArgumentList $VinextArguments `
    -WorkingDirectory $ProjectRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput $OutputLog `
    -RedirectStandardError $ErrorLog `
    -PassThru

try {
    $Ready = $false
    for ($Attempt = 0; $Attempt -lt 60; $Attempt += 1) {
        if ($ServerProcess.HasExited) {
            break
        }
        try {
            $Response = Invoke-WebRequest -Uri $PlayerUrl -UseBasicParsing -TimeoutSec 2
            if ($Response.StatusCode -eq 200) {
                $Ready = $true
                break
            }
        }
        catch {
            Start-Sleep -Milliseconds 500
        }
    }

    if (-not $Ready) {
        if (Test-Path -LiteralPath $ErrorLog) {
            Get-Content -LiteralPath $ErrorLog -Tail 12
        }
        throw "The player could not start. Review the message above."
    }

    if ($env:TOEFL_PLAYER_SKIP_OPEN -ne "1") {
        Start-Process $PlayerUrl
    }
    Write-Host ""
    Write-Host "TOEFL dictation player is ready." -ForegroundColor Green
    Write-Host "Keep this window open while studying."
    Write-Host ""

    if ($env:TOEFL_PLAYER_TEST_MODE -eq "1") {
        Start-Sleep -Seconds 1
    }
    else {
        Read-Host "Press Enter to stop the player"
    }
}
finally {
    if ($ServerProcess -and -not $ServerProcess.HasExited) {
        Stop-PlayerProcessTree -ProcessId $ServerProcess.Id
    }
}
