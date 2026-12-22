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

# electron-builder uses package.json.name for its default one-click folder.
# Prefer the authoritative InstallLocation stored in Windows Uninstall registry.
$uninstallPaths = @(
  "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
  "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
  "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"
)
$installedEntry = foreach ($registryPath in $uninstallPaths) {
  Get-ItemProperty -Path $registryPath -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -like "VicPro Phone*" }
}
$installedEntry = $installedEntry | Select-Object -First 1

$installDirectory = $null
if ($installedEntry -and $installedEntry.InstallLocation) {
  $installDirectory = [string]$installedEntry.InstallLocation
}
if (-not $installDirectory -and $installedEntry -and $installedEntry.DisplayIcon) {
  $iconPath = ([string]$installedEntry.DisplayIcon).Trim('"') -replace ',\d+$', ''
  if (Test-Path $iconPath) {
    $installDirectory = Split-Path -Parent $iconPath
  }
}
if (-not $installDirectory) {
  $installDirectory = Join-Path $env:LOCALAPPDATA "Programs\vicpro-phone"
}

$appExecutable = Join-Path $installDirectory "VicPro Phone.exe"
if (-not (Test-Path $appExecutable)) {
  $alternate = Get-ChildItem -Path $installDirectory -Filter "*.exe" -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -notlike "Uninstall*" } |
    Select-Object -First 1
  if ($alternate) {
    $appExecutable = $alternate.FullName
  }
}

if (-not (Test-Path $appExecutable)) {
  Write-Host "Windows uninstall registry entry:"
  if ($installedEntry) {
    $installedEntry | Format-List DisplayName,DisplayVersion,InstallLocation,DisplayIcon,UninstallString | Out-String | Write-Host
  } else {
    Write-Host "No VicPro Phone entry was found in HKCU/HKLM Uninstall registry keys."
  }
  Write-Host "Per-user Programs directory contents:"
  Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA "Programs") -ErrorAction SilentlyContinue |
    Select-Object FullName,Name | Format-Table -AutoSize | Out-String | Write-Host
  throw "Installed VicPro Phone executable was not found under: $installDirectory"
}

Write-Host "Windows registered VicPro Phone at: $installDirectory"
$desktopDirectory = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
$desktopShortcut = Join-Path $desktopDirectory "VicPro Phone.lnk"
$startMenuDirectory = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\VicPro Phone"
$startMenuShortcut = Join-Path $startMenuDirectory "VicPro Phone.lnk"

$deadline = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $deadline -and (-not (Test-Path $desktopShortcut) -or -not (Test-Path $startMenuShortcut))) {
  Start-Sleep -Seconds 1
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
    throw "Shortcut does not point to the registered VicPro Phone executable: $($shortcut.TargetPath)"
  }
}

Write-Host "PASS: Desktop and Start Menu shortcuts both point to $appExecutable."
$app = Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($appExecutable)) -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } |
  Select-Object -First 1
if (-not $app) {
  Write-Host "Starting VicPro Phone for the launch smoke test..."
  $app = Start-Process -FilePath $desktopShortcut -WorkingDirectory $installDirectory -PassThru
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

Write-Host "PASS: the installed app opened its VicPro Phone window from the Desktop shortcut."
Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($appExecutable)) -ErrorAction SilentlyContinue |
  Stop-Process -Force -ErrorAction SilentlyContinue
