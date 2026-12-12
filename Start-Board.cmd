@echo off
setlocal
cd /d "%~dp0"
echo Open http://127.0.0.1:3000 once the server is ready.
powershell.exe -NoProfile -Command "$app = Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1; if ($app -and !$env:AAB_CODEX_BIN -and !(Get-Command codex.exe -ErrorAction SilentlyContinue) -and !(Select-String -LiteralPath '.env' -Pattern '^AAB_CODEX_BIN=.' -Quiet -ErrorAction SilentlyContinue)) { $exe = Join-Path $app.InstallLocation 'app\resources\codex.exe'; if (Test-Path -LiteralPath $exe) { $env:AAB_CODEX_BIN = $exe } }; npm.cmd run start; exit $LASTEXITCODE"
if errorlevel 1 pause
