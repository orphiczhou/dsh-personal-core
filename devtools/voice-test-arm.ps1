param(
  [ValidateSet('arm', 'disarm', 'status')]
  [string]$Action = 'status'
)

# Opt-in localhost PCM injection hook for closed-loop voice testing in this repo.
# arm: create the temp marker, reload the voice child (host respawns it), and wait
#      for its ephemeral 127.0.0.1 port file. Legacy real-mic wake/command still
#      works; only while an injector socket is connected is the physical mic muted.
# disarm: remove marker/port file and reload the voice child cleanly (no listener).
$ErrorActionPreference = 'Stop'
$tmp = if ($env:DSH_ORB_TEST_INPUT_DIR) { $env:DSH_ORB_TEST_INPUT_DIR } else { [System.IO.Path]::GetTempPath() }
$marker = Join-Path $tmp 'dsh-orb-voice-test-input.on'
$endpoint = Join-Path $tmp 'dsh-orb-voice-test-input.json'

function Get-VoiceChild {
  @(Get-CimInstance Win32_Process | Where-Object {
      $_.ProcessId -ne $PID -and
      $_.Name -notmatch '^(powershell|pwsh)(\.exe)?$' -and
      $_.CommandLine -match 'dist[\\/]voice[\\/]child\.js(\s|$)'
    } | Sort-Object CreationDate -Descending)
}

function Read-Endpoint {
  if (-not (Test-Path -LiteralPath $endpoint)) { return $null }
  try { return (Get-Content -LiteralPath $endpoint -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { return $null }
}

function Wait-Child([int]$OldPid, [bool]$WantEndpoint, [int]$TimeoutMs = 10000) {
  $until = (Get-Date).AddMilliseconds($TimeoutMs)
  do {
    Start-Sleep -Milliseconds 150
    $children = Get-VoiceChild
    foreach ($child in $children) {
      if ($child.ProcessId -eq $OldPid) { continue }
      if (-not $WantEndpoint) {
        if (-not (Test-Path -LiteralPath $endpoint)) {
          return [ordered]@{ child = $child; endpoint = $null }
        }
        continue
      }
      $ep = Read-Endpoint
      if ($ep -and [int]$ep.pid -eq [int]$child.ProcessId) {
        return [ordered]@{ child = $child; endpoint = $ep }
      }
    }
  } while ((Get-Date) -lt $until)
  return $null
}

function Stop-VoiceChild([int]$OldPid) {
  $children = Get-VoiceChild
  foreach ($child in $children) {
    if ($OldPid -gt 0 -and $child.ProcessId -ne $OldPid) { continue }
    Stop-Process -Id $child.ProcessId -Force -ErrorAction SilentlyContinue
  }
  return $children
}

if ($Action -eq 'arm') {
  [System.IO.File]::WriteAllText($marker, "enabled`r`n", [System.Text.Encoding]::ASCII)
  if (Test-Path -LiteralPath $endpoint) { Remove-Item -LiteralPath $endpoint -Force }
  $old = @(Get-VoiceChild)
  $oldPid = if ($old.Count -gt 0) { [int]$old[0].ProcessId } else { 0 }
  if ($oldPid -gt 0) { Stop-VoiceChild $oldPid | Out-Null }
  $ready = Wait-Child $oldPid $true 10000
  if (-not $ready) { throw 'voice child did not expose the debug audio endpoint; verify DSH is running and the built child.js is current' }
  [ordered]@{
    ok = $true
    action = 'arm'
    marker = $marker
    pid = [int]$ready.child.ProcessId
    endpoint = $ready.endpoint
  } | ConvertTo-Json -Compress
  exit 0
}

if ($Action -eq 'disarm') {
  if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker -Force }
  if (Test-Path -LiteralPath $endpoint) { Remove-Item -LiteralPath $endpoint -Force }
  $old = @(Get-VoiceChild)
  $oldPid = if ($old.Count -gt 0) { [int]$old[0].ProcessId } else { 0 }
  if ($oldPid -gt 0) {
    Stop-VoiceChild $oldPid | Out-Null
    $reloaded = Wait-Child $oldPid $false 10000
    if (-not $reloaded) { throw 'voice child did not reload without the debug endpoint' }
    $newPid = [int]$reloaded.child.ProcessId
  } else {
    $newPid = 0
  }
  [ordered]@{
    ok = $true
    action = 'disarm'
    markerPresent = (Test-Path -LiteralPath $marker)
    endpointPresent = (Test-Path -LiteralPath $endpoint)
    pid = $newPid
  } | ConvertTo-Json -Compress
  exit 0
}

$children = Get-VoiceChild
$ep = Read-Endpoint
[ordered]@{
  ok = $true
  action = 'status'
  markerPresent = (Test-Path -LiteralPath $marker)
  endpoint = $ep
  children = @($children | ForEach-Object { [int]$_.ProcessId })
} | ConvertTo-Json -Depth 4 -Compress
