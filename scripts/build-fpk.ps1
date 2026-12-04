# Feiniu FPK build - native app (store Node.js v22)
# Default: small package (dist + server + package.json), ~1MB.
# Optional -BundleNodeModules for offline/large packs.

param(
  [switch]$BundleNodeModules,
  [switch]$SkipFrontendBuild,
  [switch]$SkipClean
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$FpkDir = Join-Path $Root "fpk"
$AppBundle = Join-Path $FpkDir "app\bundle"
$ManifestPath = Join-Path $FpkDir "manifest"

$fnpackPath = $null
if (Get-Command fnpack -ErrorAction SilentlyContinue) {
  $fnpackPath = (Get-Command fnpack).Source
} elseif (Test-Path (Join-Path $Root "tools\fnpack.exe")) {
  $fnpackPath = Join-Path $Root "tools\fnpack.exe"
}
if (-not $fnpackPath) {
  Write-Host "fnpack not found. Put fnpack.exe in tools\ or PATH." -ForegroundColor Red
  exit 1
}

function Clear-AppRuntimeDirs {
  foreach ($name in @("server", "dist", "shared", "node_modules", "bundle", "scripts", "docs")) {
    $p = Join-Path $FpkDir "app\$name"
    if (Test-Path $p) { Remove-Item -Recurse -Force $p }
  }
  foreach ($f in @("package.json", "package-lock.json")) {
    $p = Join-Path $FpkDir "app\$f"
    if (Test-Path $p) { Remove-Item -Force $p }
  }
}

function Install-LinuxNodeModules {
  param(
    [Parameter(Mandatory = $true)][string]$TargetDir,
    [Parameter(Mandatory = $true)][ValidateSet("x64", "arm64")][string]$Arch
  )
  $nm = Join-Path $TargetDir "node_modules"
  if (Test-Path $nm) { Remove-Item -Recurse -Force $nm }

  Write-Host ">>> npm ci --omit=dev --ignore-scripts (linux/$Arch)" -ForegroundColor Cyan
  Push-Location $TargetDir
  try {
    $env:npm_config_platform = "linux"
    $env:npm_config_arch = $Arch
    $env:npm_config_registry = "https://registry.npmmirror.com"
    $env:npm_config_disturl = "https://npmmirror.com/mirrors/node"
    $env:npm_config_build_from_source = "false"
    npm.cmd ci --omit=dev --ignore-scripts
    if ($LASTEXITCODE -ne 0) {
      npm.cmd install --omit=dev --ignore-scripts
      if ($LASTEXITCODE -ne 0) { throw "npm install --ignore-scripts failed for linux/$Arch" }
    }
  }
  finally {
    Remove-Item Env:npm_config_platform -ErrorAction SilentlyContinue
    Remove-Item Env:npm_config_arch -ErrorAction SilentlyContinue
    Remove-Item Env:npm_config_registry -ErrorAction SilentlyContinue
    Remove-Item Env:npm_config_disturl -ErrorAction SilentlyContinue
    Remove-Item Env:npm_config_build_from_source -ErrorAction SilentlyContinue
    Pop-Location
  }
}

# 1) Build frontend
if ($SkipFrontendBuild) {
  if (-not (Test-Path (Join-Path $Root "dist\public"))) {
    throw "dist/public missing, cannot skip frontend build"
  }
  Write-Host ">>> skip frontend build (reuse dist/public)" -ForegroundColor Cyan
} else {
  Write-Host ">>> npm run build" -ForegroundColor Cyan
  Set-Location $Root
  if (-not (Test-Path (Join-Path $Root "node_modules"))) {
    npm.cmd ci
  }
  npm.cmd run build
  if (-not (Test-Path (Join-Path $Root "dist"))) {
    throw "dist/ missing after build"
  }
}

# 2) Stage sources (no node_modules by default)
$smallPackage = -not $BundleNodeModules
Write-Host ">>> stage app sources (small package=$smallPackage)" -ForegroundColor Cyan
Clear-AppRuntimeDirs
New-Item -ItemType Directory -Path $AppBundle | Out-Null
Copy-Item -Recurse (Join-Path $Root "dist") (Join-Path $AppBundle "dist")
Copy-Item -Recurse (Join-Path $Root "server") (Join-Path $AppBundle "server")
# shared track-identity helpers used by both client and server
if (Test-Path (Join-Path $Root "shared")) {
  Copy-Item -Recurse (Join-Path $Root "shared") (Join-Path $AppBundle "shared")
}
Copy-Item (Join-Path $Root "package.json") (Join-Path $AppBundle "package.json")
if (Test-Path (Join-Path $Root "package-lock.json")) {
  Copy-Item (Join-Path $Root "package-lock.json") (Join-Path $AppBundle "package-lock.json")
}
if (Test-Path (Join-Path $Root "deps.rev")) {
  Copy-Item (Join-Path $Root "deps.rev") (Join-Path $AppBundle "deps.rev")
}

# Flatten into fpk/app for fnpack, then drop staging bundle (avoid packing twice)
Copy-Item -Recurse (Join-Path $AppBundle "server") (Join-Path $FpkDir "app\server")
Copy-Item -Recurse (Join-Path $AppBundle "dist") (Join-Path $FpkDir "app\dist")
if (Test-Path (Join-Path $AppBundle "shared")) {
  Copy-Item -Recurse (Join-Path $AppBundle "shared") (Join-Path $FpkDir "app\shared")
}
Copy-Item -Force (Join-Path $AppBundle "package.json") (Join-Path $FpkDir "app\package.json")
if (Test-Path (Join-Path $AppBundle "package-lock.json")) {
  Copy-Item -Force (Join-Path $AppBundle "package-lock.json") (Join-Path $FpkDir "app\package-lock.json")
}
if (Test-Path (Join-Path $AppBundle "deps.rev")) {
  Copy-Item -Force (Join-Path $AppBundle "deps.rev") (Join-Path $FpkDir "app\deps.rev")
}
$resetScript = Join-Path $Root "scripts\reset-password.js"
if (Test-Path $resetScript) {
  $scriptsDir = Join-Path $FpkDir "app\scripts"
  New-Item -ItemType Directory -Force -Path $scriptsDir | Out-Null
  Copy-Item -Force $resetScript (Join-Path $scriptsDir "reset-password.js")
}
$openapiJson = Join-Path $Root "docs\openapi.json"
if (-not (Test-Path $openapiJson)) { throw "docs/openapi.json missing, run npm run openapi:build" }
$docsDir = Join-Path $FpkDir "app\docs"
New-Item -ItemType Directory -Force -Path $docsDir | Out-Null
Copy-Item -Force $openapiJson (Join-Path $docsDir "openapi.json")
$openapiYaml = Join-Path $Root "docs\openapi.yaml"
if (Test-Path $openapiYaml) {
  Copy-Item -Force $openapiYaml (Join-Path $docsDir "openapi.yaml")
}
# About page QQ: runtime fetch from GitHub README; ship README + fallback QR only
$readmePath = Join-Path $Root "README.md"
if (Test-Path $readmePath) {
  Copy-Item -Force $readmePath (Join-Path $FpkDir "app\README.md")
}
$qqQr = Join-Path $Root "public\qq-group-qr.png"
if (Test-Path $qqQr) {
  $pubDir = Join-Path $FpkDir "app\public"
  New-Item -ItemType Directory -Force -Path $pubDir | Out-Null
  Copy-Item -Force $qqQr (Join-Path $pubDir "qq-group-qr.png")
}
foreach ($tipName in @("tip-qr-light.png", "tip-qr-dark.png")) {
  $tipQr = Join-Path $Root "public\$tipName"
  if (Test-Path $tipQr) {
    $pubDir = Join-Path $FpkDir "app\public"
    New-Item -ItemType Directory -Force -Path $pubDir | Out-Null
    Copy-Item -Force $tipQr (Join-Path $pubDir $tipName)
  }
}
Remove-Item -Recurse -Force $AppBundle -ErrorAction SilentlyContinue

# Local pack: inject DAU config from root .env (same as CI dau.release.env)
Write-Host ">>> inject dau.release.env" -ForegroundColor Cyan
$dauUrl = $env:LEMON_DAU_URL
$dauToken = $env:LEMON_DAU_TOKEN
$rootEnv = Join-Path $Root ".env"
if (Test-Path $rootEnv) {
  Get-Content -Path $rootEnv -Encoding UTF8 | ForEach-Object {
    $line = $_.Trim()
    if (-not $line -or $line.StartsWith("#")) { return }
    $eq = $line.IndexOf("=")
    if ($eq -le 0) { return }
    $key = $line.Substring(0, $eq).Trim()
    $val = $line.Substring($eq + 1).Trim()
    if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
      $val = $val.Substring(1, $val.Length - 2)
    }
    if ($key -eq "LEMON_DAU_URL" -and -not $dauUrl) { $dauUrl = $val }
    if ($key -eq "LEMON_DAU_TOKEN" -and -not $dauToken) { $dauToken = $val }
  }
}
$dauOut = Join-Path $FpkDir "app\dau.release.env"
if ($dauUrl -and $dauToken) {
  [IO.File]::WriteAllText($dauOut, "LEMON_DAU_URL=$dauUrl`nLEMON_DAU_TOKEN=$dauToken`n")
  Write-Host "    wrote $dauOut" -ForegroundColor Green
} else {
  Write-Host "    WARN: LEMON_DAU_URL/TOKEN missing - FPK will not report DAU" -ForegroundColor Yellow
  if (Test-Path $dauOut) { Remove-Item -Force $dauOut }
}

