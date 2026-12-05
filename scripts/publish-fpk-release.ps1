# 默认：触发 GitHub Actions 打「开发者签名」FPK 并上架。
# Windows 本机 fnpack 无法可靠签名，禁止再用本地未签名包覆盖 Release。
# 可选 -Local -AllowUnsigned：仅调试侧载，不上架签名版。

param(
  [switch]$Force,
  [switch]$Watch,
  [switch]$Local,
  [switch]$AllowUnsigned,
  [switch]$SkipBuild,
  [switch]$SkipFrontendBuild
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$FpkDir = Join-Path $Root "fpk"
$ManifestPath = Join-Path $FpkDir "manifest"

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

# 默认公开仓；仅当显式 LEMON_RELEASE_PRIVATE=1 时发私人仓
$repo = if ($env:LEMON_RELEASE_PRIVATE -eq '1') { 'jia070310/lemon-muisc' } else { 'jia070310/lemon-music' }
Write-Host ">>> release target: $repo (signed via Actions unless -Local)" -ForegroundColor Cyan

# ---------- 默认路径：Actions 签名发版 ----------
if (-not $Local) {
  $branch = (git -C $Root rev-parse --abbrev-ref HEAD).Trim()
  if (-not $branch) { throw "cannot resolve current branch" }

  $forceVal = if ($Force) { 'true' } else { 'false' }
  Write-Host ">>> dispatch workflow Publish FPK Release (ref=$branch, force=$forceVal)" -ForegroundColor Cyan
  gh workflow run "publish-fpk-release.yml" --repo $repo --ref $branch -f "force=$forceVal"
  if ($LASTEXITCODE -ne 0) { throw "gh workflow run failed" }

  Start-Sleep -Seconds 3
  $runJson = gh run list --repo $repo --workflow "publish-fpk-release.yml" --limit 1 --json databaseId,url,status,displayTitle | ConvertFrom-Json
  $run = @($runJson)[0]
  if ($run) {
    Write-Host ">>> run: $($run.url)" -ForegroundColor Green
    if ($Watch) {
      gh run watch $run.databaseId --repo $repo --exit-status
      if ($LASTEXITCODE -ne 0) { throw "workflow failed" }
      Write-Host "Done: https://github.com/$repo/releases/tag/$tag" -ForegroundColor Green
    } else {
      Write-Host ">>> 签名打包已在 Actions 排队；加 -Watch 可阻塞等待结果" -ForegroundColor Yellow
      Write-Host "Done (dispatched): https://github.com/$repo/actions" -ForegroundColor Green
    }
  } else {
    Write-Host ">>> workflow dispatched (run id not yet listed)" -ForegroundColor Yellow
  }
  Write-Host "FnDepot / Release: https://github.com/$repo/releases/tag/$tag" -ForegroundColor Green
  return
}

# ---------- 例外：本机未签名（须显式允许） ----------
if (-not $AllowUnsigned) {
  throw @"
本机发版已改为默认走 Actions 签名包。
- 签名上架：npm run fpk:publish
- 覆盖已有 Release：npm run fpk:publish -- -Force
- 仅本机试打未签名包：npm run fpk:publish -- -Local -AllowUnsigned
"@
}

Write-Host ">>> LOCAL UNSIGNED pack (not for store/in-app update)" -ForegroundColor Yellow
$x86 = Join-Path $FpkDir "lemon-music-$version-x86.fpk"
$arm = Join-Path $FpkDir "lemon-music-$version-arm.fpk"

if (-not $SkipBuild) {
  Write-Host ">>> local fpk:build then pack" -ForegroundColor Cyan
  $build = Join-Path $PSScriptRoot "build-fpk.ps1"
  $buildArgs = @('-AllowUnsigned')
  if ($SkipFrontendBuild) { $buildArgs += '-SkipFrontendBuild' }
  & $build @buildArgs
  if ($LASTEXITCODE -ne 0) { throw "fpk:build failed" }
}

foreach ($p in @($x86, $arm)) {
  if (-not (Test-Path $p)) { throw "missing pack: $p" }
}

$notes = Join-Path $FpkDir "release-notes-$tag.md"
if (-not (Test-Path $notes)) { $notes = Join-Path $Root "docs\github-release.md" }
if (-not (Test-Path $notes)) { $notes = Join-Path $Root "docs\RELEASE-NOTES.md" }

Set-Location $Root
$prevEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
git rev-parse --verify "refs/tags/$tag" 2>$null | Out-Null
$tagExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $prevEap
if ($tagExists) {
  Write-Host ">>> git tag $tag already exists"
} else {
  git tag $tag
  git push origin $tag
  if ($LASTEXITCODE -ne 0) { throw "git push tag failed" }
}

$prevEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
gh release view $tag --repo $repo 2>$null | Out-Null
$releaseExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = $prevEap
if ($releaseExists) {
  Write-Host ">>> updating GitHub Release $tag (UNSIGNED local)"
  gh release edit $tag --title "柠檬音乐 $tag" --notes-file $notes --repo $repo
} else {
  Write-Host ">>> creating GitHub Release $tag (UNSIGNED local)"
  gh release create $tag --title "柠檬音乐 $tag" --notes-file $notes --repo $repo
}

gh release upload $tag $x86 $arm --clobber --repo $repo

Write-Host ">>> update fnpack.json (FnDepot V2)" -ForegroundColor Cyan
node (Join-Path $PSScriptRoot "update-fnpack-json.mjs") --version $version --x86 $x86 --arm $arm
if ($LASTEXITCODE -ne 0) { throw "update-fnpack-json failed" }
git add fnpack.json
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
  $env:GIT_AUTHOR_NAME = if ($env:GIT_AUTHOR_NAME) { $env:GIT_AUTHOR_NAME } else { 'jia070310' }
  $env:GIT_AUTHOR_EMAIL = if ($env:GIT_AUTHOR_EMAIL) { $env:GIT_AUTHOR_EMAIL } else { 'jia070310@users.noreply.github.com' }
  $env:GIT_COMMITTER_NAME = $env:GIT_AUTHOR_NAME
  $env:GIT_COMMITTER_EMAIL = $env:GIT_AUTHOR_EMAIL
  git commit -m "chore: update fnpack.json for v$version"
  if ($LASTEXITCODE -ne 0) { throw "git commit fnpack.json failed" }
  git push origin HEAD
  if ($LASTEXITCODE -ne 0) { throw "git push fnpack.json failed" }
} else {
  Write-Host ">>> fnpack.json unchanged"
}

Write-Host "Done (UNSIGNED): https://github.com/$repo/releases/tag/$tag" -ForegroundColor Yellow
