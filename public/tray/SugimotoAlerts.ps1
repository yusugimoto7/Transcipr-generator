# Sugimoto Visa - Topic Engine alerts in the Windows notification area.
#
# A small icon next to the clock. Once a minute it asks the Topic Engine for this person's new
# notifications (urgent news first of all) and shows each as a Windows notification in the corner
# of the screen; a click opens the topic in the browser. Nothing is installed: this is one script
# run by the PowerShell that every Windows has. Its settings are kept in
# %APPDATA%\SugimotoAlerts\config.json.
#
# The personal address comes from the Topic Engine: Settings -> "Notifications on Windows".

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName Microsoft.VisualBasic
[System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12

$scriptPath = $MyInvocation.MyCommand.Path
$dir = Join-Path $env:APPDATA "SugimotoAlerts"
$configPath = Join-Path $dir "config.json"
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }

$config = @{ url = ""; since = 0; urgentOnly = $false }
if (Test-Path $configPath) {
  try {
    $saved = Get-Content $configPath -Raw | ConvertFrom-Json
    if ($saved.url) { $config.url = [string]$saved.url }
    if ($saved.since) { $config.since = [double]$saved.since }
    if ($saved.urgentOnly) { $config.urgentOnly = [bool]$saved.urgentOnly }
  } catch {}
}
function Save-Config { ($config | ConvertTo-Json) | Set-Content -Path $configPath -Encoding UTF8 }

function Ask-Address {
  $text = [Microsoft.VisualBasic.Interaction]::InputBox("Paste your personal address from the Topic Engine (Settings > Notifications on Windows):", "Sugimoto alerts", $config.url)
  if ($text -and $text.Trim() -match '^https://[^ ]+/api/alerts/feed\?k=[^ ]+$') {
    $config.url = $text.Trim()
    $config.since = 0
    Save-Config
    return $true
  }
  if ($text) { [System.Windows.Forms.MessageBox]::Show("That is not the address from Settings. It starts with https:// and ends with /api/alerts/feed?k=...", "Sugimoto alerts") | Out-Null }
  return $false
}

if (-not $config.url) { if (-not (Ask-Address)) { exit } }

function Get-Base { return ([System.Uri]$config.url).GetLeftPart([System.UriPartial]::Authority) }

# The icon: the app's own, downloaded once; Windows' information icon if that fails.
$icon = [System.Drawing.SystemIcons]::Information
try {
  $iconFile = Join-Path $dir "icon.png"
  if (-not (Test-Path $iconFile)) { Invoke-WebRequest -Uri ((Get-Base) + "/icon-192.png") -OutFile $iconFile -UseBasicParsing }
  $bmp = New-Object System.Drawing.Bitmap $iconFile
  $icon = [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
} catch {}

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = $icon
$tray.Text = "Sugimoto Topic Engine alerts"
$tray.Visible = $true

$script:lastUrl = ""
$script:failures = 0
$script:queue = New-Object System.Collections.Queue

function Open-Url($u) { if ($u) { Start-Process $u } }

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$openItem = $menu.Items.Add("Open Topic Engine")
$openItem.add_Click({ Open-Url (Get-Base) })
$urgentItem = New-Object System.Windows.Forms.ToolStripMenuItem "Urgent news only"
$urgentItem.CheckOnClick = $true
$urgentItem.Checked = $config.urgentOnly
$urgentItem.add_Click({ $config.urgentOnly = $urgentItem.Checked; Save-Config })
$menu.Items.Add($urgentItem) | Out-Null

$startup = Join-Path ([Environment]::GetFolderPath("Startup")) "Sugimoto alerts.lnk"
$startItem = New-Object System.Windows.Forms.ToolStripMenuItem "Start with Windows"
$startItem.CheckOnClick = $true
$startItem.Checked = (Test-Path $startup)
$startItem.add_Click({
  if ($startItem.Checked) {
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($startup)
    $link.TargetPath = "powershell.exe"
    $link.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$scriptPath`""
    $link.WindowStyle = 7
    $link.Save()
  } elseif (Test-Path $startup) { Remove-Item $startup }
})
$menu.Items.Add($startItem) | Out-Null
$addrItem = $menu.Items.Add("Change the address...")
$addrItem.add_Click({ Ask-Address | Out-Null })
$testItem = $menu.Items.Add("Show a test notification")
$testItem.add_Click({ $script:lastUrl = (Get-Base); $tray.ShowBalloonTip(10000, "Sugimoto alerts", "Notifications will appear here.", [System.Windows.Forms.ToolTipIcon]::Info) })
$menu.Items.Add("-") | Out-Null
$exitItem = $menu.Items.Add("Exit")
$exitItem.add_Click({ $tray.Visible = $false; [System.Windows.Forms.Application]::Exit() })
$tray.ContextMenuStrip = $menu

$tray.add_BalloonTipClicked({ Open-Url $script:lastUrl })
$tray.add_MouseDoubleClick({ Open-Url (Get-Base) })

function Check-Now {
  try {
    $u = $config.url + "&since=" + [string][long]$config.since
    if ($config.urgentOnly) { $u += "&urgent=1" }
    $res = Invoke-RestMethod -Uri $u -TimeoutSec 25 -UseBasicParsing
    $script:failures = 0
    $tray.Text = "Sugimoto Topic Engine alerts"
    foreach ($n in $res.items) { $script:queue.Enqueue($n) }
    if ($res.items -and $res.items.Count) { $config.since = [double]($res.items | ForEach-Object { $_.at } | Measure-Object -Maximum).Maximum }
    elseif (-not $config.since) { $config.since = [double]$res.now }
    Save-Config
  } catch {
    $script:failures++
    if ($script:failures -ge 5) { $tray.Text = "Sugimoto alerts: cannot reach the Topic Engine" }
    if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401 -and $script:failures -eq 1) {
      $tray.ShowBalloonTip(15000, "Sugimoto alerts", "The address no longer works (a new password ends it). Right-click the icon > Change the address.", [System.Windows.Forms.ToolTipIcon]::Warning)
    }
  }
}

# One notification at a time, a few seconds apart, so a second one does not replace the first unread.
$show = New-Object System.Windows.Forms.Timer
$show.Interval = 7000
$show.add_Tick({
  if ($script:queue.Count) {
    $n = $script:queue.Dequeue()
    $script:lastUrl = [string]$n.url
    $body = [string]$n.body
    if (-not $body) { $body = " " }
    $tray.ShowBalloonTip(20000, [string]$n.title, $body, [System.Windows.Forms.ToolTipIcon]::Info)
  }
})
$show.Start()

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 60000
$timer.add_Tick({ Check-Now })
$timer.Start()
Check-Now

[System.Windows.Forms.Application]::Run()
