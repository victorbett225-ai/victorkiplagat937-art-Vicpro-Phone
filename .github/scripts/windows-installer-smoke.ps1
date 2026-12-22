$ErrorActionPreference = "Stop"

$packageJsonPath = Join-Path $PSScriptRoot "..\..\package.json"
$expectedVersion = (Get-Content -Path $packageJsonPath -Raw | ConvertFrom-Json).version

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
  param(
    [string]$Purpose,
    [int]$DifferentFromProcessId = 0
  )
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline) {
    $visible = Get-Process -Name "VicPro Phone" -ErrorAction SilentlyContinue |
      Where-Object {
        $_.MainWindowHandle -ne 0 -and
        $_.MainWindowTitle -match "VicPro Phone" -and
        ($DifferentFromProcessId -eq 0 -or $_.Id -ne $DifferentFromProcessId)
      } |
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
  throw "$Purpose did not open a visible VicPro Phone window within 60 seconds. $details"
}

function Wait-ForInstallerExit {
  param([System.Diagnostics.Process]$InstallerProcess, [string]$Purpose)
  # A Finish-page launch can keep an installer wrapper waiting for the app.
  # Close the test app first, then ensure the installer itself exits cleanly.
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline) {
    $InstallerProcess.Refresh()
    if ($InstallerProcess.HasExited) {
      if ($InstallerProcess.ExitCode -ne 0) {
        throw "$Purpose returned exit code $($InstallerProcess.ExitCode)."
      }
      Write-Host "PASS: $Purpose completed after the automatically launched app was closed."
      return
    }
    Start-Sleep -Milliseconds 500
  }
  throw "$Purpose did not exit after the automatically launched VicPro Phone window was closed."
}

function Stop-TestApp {
  param([int]$ProcessId)
  Get-Process -Id $ProcessId -ErrorAction SilentlyContinue |
    Stop-Process -Force -ErrorAction SilentlyContinue
  $deadline = (Get-Date).AddSeconds(10)
  do {
    Start-Sleep -Milliseconds 250
    $remaining = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  } while ($remaining -and (Get-Date) -lt $deadline)
  if ($remaining) {
    throw "VicPro Phone test process $ProcessId did not close."
  }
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
  return $process
}

$wsh = New-Object -ComObject WScript.Shell

Write-Host "PHASE 1: clean per-user installation and automatic first launch."
$install = Start-Process -FilePath $installer.FullName -ArgumentList "/S" -PassThru
$firstLaunch = Wait-ForVicProWindow -Purpose "Fresh installer"
$entry = Get-VicProInstallEntry
$installDirectory = Get-VicProInstallDirectory -Entry $entry
if (-not $installDirectory) {
  throw "Windows did not register the VicPro Phone per-user install location."
}
$appExecutable = Join-Path $installDirectory "VicPro Phone.exe"
if (-not (Test-Path $appExecutable)) {
  throw "Installed VicPro Phone executable was not found: $appExecutable"
}
if ($entry.DisplayVersion -ne $expectedVersion) {
  throw "Windows registered version '$($entry.DisplayVersion)' instead of $expectedVersion."
}
Assert-VicProShortcuts -ExecutablePath $appExecutable
Stop-TestApp -ProcessId $firstLaunch.Id
Wait-ForInstallerExit -InstallerProcess $install -Purpose "Fresh installer"

Write-Host "PHASE 2: remove both shortcuts and verify app startup repairs them."
$desktopDirectory = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
$desktopShortcut = Join-Path $desktopDirectory "VicPro Phone.lnk"
$startMenuDirectory = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\VicPro Phone"
$startMenuShortcut = Join-Path $startMenuDirectory "VicPro Phone.lnk"
Remove-Item -LiteralPath $desktopShortcut -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $startMenuShortcut -Force -ErrorAction SilentlyContinue
$repairLaunch = Start-Process -FilePath $appExecutable -WorkingDirectory $installDirectory -PassThru
$repairWindow = Wait-ForVicProWindow -Purpose "Direct app launch after shortcuts were removed"
Start-Sleep -Seconds 1
Assert-VicProShortcuts -ExecutablePath $appExecutable
Stop-TestApp -ProcessId $repairWindow.Id

Write-Host "PHASE 3: leave VicPro Phone running and reinstall over it."
$oldProcessId = (Start-And-CheckVicProWindow -WorkingDirectory $installDirectory).Id
$upgrade = Start-Process -FilePath $installer.FullName -ArgumentList "/S" -PassThru

$oldProcessDeadline = (Get-Date).AddSeconds(20)
do {
  Start-Sleep -Milliseconds 500
  $oldProcess = Get-Process -Id $oldProcessId -ErrorAction SilentlyContinue
} while ($oldProcess -and (Get-Date) -lt $oldProcessDeadline)
if ($oldProcess) {
  throw "The installer did not close the original VicPro Phone process (PID $oldProcessId)."
}
Write-Host "PASS: the installer closed the original VicPro Phone process during the update."

$updatedLaunch = Wait-ForVicProWindow -Purpose "Installer update" -DifferentFromProcessId $oldProcessId
$entry = Get-VicProInstallEntry
$installDirectoryAfterUpdate = Get-VicProInstallDirectory -Entry $entry
$appExecutableAfterUpdate = if ($installDirectoryAfterUpdate) { Join-Path $installDirectoryAfterUpdate "VicPro Phone.exe" } else { $null }
if (-not $appExecutableAfterUpdate -or -not (Test-Path $appExecutableAfterUpdate)) {
  throw "VicPro Phone executable is missing after reinstall."
}
if ($entry.DisplayVersion -ne $expectedVersion) {
  throw "Windows registered version '$($entry.DisplayVersion)' after update instead of $expectedVersion."
}
Assert-VicProShortcuts -ExecutablePath $appExecutableAfterUpdate
Stop-TestApp -ProcessId $updatedLaunch.Id
Wait-ForInstallerExit -InstallerProcess $upgrade -Purpose "Installer update"

Write-Host "PHASE 4: verify the Desktop shortcut opens VicPro Phone again."
$manualLaunch = Start-And-CheckVicProWindow -WorkingDirectory $installDirectoryAfterUpdate
Stop-TestApp -ProcessId $manualLaunch.Id

Write-Host "PASS: clean install, automatic first launch, Desktop and Start Menu shortcuts, shortcut self-repair after deletion, update while open, old-process shutdown, automatic relaunch after update, and manual relaunch from the Desktop shortcut."
