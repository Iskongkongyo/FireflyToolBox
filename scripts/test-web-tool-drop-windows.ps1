param([switch]$BuildOnly)
$ErrorActionPreference = 'Continue'
$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Set-Location -LiteralPath $repositoryRoot
$reviewDirectory = Join-Path $repositoryRoot 'target-check/web-tool-drop/windows'
New-Item -ItemType Directory -Path $reviewDirectory -Force | Out-Null
$config = Get-Content src-tauri/tauri.windows.conf.json -Raw -Encoding UTF8 | ConvertFrom-Json
$config.identifier = 'FireflyToolBox.FileDropTest'
$config.app.windows[0] | Add-Member -NotePropertyName additionalBrowserArgs -NotePropertyValue '--remote-debugging-port=19351' -Force
$config.app.windows[0] | Add-Member -NotePropertyName dataDirectory -NotePropertyValue (Join-Path $reviewDirectory 'webview-profile') -Force
$configPath = Join-Path $reviewDirectory 'windows-test.conf.json'
$config | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $configPath -Encoding UTF8
node node_modules/@tauri-apps/cli/tauri.js build --debug --no-bundle --ci --config $configPath
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
if (-not $BuildOnly) {
    node scripts/test-web-tool-drop-windows.mjs
    exit $LASTEXITCODE
}
