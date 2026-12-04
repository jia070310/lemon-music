# Publish signed FPK via GitHub Actions (Linux fnpack 1.3.3 + developer cert).
# Windows local fnpack cannot reliably sign-pack — this script only dispatches CI.
# Requires: gh auth login; repo Secrets FNPACK_DEVELOPER_KEY / FNPACK_DEVELOPER_CRT.

param(
  [switch]$Force,
  [switch]$SkipWait,
  [string]$Repo = "jia070310/lemon-music",
  [string]$Ref = ""
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$ManifestPath = Join-Path $Root "fpk\manifest"

$env:Path = "C:\Tools\gh\bin;C:\Program Files\GitHub CLI;C:\Program Files\Git\cmd;C:\Tools\nodejs;" + $env:Path

if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
  throw "gh not found. Install GitHub CLI and run: gh auth login"
}
gh auth status 2>&1 | Out-Host
if ($LASTEXITCODE -ne 0) { throw "gh is not logged in. Run: gh auth login" }

$version = "0.0.0"
$m = Select-String -Path $ManifestPath -Pattern '^\s*version\s*=\s*(.+)\s*$' | Select-Object -First 1
if ($m) { $version = $m.Matches[0].Groups[1].Value.Trim() }
$tag = "v$version"

if (-not $Ref) {
  $Ref = (git -C $Root rev-parse --abbrev-ref HEAD).Trim()
  if (-not $Ref -or $Ref -eq "HEAD") { $Ref = "main" }
}

$forceFlag = if ($Force) { "true" } else { "false" }
Write-Host ">>> dispatch Publish FPK Release on $Repo@$Ref (version $version, force=$forceFlag)" -ForegroundColor Cyan
Write-Host "    Signing runs on GitHub Actions (Linux). Local Windows pack is not used." -ForegroundColor Yellow

gh workflow run "Publish FPK Release" --repo $Repo --ref $Ref -f "force=$forceFlag"
if ($LASTEXITCODE -ne 0) { throw "workflow dispatch failed" }

if ($SkipWait) {
  Write-Host "Dispatched. Watch: https://github.com/$Repo/actions"
  exit 0
}

Write-Host ">>> waiting for workflow run..." -ForegroundColor Cyan
Start-Sleep -Seconds 3
$runJson = gh run list --repo $Repo --workflow "Publish FPK Release" --limit 1 --json databaseId,status,url,createdAt,headBranch
if ($LASTEXITCODE -ne 0) { throw "gh run list failed" }
$run = ($runJson | ConvertFrom-Json)[0]
if (-not $run) { throw "no workflow run found" }
$runId = $run.databaseId
Write-Host "    run $runId $($run.url)"

gh run watch $runId --repo $Repo --exit-status
if ($LASTEXITCODE -ne 0) {
  gh run view $runId --repo $Repo --log-failed 2>&1 | Select-Object -Last 80 | Out-Host
  throw "Publish FPK Release failed (run $runId)"
}

Write-Host ">>> verify signed assets on $tag" -ForegroundColor Cyan
$tmp = Join-Path $env:TEMP "lemon-fpk-sign-check"
if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
New-Item -ItemType Directory -Path $tmp | Out-Null
gh release download $tag --repo $Repo -p "lemon-music-$version-x86.fpk" -D $tmp --clobber
if ($LASTEXITCODE -ne 0) { throw "download release asset failed" }
$fpk = Join-Path $tmp "lemon-music-$version-x86.fpk"
$listing = & tar -tzf $fpk 2>&1 | Out-String
if ($listing -notmatch "META-INF/signature.json") {
  throw "uploaded FPK is missing META-INF/signature.json (unsigned)"
}
Write-Host "Signed OK: META-INF/signature.json present" -ForegroundColor Green
Write-Host "Done: https://github.com/$Repo/releases/tag/$tag" -ForegroundColor Green
Write-Host "FnDepot source: https://github.com/$Repo" -ForegroundColor Green
