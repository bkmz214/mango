# Downloads MuQ-MuLan weights (~2.5-4 GB) into .hf of this project.
# RUN WITH VPN ON: large HuggingFace files fail on TLS handshake from this network.
#
#   .\scripts\get-model-weights.ps1
#
# If still slow, use the mirror:
#   $env:HF_ENDPOINT='https://hf-mirror.com'; .\scripts\get-model-weights.ps1

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$env:HF_HOME = "$root\.hf"
$py = "$root\embedder\.venv\Scripts\python.exe"

if (-not (Test-Path $py)) { throw "venv not found: $py" }

$repos = @(
  'OpenMuQ/MuQ-MuLan-large',
  'OpenMuQ/MuQ-large-msd-iter',
  'FacebookAI/xlm-roberta-base'
)

foreach ($repo in $repos) {
  Write-Host ""
  Write-Host "=== $repo" -ForegroundColor Cyan
  & $py -c "from huggingface_hub import snapshot_download; snapshot_download('$repo')"
  if ($LASTEXITCODE -ne 0) {
    Write-Host "FAILED: $repo" -ForegroundColor Red
    exit 1
  }
  Write-Host "ok: $repo" -ForegroundColor Green
}

$sizeMb = & $py -c "import os,pathlib; p=pathlib.Path(os.environ['HF_HOME']); print(sum(f.stat().st_size for f in p.rglob('*') if f.is_file())//1048576)"
Write-Host ""
Write-Host "Cache size: $sizeMb MB"
Write-Host "Done. Tell the assistant: weights are in place."
