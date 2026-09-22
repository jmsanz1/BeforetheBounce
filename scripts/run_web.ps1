param(
    [string]$Python = "python",
    [int]$Port = 8000
)

$ErrorActionPreference = "Stop"
$project = Split-Path -Parent $PSScriptRoot
$frontend = Join-Path $project "frontend"

Push-Location $frontend
try {
    if (-not (Test-Path "node_modules")) {
        npm install
    }
    npm run build
}
finally {
    Pop-Location
}

Push-Location $project
try {
    & $Python -m uvicorn backend.main:app --host 127.0.0.1 --port $Port
}
finally {
    Pop-Location
}
