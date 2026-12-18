# Unelevated Cast firewall check. Prints status=match, status=partial, or status=nomatch.
# A rule counts by what it does, not by its name: enabled, inbound, Allow, this exe (path compared
# case-insensitively and normalised), Private profile, LocalSubnet, and the exact protocol and
# port (TCP 30200-30215, UDP 5353). The installer's names are tried first because that lookup is
# fast. If they do not give a full match, every rule for this exe is checked, so rules added by
# hand under other names (for example 'SlideX TCP 30200-30215 (Private)') match too. A Private
# Block rule for this exe turns the by-name fallback off: Windows lets Block win, so only the
# installer-named rules can still report a match.
# When the rules do not match, a second line app_rule=allow says another enabled rule (for example
# the one the Windows prompt creates) already lets slideshowpro.exe in on Private networks.
# The installer only reads status=.
# The exe path is a parameter so names like O'Brien are not quoted into the script text.
param(
  [Parameter(Mandatory = $true)][string]$ExePath,
  [Parameter(Mandatory = $true)][string]$MediaName,
  [Parameter(Mandatory = $true)][string]$MdnsName,
  [Parameter(Mandatory = $true)][string]$TcpPorts,
  [Parameter(Mandatory = $true)][string]$UdpPort,
  [string]$Fixture = ''
)

$ErrorActionPreference = 'Stop'

