# build-release.ps1 — собирает архив для учителя: dist/school-auto-<версия>.zip
#
# Что внутри архива (учитель ничего не устанавливает):
#   school-skills.js, gui-server.js, public/, запуск.bat, school-config.json,
#   node/node.exe (берётся из ЛОКАЛЬНОГО Node сборки, без скачивания;
#   проверка: версия >= 20 и x64), node_modules/ (только прод-зависимости),
#   ИНСТРУКЦИЯ.txt (из build/instruction.txt).
#
# Запуск: powershell -ExecutionPolicy Bypass -File build\build-release.ps1
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent (Split-Path -Parent $PSCommandPath)

# --- 1) локальный Node должен подходить (>=20, x64): тот же узел положим в архив
$nodeExe = (& node -p "process.execPath").Trim()
$nodeVer = (& node -p "process.versions.node").Trim()
$nodeArch = (& node -p "process.arch").Trim()
$major = [int]($nodeVer.Split('.')[0])
if ($major -lt 20 -or $nodeArch -ne 'x64') {
    throw "Нужен Node версии >=20 x64, а сборка идёт на $nodeVer $nodeArch ($nodeExe)."
}
Write-Host "node для архива: $nodeExe ($nodeVer $nodeArch)"

$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version

# --- 2) временная папка сборки
$stage = Join-Path $env:TEMP ("school-auto-stage-" + (Get-Date).ToString('yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Force -Path $stage | Out-Null
try {
    foreach ($f in @('school-skills.js', 'gui-server.js', 'package.json', 'package-lock.json',
                     'school-config.json', 'запуск.bat', 'первый-вход-в-школу.bat')) {
        Copy-Item (Join-Path $root $f) (Join-Path $stage $f)
    }
    Copy-Item (Join-Path $root 'public') (Join-Path $stage 'public') -Recurse

    # portable Node: только сам исполняемый файл
    New-Item -ItemType Directory -Force -Path (Join-Path $stage 'node') | Out-Null
    Copy-Item $nodeExe (Join-Path $stage 'node\node.exe')

    # --- 3) только прод-зависимости (npm ci по lock-файлу)
    Push-Location $stage
    try { & npm ci --omit=dev } finally { Pop-Location }
    if ($LASTEXITCODE -ne 0) { throw "npm ci --omit=dev завершился с кодом $LASTEXITCODE" }

    # --- 4) инструкция для учителя
    Copy-Item (Join-Path $root 'build\instruction.txt') (Join-Path $stage 'ИНСТРУКЦИЯ.txt')

    # --- 5) архив: наш zipit (Compress-Archive в Windows PowerShell не ставит
    #     ZIP UTF-8-флаг имён — кириллические файлы у сторонних распаковщиков
    #     превращаются в кракозябры)
    New-Item -ItemType Directory -Force -Path (Join-Path $root 'dist') | Out-Null
    $zip = Join-Path $root "dist\school-auto-$version.zip"
    if (Test-Path $zip) { Remove-Item $zip -Force }
    & $nodeExe (Join-Path $root 'build\zipit.js') $zip $stage
    if ($LASTEXITCODE -ne 0) { throw "zipit завершился с кодом $LASTEXITCODE" }

    $mb = [math]::Round((Get-Item $zip).Length / 1MB, 1)
    Write-Host "готово: $zip ($mb МБ)"
} finally {
    Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
}
