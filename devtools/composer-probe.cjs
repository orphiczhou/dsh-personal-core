// Composer layout probe for the orb floating window (verification / regression tool).
//
// Loads the REAL dist/helper/assets/floating.html + shell.js + preload.cjs in the orb
// Electron runtime, stubs the host IPC channels, injects a long multi-line "batch
// dictation" text into #prompt, and records compose/prompt/voice-button geometry plus
// screenshots. No live orb/DSH window is touched; no CDP/debug port is opened.
//
// Usage:
//   node devtools/composer-probe.cjs
//   set DSH_COMPOSER_OUT=docs/61-shots/composer     (output dir)
//
// Exit 0 = layout OK (long text grows the composer without changing the voice-button
// tile size or collapsing the prompt's content width); exit 1 = layout deformed.
const path = require('node:path')
const fs = require('node:fs')

const REPO = path.resolve(__dirname, '..')
const OUT = process.env.DSH_COMPOSER_OUT
  ? path.resolve(REPO, process.env.DSH_COMPOSER_OUT)
  : path.join(REPO, 'tmp', 'composer-probe')
const ELECTRON = process.env.DSH_ORB_ELECTRON
  ?? 'C:\\Users\\sir_c\\.dsh\\dsh-orb\\electron-runtime\\electron.exe'

function launchWithElectron() {
  const { spawn } = require('node:child_process')
  const userData = path.join(OUT, 'userdata')
  fs.mkdirSync(userData, { recursive: true })
  const child = spawn(ELECTRON, ['--user-data-dir=' + userData, __filename], { stdio: ['ignore', 'pipe', 'pipe'] })
  let err = ''
  child.stdout.on('data', (d) => process.stdout.write(d))
  child.stderr.on('data', (d) => { err += d.toString(); process.stderr.write(d) })
  return new Promise((resolve) => {
    child.on('exit', (code) => {
      if (code !== 0 && err.trim() !== '') process.stderr.write('probe stderr tail: ' + err.trim().split('\n').slice(-4).join('\n') + '\n')
      resolve(code ?? 1)
    })
  }).then((code) => { process.exitCode = code })
}

const METRICS = `(() => {
  const rect = (el) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return {
      x: Math.round(r.x * 100) / 100, y: Math.round(r.y * 100) / 100,
      width: Math.round(r.width * 100) / 100, height: Math.round(r.height * 100) / 100,
      display: cs.display, visibility: cs.visibility,
    }
  }
  const prompt = document.getElementById('prompt')
  const composer = document.getElementById('composer')
  const voice = document.getElementById('voice-button')
  const voiceChat = document.getElementById('voice-chat-button')
  const ps = prompt ? getComputedStyle(prompt) : null
  const pr = prompt ? prompt.getBoundingClientRect() : null
  const paddingLeft = ps ? parseFloat(ps.paddingLeft) : null
  const paddingRight = ps ? parseFloat(ps.paddingRight) : null
  return {
    bodyClass: document.body.className,
    innerWidth: window.innerWidth, innerHeight: window.innerHeight,
    composer: composer ? { ...rect(composer), scrollHeight: composer.scrollHeight } : null,
    prompt: prompt ? {
      ...rect(prompt),
      clientWidth: prompt.clientWidth, clientHeight: prompt.clientHeight,
      scrollWidth: prompt.scrollWidth, scrollHeight: prompt.scrollHeight,
      paddingLeft, paddingRight,
      contentWidth: Math.round((prompt.clientWidth - paddingLeft - paddingRight) * 100) / 100,
      textLength: (prompt.textContent || '').length,
    } : null,
    voice: rect(voice), voiceChat: rect(voiceChat),
    vars: {
      composerHeight: document.body.style.getPropertyValue('--composer-height'),
      voiceSize: document.body.style.getPropertyValue('--voice-size'),
    },
    promptTextTail: prompt ? (prompt.textContent || '').slice(-60) : '',
    focused: document.activeElement === prompt,
  }
})()`

