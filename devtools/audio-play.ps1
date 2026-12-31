param(
  [Parameter(Mandatory = $true, Position = 0)][string]$Path,
  [switch]$Raw,
  [int]$Rate = 24000,
  [int]$Channels = 1,
  [int]$Bits = 16,
  [long]$Device = 4294967295,
  [int]$TimeoutMs = 0
)

# Local speaker playback for the voice test loop (Windows winmm waveOut).
# One process owns one waveOut handle, so several invocations can play mixed streams
# concurrently while the orb helper's own TTS is playing. Raw files default to the
# orb's 24 kHz/mono/s16le PCM; WAV files use their RIFF fmt/data chunks.
$ErrorActionPreference = 'Stop'

$resolved = (Resolve-Path -LiteralPath $Path).Path
$bytes = [System.IO.File]::ReadAllBytes($resolved)

function Read-U16([byte[]]$b, [int]$o) { return [BitConverter]::ToUInt16($b, $o) }
function Read-U32([byte[]]$b, [int]$o) { return [BitConverter]::ToUInt32($b, $o) }

$sampleRate = $Rate
$channelCount = $Channels
$bitsPerSample = $Bits
$pcm = $null

$isWav = -not $Raw -and $bytes.Length -ge 44 -and
  [System.Text.Encoding]::ASCII.GetString($bytes, 0, 4) -eq 'RIFF' -and
  [System.Text.Encoding]::ASCII.GetString($bytes, 8, 4) -eq 'WAVE'

if ($isWav) {
  $offset = 12
  $fmtFound = $false
  $dataStart = -1
  $dataLength = 0
  while ($offset + 8 -le $bytes.Length) {
    $id = [System.Text.Encoding]::ASCII.GetString($bytes, $offset, 4)
    $size = [int](Read-U32 $bytes ($offset + 4))
    $body = $offset + 8
    if ($id -eq 'fmt ') {
      if ($size -lt 16 -or $body + $size -gt $bytes.Length) { throw 'invalid WAV fmt chunk' }
      $tag = Read-U16 $bytes $body
      if ($tag -eq 0xFFFE -and $size -ge 40) { $tag = Read-U16 $bytes ($body + 24) }
      if ($tag -ne 1) { throw "unsupported WAV format tag $tag (only PCM is supported)" }
      $channelCount = [int](Read-U16 $bytes ($body + 2))
      $sampleRate = [int](Read-U32 $bytes ($body + 4))
      $bitsPerSample = [int](Read-U16 $bytes ($body + 14))
      $fmtFound = $true
    } elseif ($id -eq 'data') {
      $dataStart = $body
      $dataLength = [Math]::Min($size, $bytes.Length - $body)
    }
    $offset = $body + $size + ($size % 2)
  }
  if (-not $fmtFound -or $dataStart -lt 0) { throw 'WAV missing fmt or data chunk' }
  $pcm = New-Object byte[] $dataLength
  [Array]::Copy($bytes, $dataStart, $pcm, 0, $dataLength)
} else {
  $pcm = $bytes
}

