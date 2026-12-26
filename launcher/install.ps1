# Adds "Facet" to the Windows Start Menu (and optionally the Desktop) so it can be found with Windows search.
# Usage: powershell -ExecutionPolicy Bypass -File launcher\install.ps1 [-Desktop] [-Uninstall]
param([switch]$Desktop, [switch]$Uninstall)

$launcher = Join-Path $PSScriptRoot 'facet.vbs'
# Prefer the Electron desktop app (desktop/, built by `npm run package` there); fall back to the browser launcher.
$desktopExe = Join-Path (Split-Path $PSScriptRoot -Parent) 'desktop\out\Facet-win32-x64\Facet.exe'
$icon = Join-Path $PSScriptRoot 'facet.ico'
$startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Facet.lnk'
$desktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Facet.lnk'

if ($Uninstall) {
  foreach ($p in @($startMenu, $desktopLink)) { if (Test-Path $p) { Remove-Item $p -Confirm:$false; "Removed $p" } }
  return
}

$wsh = New-Object -ComObject WScript.Shell
$targets = @($startMenu)
if ($Desktop) { $targets += $desktopLink }
foreach ($path in $targets) {
  $lnk = $wsh.CreateShortcut($path)
  if (Test-Path $desktopExe) {
    $lnk.TargetPath = $desktopExe
    $lnk.Arguments = ''
  } else {
    $lnk.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
    $lnk.Arguments = "`"$launcher`""
  }
  $lnk.WorkingDirectory = Split-Path $PSScriptRoot -Parent
  $lnk.IconLocation = "$icon,0"
  $lnk.Description = 'Facet: whiteboards and design files'
  $lnk.Save()
  "Created $path"
}
