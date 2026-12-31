param(
  [string]$Text = '',
  [string]$TextFile = '',
  [string]$Out = '',
  [string]$Voice = 'Microsoft Huihui Desktop',
  [int]$Rate = 0,
  [int]$Volume = 100
)

# Offline Windows SAPI WAV synthesis for command prompts / wake-word fixtures in the
# local audio test loop. Text may be passed as UTF-8 file to avoid console code-page loss.
$ErrorActionPreference = 'Stop'
if ($TextFile -ne '') {
  $Text = [System.IO.File]::ReadAllText((Resolve-Path -LiteralPath $TextFile).Path, [System.Text.Encoding]::UTF8)
}
if ([string]::IsNullOrWhiteSpace($Text)) { throw 'Text or TextFile is required' }
if ($Out -eq '') {
  $dir = Join-Path $env:TEMP 'dsh-audio-fixtures'
  [void](New-Item -ItemType Directory -Force -Path $dir)
  $Out = Join-Path $dir ('say-' + [guid]::NewGuid().ToString('N') + '.wav')
} else {
  $parent = Split-Path -Parent $Out
  if ($parent -and -not (Test-Path -LiteralPath $parent)) { [void](New-Item -ItemType Directory -Force -Path $parent) }
  $Out = [System.IO.Path]::GetFullPath($Out)
}
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  if ($Voice -ne '') {
    $names = @($synth.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name })
    if ($names -notcontains $Voice) { throw "voice not installed: $Voice (available: $($names -join ', '))" }
    $synth.SelectVoice($Voice)
  }
  $synth.Rate = $Rate
  $synth.Volume = $Volume
  $synth.SetOutputToWaveFile($Out)
  $synth.Speak($Text)
} finally {
  $synth.Dispose()
}
[ordered]@{ ok = $true; path = $Out; chars = $Text.Length; voice = $Voice } | ConvertTo-Json -Compress
