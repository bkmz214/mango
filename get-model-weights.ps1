# Скачивание весов MuQ-MuLan (~2.5-4 ГБ).
# ЗАПУСКАТЬ С ВКЛЮЧЁННЫМ VPN: с этого интернета большие файлы с HuggingFace
# обрываются на TLS-хендшейке (см. docs/notes-2026-11-19.md, пункт 7).
#
#   .\get-model-weights.ps1
#
# Если и под VPN медленно, попробуй зеркало:
#   $env:HF_ENDPOINT='https://hf-mirror.com'; .\get-model-weights.ps1

$ErrorActionPreference = 'Stop'

$root = $PSScriptRoot
$env:HF_HOME = "$root\.hf"
$py = "$root\embedder\.venv\Scripts\python.exe"

if (-not (Test-Path $py)) { throw "нет venv: $py" }

$repos = @(
  'OpenMuQ/MuQ-MuLan-large',
  'OpenMuQ/MuQ-large-msd-iter',
  'FacebookAI/xlm-roberta-base'
)

foreach ($repo in $repos) {
  Write-Host "`n=== $repo" -ForegroundColor Cyan
  & $py -c "from huggingface_hub import snapshot_download; snapshot_download('$repo')"
  if ($LASTEXITCODE -ne 0) {
    Write-Host "НЕ СКАЧАЛОСЬ: $repo" -ForegroundColor Red
    exit 1
  }
  Write-Host "ok: $repo" -ForegroundColor Green
}

$sizeMb = & $py -c "import os,pathlib; p=pathlib.Path(os.environ['HF_HOME']); print(sum(f.stat().st_size for f in p.rglob('*') if f.is_file())//1048576)"
Write-Host "`nВсего в кэше: $sizeMb МБ" -ForegroundColor Cyan
Write-Host "Готово. Скажи ассистенту 'веса на месте'."