function ConvertTo-ProbePath([string]$Path) {
  if ([string]::IsNullOrWhiteSpace($Path)) { return '' }
  $p = $Path.Trim().Replace('/', '\')
  if ($p.StartsWith('\\?\UNC\', [System.StringComparison]::OrdinalIgnoreCase)) {
    $p = '\\' + $p.Substring(8)
  } elseif ($p.StartsWith('\\?\', [System.StringComparison]::OrdinalIgnoreCase)) {
    $rest = $p.Substring(4)
    if ($rest.Length -ge 2 -and [char]::IsLetter($rest, 0) -and $rest[1] -eq ':') {
      $p = $rest
    }
  }
  return $p.TrimEnd('\')
}

function Test-PrivateProfile([string]$Profile) {
  if ($Profile -eq 'Any' -or $Profile -eq '2') { return $true }
  foreach ($part in ($Profile -split '[,\s]+')) {
    if ($part -eq 'Private' -or $part -eq '2') { return $true }
  }
  return $false
}

function Test-LocalSubnet([string]$Remote) {
  foreach ($part in ($Remote -split '[,\s]+')) {
    if ($part -eq 'LocalSubnet') { return $true }
  }
  return $false
}

function Test-CastRecord($Rec, [string]$Name, [string]$Protocol, [string]$Ports, [string]$Exe, [bool]$AnyName = $false) {
  if ($null -eq $Rec) { return $false }
  if (-not $AnyName -and [string]$Rec.name -ne $Name) { return $false }
  $enabled = ($Rec.enabled -eq $true) -or ("$($Rec.enabled)" -eq 'True')
  if (-not $enabled) { return $false }
  $direction = [string]$Rec.direction
  if ($direction -ne 'Inbound' -and $direction -ne 'In') { return $false }
  if ([string]$Rec.action -ne 'Allow') { return $false }
  $prog = (ConvertTo-ProbePath ([Environment]::ExpandEnvironmentVariables([string]$Rec.program))).ToLower()
  $want = (ConvertTo-ProbePath $Exe).ToLower()
  if ($prog -ne $want) { return $false }
  if (-not (Test-PrivateProfile ([string]$Rec.profile))) { return $false }
  if (-not (Test-LocalSubnet ([string]$Rec.remote))) { return $false }
  $proto = [string]$Rec.protocol
  $protoOk = ($proto -eq $Protocol) -or ($Protocol -eq 'TCP' -and $proto -eq '6') -or ($Protocol -eq 'UDP' -and $proto -eq '17')
  if (-not $protoOk) { return $false }
  $local = ([string]$Rec.localport) -replace '\s', ''
  $expect = $Ports -replace '\s', ''
  return ($local -eq $expect)
}

function ConvertTo-LiveRecord($Rule, [string]$Name) {
  $app = @($Rule | Get-NetFirewallApplicationFilter)
  $addr = @($Rule | Get-NetFirewallAddressFilter)
  $port = @($Rule | Get-NetFirewallPortFilter)
  $program = ''
  if ($app.Length -gt 0) { $program = [string]$app[0].Program }
  $remote = @()
  foreach ($one in $addr) {
    foreach ($value in @($one.RemoteAddress)) { $remote += [string]$value }
  }
  $protocol = ''
  $local = @()
  if ($port.Length -gt 0) {
    $protocol = $port[0].Protocol.ToString()
    foreach ($value in @($port[0].LocalPort)) { $local += [string]$value }
  }
  [pscustomobject]@{
    name = $Name
    enabled = ($Rule.Enabled.ToString() -eq 'True')
    direction = $Rule.Direction.ToString()
    action = $Rule.Action.ToString()
    profile = $Rule.Profile.ToString()
    program = $program
    remote = ($remote -join ',')
    protocol = $protocol
    localport = ($local -join ',')
  }
}

function Get-CastRecords([string]$MediaName, [string]$MdnsName, [string]$Fixture) {
  if (-not [string]::IsNullOrWhiteSpace($Fixture)) {
    # Windows PowerShell 5.1 sends a JSON array through the pipeline as one
    # object. The parentheses enumerate it into one record per element.
    return @((Get-Content -Raw -LiteralPath $Fixture | ConvertFrom-Json))
  }
  $records = @()
  foreach ($name in @($MediaName, $MdnsName)) {
    foreach ($rule in @(Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue)) {
      $records += ConvertTo-LiveRecord $rule $name
    }
  }
  return $records
}

function Test-AnyPort([string]$Got, [string]$Want) {
  $g = $Got -replace '\s', ''
  if ($g -eq '' -or $g -eq 'Any' -or $g -eq '*') { return $true }
  return ($g -eq ($Want -replace '\s', ''))
}

# Any enabled inbound rule for this exe on Private, whatever its name.
# Returns 'allow' when TCP $Ports and UDP $Udp are both let in and no
# Private block rule for the exe exists, otherwise ''.
function Get-AppRuleState($Records, [string]$Ports, [string]$Udp, [string]$Exe) {
  $want = (ConvertTo-ProbePath $Exe).ToLower()
  $tcp = $false
  $udpOk = $false
  foreach ($rec in $Records) {
    if ($null -eq $rec) { continue }
    $enabled = ($rec.enabled -eq $true) -or ("$($rec.enabled)" -eq 'True')
    if (-not $enabled) { continue }
    $direction = [string]$rec.direction
    if ($direction -ne 'Inbound' -and $direction -ne 'In') { continue }
    $raw = [Environment]::ExpandEnvironmentVariables([string]$rec.program)
    if ((ConvertTo-ProbePath $raw).ToLower() -ne $want) { continue }
    if (-not (Test-PrivateProfile ([string]$rec.profile))) { continue }
    $action = [string]$rec.action
    if ($action -eq 'Block') { return '' }
    if ($action -ne 'Allow') { continue }
    $proto = [string]$rec.protocol
    $any = ($proto -eq '' -or $proto -eq 'Any' -or $proto -eq '256')
    if (($any -or $proto -eq 'TCP' -or $proto -eq '6') -and (Test-AnyPort ([string]$rec.localport) $Ports)) { $tcp = $true }
    if (($any -or $proto -eq 'UDP' -or $proto -eq '17') -and (Test-AnyPort ([string]$rec.localport) $Udp)) { $udpOk = $true }
  }
  if ($tcp -and $udpOk) { return 'allow' }
  return ''
}

# True when an enabled inbound Block rule for this exe covers Private. Windows lets Block win.
function Test-AppBlocked($Records, [string]$Exe) {
  $want = (ConvertTo-ProbePath $Exe).ToLower()
  foreach ($rec in $Records) {
    if ($null -eq $rec) { continue }
    $enabled = ($rec.enabled -eq $true) -or ("$($rec.enabled)" -eq 'True')
    if (-not $enabled) { continue }
    $direction = [string]$rec.direction
    if ($direction -ne 'Inbound' -and $direction -ne 'In') { continue }
    $raw = [Environment]::ExpandEnvironmentVariables([string]$rec.program)
    if ((ConvertTo-ProbePath $raw).ToLower() -ne $want) { continue }
    if (-not (Test-PrivateProfile ([string]$rec.profile))) { continue }
    if ([string]$rec.action -eq 'Block') { return $true }
  }
  return $false
}

function Get-AppRecords([string]$Exe, [string]$Fixture) {
  if (-not [string]::IsNullOrWhiteSpace($Fixture)) {
    return @((Get-Content -Raw -LiteralPath $Fixture | ConvertFrom-Json))
  }
  $want = (ConvertTo-ProbePath $Exe).ToLower()
  $records = @()
  foreach ($filter in @(Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue)) {
    $raw = [Environment]::ExpandEnvironmentVariables([string]$filter.Program)
    if ((ConvertTo-ProbePath $raw).ToLower() -ne $want) { continue }
    foreach ($rule in @($filter | Get-NetFirewallRule -ErrorAction SilentlyContinue)) {
      $records += ConvertTo-LiveRecord $rule ([string]$rule.DisplayName)
    }
  }
  return $records
}

try {
  $mediaOk = $false
  $mdnsOk = $false
  foreach ($rec in @(Get-CastRecords $MediaName $MdnsName $Fixture)) {
    if (Test-CastRecord $rec $MediaName 'TCP' $TcpPorts $ExePath) { $mediaOk = $true }
    if (Test-CastRecord $rec $MdnsName 'UDP' $UdpPort $ExePath) { $mdnsOk = $true }
  }
  $appRecords = $null
  # N2: read every rule for this exe, also when the installer's names match, so a
  # Private Block rule (which Windows lets win) is seen in every case.
  $blocked = $false
  try {
    $appRecords = @(Get-AppRecords $ExePath $Fixture)
    $blocked = [bool](Test-AppBlocked $appRecords $ExePath)
  } catch {
    $appRecords = $null
  }
  if ($blocked) {
    $mediaOk = $false
    $mdnsOk = $false
  } elseif (-not ($mediaOk -and $mdnsOk) -and $null -ne $appRecords) {
    # Not a full match by the installer's names: look at every rule for this exe.
    foreach ($rec in $appRecords) {
      if (Test-CastRecord $rec $MediaName 'TCP' $TcpPorts $ExePath $true) { $mediaOk = $true }
      if (Test-CastRecord $rec $MdnsName 'UDP' $UdpPort $ExePath $true) { $mdnsOk = $true }
    }
  }
  if ($mediaOk -and $mdnsOk) { Write-Output 'status=match' }
  else {
    if ($mediaOk -or $mdnsOk) { Write-Output 'status=partial' }
    else { Write-Output 'status=nomatch' }
    try {
      if ($null -ne $appRecords) {
        $app = Get-AppRuleState $appRecords $TcpPorts $UdpPort $ExePath
        if ($app -eq 'allow') { Write-Output 'app_rule=allow' }
      }
    } catch {
      # The status above stands on its own.
    }
  }
} catch {
  Write-Output ("query failed: " + $_.Exception.Message)
  exit 1
}
