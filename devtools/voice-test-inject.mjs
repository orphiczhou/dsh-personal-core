#!/usr/bin/env node
/**
 * 把 WAV/PCM 作为 16kHz/mono/s16le PCM 实时送入正在运行的 voice child 调试入口。
 *
 * 前提：voice child 启动时存在 %TEMP%\dsh-orb-voice-test-input.on（或 DSH_ORB_TEST_INPUT_DIR
 * 指定的同目录标记），并写出 dsh-orb-voice-test-input.json。此工具只连 127.0.0.1 临时端口，
 * 不接触密钥/宿主配置；未启用调试入口时 voice child 不会监听端口。
 *
 * 用法：node devtools/voice-test-inject.mjs <wav|pcm> [--raw --rate 24000 --channels 1 --bits 16]
 *       [--pad-ms 900] [--repeat 1] [--gap-ms 150]
 */
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

/** voice child 的 KWS/VAD/ASR 统一在 16k mono 处理；输入 24k/22.05k 会重采样。 */
const TARGET_RATE = 16000

function argValue(args, name, fallback) {
  const i = args.indexOf(name)
  if (i < 0) return fallback
  const v = args[i + 1]
  if (v === undefined) throw new Error(`missing value for ${name}`)
  args.splice(i, 2)
  return v
}

function hasFlag(args, name) {
  const i = args.indexOf(name)
  if (i < 0) return false
  args.splice(i, 1)
  return true
}

function decodeWav(buf, overrides) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('not a RIFF/WAVE file')
  }
  let off = 12
  let fmt
  let data
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4)
    const size = buf.readUInt32LE(off + 4)
    const body = off + 8
    if (id === 'fmt ' && size >= 16) {
      let tag = buf.readUInt16LE(body)
      if (tag === 0xfffe && size >= 40) tag = buf.readUInt16LE(body + 24)
      fmt = {
        tag,
        channels: buf.readUInt16LE(body + 2),
        rate: buf.readUInt32LE(body + 4),
        bits: buf.readUInt16LE(body + 14),
      }
    } else if (id === 'data') {
      data = buf.subarray(body, Math.min(buf.length, body + size))
    }
    off = body + size + (size % 2)
  }
  if (!fmt || !data) throw new Error('WAV missing fmt/data')
  if (fmt.tag !== 1) throw new Error(`unsupported WAV format tag ${fmt.tag}`)
  return { ...fmt, ...overrides, data }
}

function resampleMono(samples, from, to) {
  if (from === to) return samples
  const length = Math.max(1, Math.round(samples.length * to / from))
  const out = new Float32Array(length)
  for (let i = 0; i < length; i += 1) {
    const pos = i * from / to
    const left = Math.floor(pos)
    const mix = pos - left
    out[i] = samples[left] + ((samples[left + 1] ?? samples[left]) - samples[left]) * mix
  }
  return out
}

function toTargetPcm(file, args) {
  const raw = hasFlag(args, '--raw')
  const rateOverride = Number(argValue(args, '--rate', String(TARGET_RATE)))
  const channelOverride = Number(argValue(args, '--channels', '1'))
  const bitsOverride = Number(argValue(args, '--bits', '16'))
  const buf = fs.readFileSync(file)
  let input
  if (raw) {
    input = { tag: 1, channels: channelOverride, rate: rateOverride, bits: bitsOverride, data: buf }
  } else {
    input = decodeWav(buf, {})
  }
  if (input.bits !== 8 && input.bits !== 16) throw new Error(`unsupported bits ${input.bits}`)
  if (input.channels < 1 || input.channels > 2) throw new Error(`unsupported channels ${input.channels}`)
  const bytesPerSample = input.bits / 8
  const frameBytes = input.channels * bytesPerSample
  const frames = Math.floor(input.data.length / frameBytes)
  const mono = new Float32Array(frames)
  for (let i = 0; i < frames; i += 1) {
    let sum = 0
    for (let c = 0; c < input.channels; c += 1) {
      const p = i * frameBytes + c * bytesPerSample
      const v = input.bits === 16 ? input.data.readInt16LE(p) / 32768 : (input.data[p] - 128) / 128
      sum += v
    }
    mono[i] = sum / input.channels
  }
  const out = resampleMono(mono, input.rate, TARGET_RATE)
  const pcm = Buffer.alloc(out.length * 2)
  for (let i = 0; i < out.length; i += 1) {
    const v = Math.max(-1, Math.min(1, out[i]))
    pcm.writeInt16LE(Math.round(v * 32767), i * 2)
  }
  return { pcm, rate: TARGET_RATE, sourceRate: input.rate, channels: input.channels, bits: input.bits }
}

