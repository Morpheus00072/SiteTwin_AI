$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$venvPy = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
if (Test-Path $venvPy) {
    $py = $venvPy
} else {
    $py = "python"
}

Write-Host "[SiteTwin AI] Starting unified Command Center at http://localhost:8000 ..." -ForegroundColor Green
& $py -m uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