async function runAsElectronMain() {
  const { app, BrowserWindow, ipcMain } = require('electron')
  await app.whenReady()
  app.on('window-all-closed', () => {})
  fs.mkdirSync(OUT, { recursive: true })
  const preloadSrc = fs.readFileSync(path.join(REPO, 'dist', 'helper', 'preload.cjs'), 'utf8')
  const channels = [...new Set([...preloadSrc.matchAll(/'orb:[a-z0-9-]+'/g)].map((m) => m[0].slice(1, -1)))]
  const handlers = {
    'orb:expand': () => ({ expanded: true, horizontal: 'left', vertical: 'up', strip: 0 }),
    'orb:is-focused': () => false,
    'orb:read-clipboard': () => '',
    'orb:tcc-status': () => ({ ok: false }),
    'orb:window-maximize': () => ({ ok: true, maximized: false }),
    'orb:usage': () => null,
    'orb:staff-state': () => ({ ok: true, parsed: { groups: [], projects: [], projectsError: '', sessionsError: '', generatedAt: Date.now() } }),
  }
  for (const ch of channels) {
    try { ipcMain.handle(ch, handlers[ch] ?? (() => undefined)) } catch { /* channel already registered */ }
    ipcMain.on(ch, () => {})
  }
  const win = new BrowserWindow({
    width: 460,
    height: 760,
    show: true,
    title: 'composer-probe (devtools)',
    webPreferences: {
      preload: path.join(REPO, 'dist', 'helper', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  win.webContents.setBackgroundThrottling(false)
  await win.loadFile(path.join(REPO, 'dist', 'helper', 'assets', 'floating.html'))
  await new Promise((r) => setTimeout(r, 2600))
  // Same host event the real app sends for "send to agent": expands + pins + focuses the prompt.
  win.webContents.send('orb:attach', '渲染探针')
  await new Promise((r) => setTimeout(r, 1200))
  await win.webContents.executeJavaScript(`(() => { const d = document.getElementById('selection-chip-dismiss'); if (d) d.click(); return true })()`)
  await new Promise((r) => setTimeout(r, 300))

  const longLines = []
  for (let i = 1; i <= 10; i += 1) {
    longLines.push(`第${i}行：这是模拟微信批量语音连续听写落进浮窗输入框的较长文本，用来验证多行输入不会把输入框挤小、也不会让语音按钮变大。`)
  }
  const longText = longLines.join('\n')

  async function setPrompt(text) {
    await win.webContents.executeJavaScript(`((text) => {
      const p = document.getElementById('prompt')
      p.focus()
      p.textContent = text
      p.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }))
      return true
    })(${JSON.stringify(text)})`)
    await new Promise((r) => setTimeout(r, 450))
  }
  async function capture(name) {
    const image = await win.webContents.capturePage()
    fs.writeFileSync(path.join(OUT, name), image.toPNG())
  }

  await setPrompt('')
  const empty = await win.webContents.executeJavaScript(METRICS)
  await capture('empty.png')

  await setPrompt(longText)
  const long = await win.webContents.executeJavaScript(METRICS)
  await capture('long.png')

  const near = (a, b, tolerance = 1) => Math.abs(a - b) <= tolerance
  const checks = {
    promptVisible: Boolean(empty.prompt && empty.prompt.width > 0 && empty.prompt.height > 0),
    composerGrowsForLongText: Boolean(long.composer && empty.composer && long.composer.height > empty.composer.height + 5),
    voiceButtonSizeStable: Boolean(empty.voice && long.voice && near(empty.voice.width, long.voice.width) && near(empty.voice.height, long.voice.height)),
    voiceChatButtonSizeStable: Boolean(empty.voiceChat && long.voiceChat && near(empty.voiceChat.width, long.voiceChat.width) && near(empty.voiceChat.height, long.voiceChat.height)),
    buttonsDoNotGrow: Boolean(long.voice && long.voiceChat && long.voice.width <= 74 && long.voiceChat.height <= 74),
    promptPaddingStable: Boolean(empty.prompt && long.prompt && near(empty.prompt.paddingLeft, long.prompt.paddingLeft, 1) && near(empty.prompt.paddingRight, long.prompt.paddingRight, 1)),
    promptContentNotSqueezed: Boolean(empty.prompt && long.prompt && long.prompt.contentWidth >= empty.prompt.contentWidth - 24),
  }
  const layoutOk = Object.values(checks).every(Boolean)
  const report = {
    generatedAt: new Date().toISOString(),
    window: { width: 460, height: 760 },
    longTextLength: longText.length,
    empty, long, checks, layoutOk,
    summary: {
      empty: { composer: empty.composer?.height, prompt: empty.prompt?.height, promptContentWidth: empty.prompt?.contentWidth, paddingLeft: empty.prompt?.paddingLeft, voice: empty.voice?.width, voiceChat: empty.voiceChat?.width, voiceSize: empty.vars?.voiceSize },
      long: { composer: long.composer?.height, prompt: long.prompt?.height, promptContentWidth: long.prompt?.contentWidth, paddingLeft: long.prompt?.paddingLeft, voice: long.voice?.width, voiceChat: long.voiceChat?.width, voiceSize: long.vars?.voiceSize },
    },
  }
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ layoutOk, checks, summary: report.summary }, null, 2))
  app.exit(layoutOk ? 0 : 1)
}

if (process.versions.electron) {
  runAsElectronMain().catch((error) => {
    try { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'probe-error.txt'), String(error && error.stack || error)) } catch {}
    console.error(error)
    process.exit(1)
  })
} else {
  launchWithElectron()
}