Write-Host ">>> normalize cmd scripts to LF" -ForegroundColor Cyan
Get-ChildItem -Path (Join-Path $FpkDir "cmd") -File | ForEach-Object {
  $text = [IO.File]::ReadAllText($_.FullName).Replace("`r`n", "`n")
  [IO.File]::WriteAllText($_.FullName, $text)
}

$version = "1.0.0"
if (Test-Path $ManifestPath) {
  $m = Select-String -Path $ManifestPath -Pattern '^\s*version\s*=\s*(.+)\s*$' | Select-Object -First 1
  if ($m) { $version = $m.Matches[0].Groups[1].Value.Trim() }
}

$originalManifest = [IO.File]::ReadAllText($ManifestPath)
try {
  foreach ($platform in @("x86", "arm")) {
    if ($BundleNodeModules) {
      $npmArch = if ($platform -eq "arm") { "arm64" } else { "x64" }
      $stageDir = Join-Path $FpkDir "app\.stage-$platform"
      if (Test-Path $stageDir) { Remove-Item -Recurse -Force $stageDir }
      New-Item -ItemType Directory -Path $stageDir | Out-Null
      # Stage from flattened fpk/app (bundle dir already removed)
      foreach ($name in @("server", "dist", "shared", "scripts", "docs", "public")) {
        $src = Join-Path $FpkDir "app\$name"
        if (Test-Path $src) { Copy-Item -Recurse $src (Join-Path $stageDir $name) }
      }
      foreach ($f in @("package.json", "package-lock.json", "deps.rev", "README.md", "dau.release.env")) {
        $src = Join-Path $FpkDir "app\$f"
        if (Test-Path $src) { Copy-Item -Force $src (Join-Path $stageDir $f) }
      }
      Install-LinuxNodeModules -TargetDir $stageDir -Arch $npmArch

      $nmDest = Join-Path $FpkDir "app\node_modules"
      if (Test-Path $nmDest) { Remove-Item -Recurse -Force $nmDest }
      Copy-Item -Recurse (Join-Path $stageDir "node_modules") $nmDest
      Remove-Item -Recurse -Force $stageDir -ErrorAction SilentlyContinue
    } else {
      $nmDest = Join-Path $FpkDir "app\node_modules"
      if (Test-Path $nmDest) { Remove-Item -Recurse -Force $nmDest }
    }

    $patchedManifest = [regex]::Replace(
      $originalManifest,
      '(?m)^(\s*platform\s*=\s*).+$',
      "`$1$platform"
    )
    [IO.File]::WriteAllText($ManifestPath, $patchedManifest)

    Set-Location $FpkDir
    Write-Host ">>> fnpack build ($platform)" -ForegroundColor Cyan
    # 正式签名发布请用 GitHub Actions（scripts/publish-fpk-release.ps1 → Publish FPK Release）。
    # Windows fnpack 1.3.3 打包有已知 bug；本机 tools/fnpack.exe 多为 1.2.3，无法签名。
    # Linux CI：import Secrets 里的开发者证书后 fnpack build 会自动签名。
    & $fnpackPath build

    $fpk = Join-Path $FpkDir "lemon-music.fpk"
    if (-not (Test-Path $fpk)) { throw "lemon-music.fpk was not created for platform $platform" }

    $versioned = Join-Path $FpkDir "lemon-music-$version-$platform.fpk"
    Move-Item -Force $fpk $versioned
    $sizeMb = [math]::Round((Get-Item $versioned).Length / 1MB, 2)
    Write-Host "Done: $versioned ($sizeMb MB)" -ForegroundColor Green
  }
}
finally {
  [IO.File]::WriteAllText($ManifestPath, $originalManifest)
  $rawFpk = Join-Path $FpkDir "lemon-music.fpk"
  if (Test-Path $rawFpk) { Remove-Item -Force $rawFpk }
}
