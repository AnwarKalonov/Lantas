# Install the newest Lantas build on Windows.
#
#   irm https://raw.githubusercontent.com/AnwarKalonov/Lantas/main/install.ps1 | iex
#
# Downloads the x64 setup from the newest release that has one, runs it
# silently and opens Lantas. It only reads the public GitHub release.
# Only run it from a source you trust.

$ErrorActionPreference = "Stop"

$Repo = if ($env:LANTAS_REPO) { $env:LANTAS_REPO } else { "AnwarKalonov/Lantas" }
# The development tag holds the current builds; the stable release is the
# fallback. The full list is kept for older tags that still carry an installer.
$Apis = @(
  "https://api.github.com/repos/$Repo/releases/tags/dev-latest",
  "https://api.github.com/repos/$Repo/releases/latest",
  "https://api.github.com/repos/$Repo/releases?per_page=30"
)

function Say($text) { Write-Host ""; Write-Host $text -ForegroundColor White }
function Fail($text) { Write-Host ""; Write-Host $text -ForegroundColor Red; exit 1 }

if (-not [Environment]::Is64BitOperatingSystem) {
  Fail "Lantas needs 64-bit Windows. This PC is 32-bit."
}

Say "Finding the newest Lantas build"
$headers = @{ "Accept" = "application/vnd.github+json"; "User-Agent" = "lantas-install" }

$Conf = "https://raw.githubusercontent.com/$Repo/main/package.json"

# The version the source says it is. An old test build can sit on the same tag
# with a higher number, so the newest file name is not a safe guide.
$Version = $null
try {
  $conf = Invoke-RestMethod -Uri $Conf -Headers $headers
  if ($conf.version) { $Version = [string]$conf.version }
} catch { }

$asset = $null
if ($Version) {
  $file = "Lantas-$Version-x64-setup.exe"
  $url = "https://github.com/$Repo/releases/download/dev-latest/$file"
  try {
    $head = Invoke-WebRequest -Uri $url -Method Head -UseBasicParsing
    if ($head.StatusCode -eq 200) {
      $size = 0
      $length = $head.Headers["Content-Length"]
      if ($length) { $size = [long]($length | Select-Object -Last 1) }
      $asset = [pscustomobject]@{
        name = $file
        size = $size
        browser_download_url = $url
      }
    }
  } catch { }
}

foreach ($api in $Apis) {
  if ($asset) { break }
  try {
    $answer = Invoke-RestMethod -Uri $api -Headers $headers
  } catch {
    continue
  }
  foreach ($release in @($answer)) {
    $found = $release.assets |
      Where-Object { $_.name -like "Lantas-*-x64-setup.exe" } |
      Sort-Object { [version]([regex]::Match($_.name, 'Lantas-(\d+\.\d+\.\d+)').Groups[1].Value) } |
      Select-Object -Last 1
    if ($found) { $asset = $found; break }
  }
  if ($asset) { break }
}

if (-not $asset) {
  Fail "The releases have no Windows installer yet. The macOS build is on the same page: https://github.com/$Repo/releases"
}

$temp = Join-Path $env:TEMP ("Lantas-" + [guid]::NewGuid().ToString("N").Substring(0, 8) + ".exe")

if ($asset.size -gt 0) {
  Say "Downloading $($asset.name) ($([math]::Round($asset.size / 1MB, 1)) MB)"
} else {
  Say "Downloading $($asset.name)"
}
try {
  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $temp -UseBasicParsing
} catch {
  Fail "Download failed: $($_.Exception.Message)"
}

Say "Installing"
# NSIS: /S is silent, /D sets the folder and must be last and unquoted.
$process = Start-Process -FilePath $temp -ArgumentList "/S" -Wait -PassThru
if ($process.ExitCode -ne 0) {
  Fail "The installer returned $($process.ExitCode). Your antivirus may have blocked it; run the file from the downloads page by hand."
}
Remove-Item $temp -Force -ErrorAction SilentlyContinue

Say "Opening Lantas"
$candidates = @(
  (Join-Path $env:LOCALAPPDATA "Programs\Lantas\Lantas.exe"),
  (Join-Path $env:ProgramFiles "Lantas\Lantas.exe"),
  (Join-Path ${env:ProgramFiles(x86)} "Lantas\Lantas.exe")
)
$app = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if ($app) {
  Start-Process -FilePath $app
  Write-Host "Installed at $app"
} else {
  Write-Host "Installed. Open Lantas from the Start menu."
}
