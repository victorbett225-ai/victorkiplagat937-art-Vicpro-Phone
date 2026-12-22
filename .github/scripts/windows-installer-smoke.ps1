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

function Wait-ForVicProWindow {
  param([string]$Purpose)
  $deadline = (Get-Date).AddSeconds(45)
  while ((Get-Date) -lt $deadline) {
    $visible = Get-Process -Name "VicPro Phone" -ErrorAction SilentlyContinue |
      Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -match "VicPro Phone" } |
      Select-Object -First 1
    if ($visible) {
      Write-Host "PASS: $Purpose opened a visible VicPro Phone window automatically (PID $($visible.Id))."
      return $visible
    }
    Start-Sleep -Milliseconds 500
  }
  $remaining = Get-Process -Name "VicPro Phone" -ErrorAction SilentlyContinue
  $details = if ($remaining) {
    ($remaining | ForEach-Object { "PID=$($_.Id), title='$($_.MainWindowTitle)', handle=$($_.MainWindowHandle)" }) -join "; "
  } else {
    "No VicPro Phone process remained running."
  }
  throw "$Purpose did not open a visible VicPro Phone window within 45 seconds. $details"
}

function Start-And-CheckVicProWindow {
  param([string]$WorkingDirectory)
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
      throw "VicPro Phone exited during shortcut startup with code $($process.ExitCode)."
    }
  }

  if (-not $windowReady) {
    $process.Refresh()
    throw "VicPro Phone did not present its main window from the Desktop shortcut. Window title: '$($process.MainWindowTitle)'."
  }
  Write-Host "PASS: VicPro Phone opened a visible main window from its Desktop shortcut."
}

$wsh = New-Object -ComObject WScript.Shell

Write-Host "PHASE 1: clean per-user installation and automatic first launch."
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
if ($entry.DisplayVersion -ne "0.1.3") {
  throw "Windows registered version '$($entry.DisplayVersion)' instead of 0.1.3."
}
Assert-VicProShortcuts -ExecutablePath $appExecutable
$firstLaunch = Wait-ForVicProWindow -Purpose "Fresh installer"

Write-Host "PHASE 2: leave VicPro Phone running and reinstall over it."
$oldProcessId = $firstLaunch.Id
$runningBefore = Get-Process -Id $oldProcessId -ErrorAction SilentlyContinue
if (-not $runningBefore) {
  throw "Precondition failed: the first-launch VicPro Phone process was not running before the upgrade test."
}

# Reproduce the user's update scenario: setup must close the old app and then open the updated app itself.
$upgrade = Start-Process -FilePath $installer.FullName -ArgumentList "/S" -PassThru -Wait
if ($upgrade.ExitCode -ne 0) {
  throw "Reinstalling while VicPro Phone was open failed with exit code $($upgrade.ExitCode)."
}

$oldProcessDeadline = (Get-Date).AddSeconds(15)
do {
  Start-Sleep -Milliseconds 500
  $oldProcess = Get-Process -Id $oldProcessId -ErrorAction SilentlyContinue
} while ($oldProcess -and (Get-Date) -lt $oldProcessDeadline)
if ($oldProcess) {
  throw "The installer returned but the original VicPro Phone process (PID $oldProcessId) was still running."
}
Write-Host "PASS: the installer closed the original VicPro Phone process during the update."

$entry = Get-VicProInstallEntry
$installDirectoryAfterUpdate = Get-VicProInstallDirectory -Entry $entry
$appExecutableAfterUpdate = if ($installDirectoryAfterUpdate) { Join-Path $installDirectoryAfterUpdate "VicPro Phone.exe" } else { $null }
if (-not $appExecutableAfterUpdate -or -not (Test-Path $appExecutableAfterUpdate)) {
  throw "VicPro Phone executable is missing after reinstall."
}
if ($entry.DisplayVersion -ne "0.1.3") {
  throw "Windows registered version '$($entry.DisplayVersion)' after update instead of 0.1.3."
}
Assert-VicProShortcuts -ExecutablePath $appExecutableAfterUpdate
$updatedLaunch = Wait-ForVicProWindow -Purpose "Installer update"

Write-Host "PHASE 3: close the app and verify the Desktop shortcut opens it again."
Get-Process -Name "VicPro Phone" -ErrorAction SilentlyContinue |
  Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
Start-And-CheckVicProWindow -WorkingDirectory $installDirectoryAfterUpdate

# End only the app launched by this test runner.
Get-Process -Name "VicPro Phone" -ErrorAction SilentlyContinue |
  Stop-Process -Force -ErrorAction SilentlyContinue

Write-Host "PASS: clean install, automatic first launch, Desktop and Start Menu shortcuts, update while open, old-process shutdown, automatic relaunch after update, and manual relaunch from the Desktop shortcut."