if ($channelCount -lt 1 -or $channelCount -gt 2) { throw "unsupported channel count $channelCount" }
if ($bitsPerSample -ne 8 -and $bitsPerSample -ne 16) { throw "unsupported PCM bit depth $bitsPerSample (8 or 16 only)" }
if ($sampleRate -lt 8000 -or $sampleRate -gt 192000) { throw "unsupported sample rate $sampleRate" }
if ($pcm.Length -eq 0) { throw 'empty audio data' }
$blockAlign = [int]($channelCount * ($bitsPerSample / 8))
if (($pcm.Length % $blockAlign) -ne 0) { throw 'PCM byte length is not a whole number of frames' }

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class DshOrbAudioPlay
{
    [StructLayout(LayoutKind.Sequential)]
    private struct WAVEFORMATEX
    {
        public ushort wFormatTag;
        public ushort nChannels;
        public uint nSamplesPerSec;
        public uint nAvgBytesPerSec;
        public ushort nBlockAlign;
        public ushort wBitsPerSample;
        public ushort cbSize;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WAVEHDR
    {
        public IntPtr lpData;
        public uint dwBufferLength;
        public uint dwBytesRecorded;
        public IntPtr dwUser;
        public uint dwFlags;
        public uint dwLoops;
        public IntPtr lpNext;
        public IntPtr reserved;
    }

    [DllImport("winmm.dll")]
    private static extern uint waveOutOpen(out IntPtr hwo, uint uDeviceID, IntPtr pwfx, IntPtr dwCallback, IntPtr dwInstance, uint fdwOpen);
    [DllImport("winmm.dll")]
    private static extern uint waveOutPrepareHeader(IntPtr hwo, IntPtr pwh, uint cbwh);
    [DllImport("winmm.dll")]
    private static extern uint waveOutWrite(IntPtr hwo, IntPtr pwh, uint cbwh);
    [DllImport("winmm.dll")]
    private static extern uint waveOutUnprepareHeader(IntPtr hwo, IntPtr pwh, uint cbwh);
    [DllImport("winmm.dll")]
    private static extern uint waveOutReset(IntPtr hwo);
    [DllImport("winmm.dll")]
    private static extern uint waveOutClose(IntPtr hwo);

    public static double Play(byte[] pcm, int sampleRate, int channels, int bits, uint device, int timeoutMs, out string error)
    {
        error = "";
        int blockAlign = channels * (bits / 8);
        uint byteRate = (uint)(sampleRate * blockAlign);
        int durationMs = (int)Math.Ceiling(pcm.Length * 1000.0 / Math.Max(1, byteRate));
        if (timeoutMs <= 0) timeoutMs = durationMs + 5000;
        IntPtr hwo = IntPtr.Zero;
        IntPtr pwfx = IntPtr.Zero;
        IntPtr pwh = IntPtr.Zero;
        GCHandle pinned = default(GCHandle);
        bool opened = false;
        bool prepared = false;
        try
        {
            WAVEFORMATEX fmt = new WAVEFORMATEX();
            fmt.wFormatTag = 1;
            fmt.nChannels = (ushort)channels;
            fmt.nSamplesPerSec = (uint)sampleRate;
            fmt.nAvgBytesPerSec = byteRate;
            fmt.nBlockAlign = (ushort)blockAlign;
            fmt.wBitsPerSample = (ushort)bits;
            fmt.cbSize = 0;
            pwfx = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(WAVEFORMATEX)));
            Marshal.StructureToPtr(fmt, pwfx, false);
            uint rc = waveOutOpen(out hwo, device, pwfx, IntPtr.Zero, IntPtr.Zero, 0);
            if (rc != 0) { error = "waveOutOpen failed: " + rc; return -1; }
            opened = true;
            pinned = GCHandle.Alloc(pcm, GCHandleType.Pinned);
            WAVEHDR hdr = new WAVEHDR();
            hdr.lpData = pinned.AddrOfPinnedObject();
            hdr.dwBufferLength = (uint)pcm.Length;
            pwh = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(WAVEHDR)));
            Marshal.StructureToPtr(hdr, pwh, false);
            rc = waveOutPrepareHeader(hwo, pwh, (uint)Marshal.SizeOf(typeof(WAVEHDR)));
            if (rc != 0) { error = "waveOutPrepareHeader failed: " + rc; return -1; }
            prepared = true;
            rc = waveOutWrite(hwo, pwh, (uint)Marshal.SizeOf(typeof(WAVEHDR)));
            if (rc != 0) { error = "waveOutWrite failed: " + rc; return -1; }
            int flagsOffset = Marshal.OffsetOf(typeof(WAVEHDR), "dwFlags").ToInt32();
            int started = Environment.TickCount;
            while (true)
            {
                int flags = Marshal.ReadInt32(pwh, flagsOffset);
                if ((flags & 1) != 0) break;
                if (unchecked(Environment.TickCount - started) > timeoutMs)
                {
                    waveOutReset(hwo);
                    error = "playback timed out after " + timeoutMs + " ms";
                    return -1;
                }
                Thread.Sleep(5);
            }
            return durationMs;
        }
        finally
        {
            if (opened)
            {
                if (prepared) waveOutUnprepareHeader(hwo, pwh, (uint)Marshal.SizeOf(typeof(WAVEHDR)));
                waveOutClose(hwo);
            }
            if (pwh != IntPtr.Zero) Marshal.FreeHGlobal(pwh);
            if (pwfx != IntPtr.Zero) Marshal.FreeHGlobal(pwfx);
            if (pinned.IsAllocated) pinned.Free();
        }
    }
}
'@

$err = ''
$deviceId = [uint32]$Device
$durationMs = [DshOrbAudioPlay]::Play($pcm, $sampleRate, $channelCount, $bitsPerSample, $deviceId, $TimeoutMs, [ref]$err)
if ($durationMs -lt 0) { throw $err }
$result = [ordered]@{
  ok = $true
  path = $resolved
  sampleRate = $sampleRate
  channels = $channelCount
  bits = $bitsPerSample
  durationMs = $durationMs
  device = ('0x{0:X8}' -f $deviceId)
}
$result | ConvertTo-Json -Compress