function readEndpoint() {
  const dir = process.env.DSH_ORB_TEST_INPUT_DIR || os.tmpdir()
  const file = path.join(dir, 'dsh-orb-voice-test-input.json')
  if (!fs.existsSync(file)) throw new Error(`debug input endpoint missing: ${file}`)
  const info = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!Number.isInteger(info.port) || info.port <= 0 || info.port > 65535) throw new Error('invalid debug input port')
  return info
}

async function main() {
  const args = process.argv.slice(2)
  // Long wake phrases (参谋长 / 狗头参谋) need trailing silence for the KWS decoder
  // to emit the tail; 700–900ms can miss them while short 大肥鱼 still hits.
  const padMs = Number(argValue(args, '--pad-ms', '1500'))
  const repeat = Math.max(1, Number(argValue(args, '--repeat', '1')))
  const gapMs = Math.max(0, Number(argValue(args, '--gap-ms', '120')))
  const file = args.find((a) => !a.startsWith('--'))
  if (!file) throw new Error('usage: node devtools/voice-test-inject.mjs <wav|pcm> [options]')
  const converted = toTargetPcm(path.resolve(file), args)
  const endpoint = readEndpoint()
  const silence = Buffer.alloc(Math.round(TARGET_RATE * 2 * padMs / 1000))
  const gap = Buffer.alloc(Math.round(TARGET_RATE * 2 * gapMs / 1000))
  const framesBytes = converted.pcm.length
  const totalBytes = repeat * framesBytes + (repeat - 1) * gap.length + silence.length
  const startedAt = Date.now()

  await new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port: endpoint.port })
    socket.setNoDelay(true)
    socket.on('connect', () => {
      let payload
      if (repeat === 1) payload = Buffer.concat([converted.pcm, silence])
      else {
        const parts = []
        for (let i = 0; i < repeat; i += 1) {
          parts.push(converted.pcm)
          if (i < repeat - 1) parts.push(gap)
        }
        parts.push(silence)
        payload = Buffer.concat(parts)
      }
      let sent = 0
      let timer
      const pump = () => {
        const elapsed = Date.now() - startedAt
        const target = Math.min(payload.length, Math.ceil(elapsed * TARGET_RATE * 2 / 1000) + 960)
        if (target > sent) {
          socket.write(payload.subarray(sent, target))
          sent = target
        }
        if (sent >= payload.length) {
          clearInterval(timer)
          // 让最后的静音尾和 TCP 接收端至少再消化一个真实时间片。
          setTimeout(() => { socket.end(); resolve() }, padMs + 80)
        }
      }
      timer = setInterval(pump, 15)
      pump()
      socket.on('error', (err) => { clearInterval(timer); reject(err) })
    })
    socket.on('error', reject)
  })

  process.stdout.write(JSON.stringify({
    ok: true,
    file: path.resolve(file),
    sourceRate: converted.sourceRate,
    channels: converted.channels,
    bits: converted.bits,
    targetRate: TARGET_RATE,
    audioMs: Math.round(framesBytes * 1000 / (TARGET_RATE * 2)),
    repeat,
    padMs,
    sentBytes: totalBytes,
    elapsedMs: Date.now() - startedAt,
    endpoint,
  }) + '\n')
}

main().catch((error) => {
  process.stderr.write(`voice-test-inject: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
