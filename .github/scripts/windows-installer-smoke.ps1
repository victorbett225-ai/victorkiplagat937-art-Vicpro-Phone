$ErrorActionPreference = "Stop"

$releaseDirectory = Join-Path $PSScriptRoot "..\..\release"
$installer = Get-ChildItem -Path $releaseDirectory -Filter "VicPro-Phone-Setup-*.exe" |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 1

if (-not $installer) {
  throw "No VicPro Phone setup executable was produced."
}

function Get-VicProInstallEntry {
  $uninstallPaths = @(
    "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"
  )
  foreach ($registryPath in $uninstallPaths) {
    $entry = Get-ItemProperty -Path $registryPath -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName -like "VicPro Phone*" } |
      Select-Object -First 1
    if ($entry) { return $entry }
  }
  return $null
}

function Get-VicProInstallDirectory {
  param([object]$Entry)
  if ($Entry -and $Entry.InstallLocation -and (Test-Path ([string]$Entry.InstallLocation))) {
    return [string]$Entry.InstallLocation
  }
  if ($Entry -and $Entry.DisplayIcon) {
    $iconPath = ([string]$Entry.DisplayIcon).Trim('"') -replace ',\d+$', ''
    if (Test-Path $iconPath) { return (Split-Path -Parent $iconPath) }
  }
  $fallback = Join-Path $env:LOCALAPPDATA "Programs\vicpro-phone"
  if (Test-Path $fallback) { return $fallback }
  return $null
}

function Assert-VicProShortcuts {
  param([string]$ExecutablePath)
  $desktopDirectory = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
  $desktopShortcut = Join-Path $desktopDirectory "VicPro Phone.lnk"
  $startMenuDirectory = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\VicPro Phone"
  $startMenuShortcut = Join-Path $startMenuDirectory "VicPro Phone.lnk"

  foreach ($shortcutPath in @($desktopShortcut, $startMenuShortcut)) {
    if (-not (Test-Path $shortcutPath)) {
      throw "Missing VicPro Phone shortcut: $shortcutPath"
    }
    $shortcut = $wsh.CreateShortcut($shortcutPath)
    if (-not (Test-Path $shortcut.TargetPath)) {
      throw "Shortcut target does not exist: $($shortcut.TargetPath)"
    }
    if ([IO.Path]::GetFullPath($shortcut.TargetPath) -ne [IO.Path]::GetFullPath($ExecutablePath)) {
      throw "Shortcut points to the wrong executable: $($shortcut.TargetPath)"
    }
  }
  Write-Host "PASS: Desktop and Start Menu shortcuts point to the installed VicPro Phone executable."
}

function Start-And-CheckVicProWindow {
  param([string]$ExecutablePath, [string]$WorkingDirectory)
  Write-Host "Starting VicPro Phone from the installed Desktop shortcut..."
  $desktopDirectory = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
  $desktopShortcut = Join-Path $desktopDirectory "VicPro Phone.lnk"
  $process = Start-Process -FilePath $desktopShortcut -WorkingDirectory $WorkingDirectory -PassThru

  $deadline = (Get-Date).AddSeconds(30)
  $windowReady = $false
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
    $process.Refresh()
    if (-not $process.HasExited -and $process.MainWindowHandle -ne 0 -and $process.MainWindowTitle -match "VicPro Phone") {
      $windowReady = $true
      break
    }
    if ($process.HasExited) {
      throw "VicPro Phone exited during startup with code $($process.ExitCode)."
    }
  }

  if (-not $windowReady) {
    $process.Refresh()
    throw "VicPro Phone did not present its main window. Window title: '$($process.MainWindowTitle)'."
  }
  Write-Host "PASS: VicPro Phone opened a visible main window from its Desktop shortcut."
}

$wsh = New-Object -ComObject WScript.Shell

Write-Host "PHASE 1: clean per-user installation."
$install = Start-Process -FilePath $installer.FullName -ArgumentList "/S" -PassThru -Wait
if ($install.ExitCode -ne 0) {
  throw "The initial installer returned exit code $($install.ExitCode)."
}

$entry = Get-VicProInstallEntry
$installDirectory = Get-VicProInstallDirectory -Entry $entry
if (-not $installDirectory) {
  throw "Windows did not register the VicPro Phone per-user install location."
}
$appExecutable = Join-Path $installDirectory "VicPro Phone.exe"
if (-not (Test-Path $appExecutable)) {
  throw "Installed VicPro Phone executable was not found: $appExecutable"
}
if ($entry.DisplayVersion -ne "0.1.2") {
  throw "Windows registered version '$($entry.DisplayVersion)' instead of 0.1.2."
}
Assert-VicProShortcuts -ExecutablePath $appExecutable
Start-And-CheckVicProWindow -ExecutablePath $appExecutable -WorkingDirectory $installDirectory

Write-Host "PHASE 2: leave VicPro Phone running and reinstall over it."
$runningBefore = Get-Process -Name "VicPro Phone" -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 }
if (-not $runningBefore) {
  throw "Precondition failed: VicPro Phone was not running before the upgrade test."
}

# This is the user's reported failure scenario: a second setup run while the existing app is open.
# The installer must close the running app itself and finish without the manual Retry/Cancel dialog.
$upgrade = Start-Process -FilePath $installer.FullName -ArgumentList "/S" -PassThru -Wait
if ($upgrade.ExitCode -ne 0) {
  throw "Reinstalling while VicPro Phone was open failed with exit code $($upgrade.ExitCode)."
}

$stopDeadline = (Get-Date).AddSeconds(15)
do {
  Start-Sleep -Milliseconds 500
  $remaining = Get-Process -Name "VicPro Phone" -ErrorAction SilentlyContinue
} while ($remaining -and (Get-Date) -lt $stopDeadline)

if ($remaining) {
  throw "The installer returned but VicPro Phone processes were still running. The update did not close the old app."
}

$entry = Get-VicProInstallEntry
$installDirectoryAfterUpdate = Get-VicProInstallDirectory -Entry $entry
$appExecutableAfterUpdate = if ($installDirectoryAfterUpdate) { Join-Path $installDirectoryAfterUpdate "VicPro Phone.exe" } else { $null }
if (-not $appExecutableAfterUpdate -or -not (Test-Path $appExecutableAfterUpdate)) {
  throw "VicPro Phone executable is missing after reinstall."
}
Assert-VicProShortcuts -ExecutablePath $appExecutableAfterUpdate

Write-Host "PHASE 3: launch again after reinstall."
Start-And-CheckVicProWindow -ExecutablePath $appExecutableAfterUpdate -WorkingDirectory $installDirectoryAfterUpdate

# End only the app launched by this test runner.
Get-Process -Name "VicPro Phone" -ErrorAction SilentlyContinue |
  Stop-Process -Force -ErrorAction SilentlyContinue

Write-Host "PASS: fresh install, Desktop shortcut, Start Menu shortcut, first launch, reinstall while app was open, process shutdown, shortcut recreation, and second launch."
