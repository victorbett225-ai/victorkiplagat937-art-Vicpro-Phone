$ErrorActionPreference = "Stop"

$releaseDirectory = Join-Path $PSScriptRoot "..\..\release"
$installer = Get-ChildItem -Path $releaseDirectory -Filter "VicPro-Phone-Setup-*.exe" |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 1

if (-not $installer) {
  throw "No VicPro Phone setup executable was produced."
}

Write-Host "Installing $($installer.Name) silently for the current Windows user..."
$install = Start-Process -FilePath $installer.FullName -ArgumentList "/S" -PassThru -Wait
if ($install.ExitCode -ne 0) {
  throw "The installer returned exit code $($install.ExitCode)."
}

$installDirectory = Join-Path $env:LOCALAPPDATA "Programs\VicPro Phone"
$appExecutable = Join-Path $installDirectory "VicPro Phone.exe"
$desktopDirectory = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
$desktopShortcut = Join-Path $desktopDirectory "VicPro Phone.lnk"
$startMenuDirectory = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\VicPro Phone"
$startMenuShortcut = Join-Path $startMenuDirectory "VicPro Phone.lnk"

$deadline = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $deadline -and -not (Test-Path $appExecutable)) {
  Start-Sleep -Seconds 1
}

if (-not (Test-Path $appExecutable)) {
  throw "Installed app executable is missing: $appExecutable"
}
if (-not (Test-Path $desktopShortcut)) {
  throw "The installer did not create the Desktop shortcut: $desktopShortcut"
}
if (-not (Test-Path $startMenuShortcut)) {
  throw "The installer did not create the Start Menu shortcut: $startMenuShortcut"
}

$wsh = New-Object -ComObject WScript.Shell
foreach ($shortcutPath in @($desktopShortcut, $startMenuShortcut)) {
  $shortcut = $wsh.CreateShortcut($shortcutPath)
  if (-not (Test-Path $shortcut.TargetPath)) {
    throw "Shortcut target does not exist: $($shortcut.TargetPath)"
  }
  if ([IO.Path]::GetFullPath($shortcut.TargetPath) -ne [IO.Path]::GetFullPath($appExecutable)) {
    throw "Shortcut points to the wrong executable: $($shortcut.TargetPath)"
  }
}

Write-Host "Both shortcuts point to the installed VicPro Phone executable."
$app = Get-Process -Name "VicPro Phone" -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } |
  Select-Object -First 1
if (-not $app) {
  Write-Host "Starting VicPro Phone for the launch smoke test..."
  $app = Start-Process -FilePath $appExecutable -WorkingDirectory $installDirectory -PassThru
}

$windowDeadline = (Get-Date).AddSeconds(25)
$windowReady = $false
while ((Get-Date) -lt $windowDeadline) {
  Start-Sleep -Seconds 1
  $app.Refresh()
  if (-not $app.HasExited -and $app.MainWindowHandle -ne 0 -and $app.MainWindowTitle -match "VicPro Phone") {
    $windowReady = $true
    break
  }
  if ($app.HasExited) {
    throw "VicPro Phone exited during startup with code $($app.ExitCode)."
  }
}

if (-not $windowReady) {
  $app.Refresh()
  throw "VicPro Phone process did not present its main window. Window title: '$($app.MainWindowTitle)'."
}

Write-Host "PASS: the installed app opened its VicPro Phone window."
Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue
Get-Process -Name "VicPro Phone" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
