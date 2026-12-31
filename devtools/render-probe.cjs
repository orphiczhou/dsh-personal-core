// Render probe for the orb staff "项目" pane (verification tool, run on demand).
//
// Purpose: reproduce, in the orb's own Electron runtime, what the real floating
// window renders — WITHOUT the CDP 9223 debug hook (forbidden by AGENTS.md) and
// without touching the running DSH/orb. It loads the REAL floating.html +
// shell.js + preload.cjs from dist/helper/assets, stubs only the host-side IPC
// handlers (every channel the preload exposes), feeds the staff snapshot built
// from the REAL $DSH_HOME/personal-core/projects.json (falls back to synthetic
// levels when the file is absent), then dumps the rendered DOM with computed
// styles and screenshots to tmp/render-probe/.
//
// Usage:
//   node devtools/render-probe.cjs
//   set DSH_ORB_ELECTRON=C:\...\electron.exe   (override the orb runtime path)
//   set DSH_PROBE_OUT=tmp/render-probe         (override output dir)
//
// Not part of `npm run selfcheck` (it spawns Electron); run it manually when a
// "真实浮窗看不见 X" report needs a real-render check. Keep the 9223 rule: this
// probe never opens a debug port.
const path = require('node:path')
const fs = require('node:fs')

const REPO = path.resolve(__dirname, '..')
const OUT = process.env.DSH_PROBE_OUT
  ? path.resolve(REPO, process.env.DSH_PROBE_OUT)
  : path.join(REPO, 'tmp', 'render-probe')
const ELECTRON = process.env.DSH_ORB_ELECTRON
  ?? 'C:\\Users\\sir_c\\.dsh\\dsh-orb\\electron-runtime\\electron.exe'
const DSH_HOME = process.env.DSH_HOME ?? 'C:\\Users\\sir_c\\.dsh'
const PROJECTS_JSON = path.join(DSH_HOME, 'personal-core', 'projects.json')

function launchWithElectron() {
  const { spawn } = require('node:child_process')
  const userData = path.join(OUT, 'userdata')
  fs.mkdirSync(userData, { recursive: true })
  const child = spawn(ELECTRON, ['--user-data-dir=' + userData, __filename], { stdio: ['ignore', 'pipe', 'pipe'] })
  let err = ''
  child.stderr.on('data', (d) => { err += d.toString(); process.stderr.write('probe: ' + d) })
  const code = new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill(); resolve('timeout-90s') }, 90000)
    child.on('exit', (c) => { clearTimeout(timer); resolve(c) })
  })
  return code.then((c) => {
    if (c !== 0) console.error('render-probe exit=' + c + (err ? '' : ' (no stderr)'))
    process.exitCode = c === 0 ? 0 : 1
  })
}

/** Build the staff snapshot projects exactly like dist/host parseProjectsFile. */
async function buildRealProjects() {
  const view = await import('file:///' + path.join(REPO, 'lib', 'project-activity-view.js').replace(/\\/g, '/'))
  const text = fs.readFileSync(PROJECTS_JSON, 'utf8')
  const parsed = JSON.parse(text)
  const items = []
  for (const entry of parsed.projects) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    if (typeof entry.id !== 'string' || typeof entry.path !== 'string') continue
    const activity = view.normalizeStaffProjectActivity(entry.activity)
    items.push({
      id: entry.id,
      path: entry.path,
      title: typeof entry.title === 'string' && entry.title !== '' ? entry.title : entry.id,
      status: typeof entry.status === 'string' && entry.status !== '' ? entry.status : 'unknown',
      ...(activity !== null ? { activity } : {}),
    })
  }
  return items
}

function syntheticProjects() {
  const now = Date.now()
  const iso = (ms) => new Date(now - ms).toISOString()
  return [
    { id: 'p_active', path: 'D:\\Codes\\active', title: 'A·正在活跃项目', status: 'active', activity: { last_activity_at: iso(60 * 1000), scanned_at: iso(30 * 1000) } },
    { id: 'p_recent', path: 'D:\\Codes\\recent', title: 'R·近期活跃项目', status: 'active', activity: { last_activity_at: iso(30 * 60 * 1000), scanned_at: iso(30 * 1000) } },
    { id: 'p_idle', path: 'D:\\Codes\\idle', title: 'I·较早项目', status: 'paused', activity: { last_activity_at: iso(3 * 60 * 60 * 1000), scanned_at: iso(30 * 1000) } },
    { id: 'p_none', path: 'D:\\Codes\\none', title: 'N·暂无活动项目', status: 'done', activity: { last_activity_at: null, scanned_at: iso(30 * 1000) } },
    { id: 'p_legacy', path: 'D:\\Codes\\legacy', title: 'L·旧数据项目', status: 'active' },
  ]
}

async function runAsElectronMain() {
  const { app, BrowserWindow, ipcMain } = require('electron')
  const logs = []
  const log = (line) => { logs.push(line) }
  await app.whenReady()
  // The probe swaps windows between scenes; keep the app alive while none exist.
  app.on('window-all-closed', () => {})
  fs.mkdirSync(OUT, { recursive: true })

  let realProjects = []
  let hasReal = false
  try { realProjects = await buildRealProjects(); hasReal = realProjects.length > 0 } catch (e) { log('real projects unavailable: ' + e.message) }
  let currentSnapshot = {
    groups: [], projects: hasReal ? realProjects : syntheticProjects(),
    projectsError: '', sessionsError: '', generatedAt: Date.now(),
  }

  // Stub every channel the REAL preload exposes so the page boots like production.
  const preloadSrc = fs.readFileSync(path.join(REPO, 'dist', 'helper', 'preload.cjs'), 'utf8')
  const channels = [...new Set([...preloadSrc.matchAll(/'orb:[a-z0-9-]+'/g)].map((m) => m[0].slice(1, -1)))]
  const handlers = {
    'orb:staff-state': () => ({ ok: true, parsed: currentSnapshot }),
    'orb:expand': () => ({ expanded: true, horizontal: 'left', vertical: 'up', docked: undefined, strip: 0 }),
    'orb:unsnap': () => ({ ok: true }),
    'orb:sync-strip': () => ({ strip: 0 }),
    'orb:is-focused': () => false,
    'orb:window-maximize': () => ({ ok: true, maximized: false }),
    'orb:menu': () => null,
    'orb:usage': () => null,
    'orb:new-in-workspace': () => ({ ok: true, sessionId: 'probe-session' }),
    'orb:read-clipboard': () => '',
    'orb:tcc-status': () => ({ ok: false }),
    'orb:tcc-open': () => undefined,
    'orb:drag-end': () => ({ ok: true }),
  }
  for (const ch of channels) {
    try { ipcMain.handle(ch, handlers[ch] ?? (() => undefined)) } catch (e) { log('handle-fail ' + ch + ': ' + e.message) }
    ipcMain.on(ch, () => {})
  }
  log('stubbed channels: ' + channels.length)

  let win = null
  const makeWindow = () => new BrowserWindow({
    width: 360,
    height: 460,
    x: 80,
    y: 80,
    show: true,
    title: 'render-probe (devtools)',
    webPreferences: {
      preload: path.join(REPO, 'dist', 'helper', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  async function scene(label) {
    if (win !== null) { try { win.destroy() } catch {} win = null }
    win = makeWindow()
    win.webContents.setBackgroundThrottling(false)
    win.webContents.on('console-message', (_event, level, message) => { if (level >= 2) log('console[' + level + ']: ' + message) })
    win.webContents.on('render-process-gone', (_event, details) => log('gone: ' + JSON.stringify(details)))
    win.webContents.on('did-fail-load', (_event, code, desc, url) => log('fail-load: ' + code + ' ' + desc + ' ' + url))
    await win.loadFile(path.join(REPO, 'dist', 'helper', 'assets', 'floating.html'), { search: 'selftest=staff' })
    await new Promise((r) => setTimeout(r, 2600))
    // Expand through the host event the page already handles (onAttach → showWorkPanel).
    win.webContents.send('orb:attach', '渲染探针')
    await new Promise((r) => setTimeout(r, 1200))
    const report = await win.webContents.executeJavaScript(dumpScript)
    fs.writeFileSync(path.join(OUT, 'report-' + label + '.json'), JSON.stringify(report, null, 2))
    log('scene ' + label + ': rows=' + report.rowCount + ' legend=' + report.legend.length)
    await capture(label)
    return report
  }

  const dumpScript = `(() => {
    const rows = Array.from(document.querySelectorAll('.staff-project'))
    const legend = Array.from(document.querySelectorAll('.staff-legend-item'))
    const rowInfo = (item) => {
      const dot = item.querySelector('.staff-activity-dot')
      const badge = item.querySelector('.staff-activity-badge')
      const time = item.querySelector('.staff-project-activity-time')
      const status = item.querySelector('.staff-project-status')
      const cs = dot ? getComputedStyle(dot) : null
      const bs = badge ? getComputedStyle(badge) : null
      return {
        title: (item.querySelector('.staff-row-title') || {}).textContent,
        level: item.dataset.activity,
        dot: cs ? { bg: cs.backgroundColor, w: cs.width, h: cs.height, display: cs.display, radius: cs.borderRadius } : null,
        badge: bs ? { text: badge.textContent, color: bs.color, display: bs.display } : null,
        time: time ? { text: time.textContent, color: getComputedStyle(time).color } : null,
        status: status ? { text: status.textContent, display: getComputedStyle(status).display } : null,
      }
    }
    return {
      bodyClass: document.body.className,
      panelHidden: document.getElementById('panel').hidden,
      sidebarHidden: document.getElementById('sidebar').hidden,
      drawerHidden: document.getElementById('staff-drawer').hidden,
      legend: legend.map((el) => ({ level: el.dataset.activity, text: el.textContent, dotBg: getComputedStyle(el.querySelector('.staff-activity-dot')).backgroundColor })),
      rowCount: rows.length,
      rows: rows.slice(0, 8).map(rowInfo),
      lastRows: rows.slice(-3).map(rowInfo),
    }
  })()`

  async function capture(label) {
    try {
      const image = await win.webContents.capturePage()
      fs.writeFileSync(path.join(OUT, 'shot-' + label + '.png'), image.toPNG())
      log('screenshot ' + label + ': ' + image.getSize().width + 'x' + image.getSize().height)
    } catch (e) { log('capture-fail ' + label + ': ' + e.message) }
  }

  const scenes = []
  if (hasReal) scenes.push(['real', currentSnapshot])
  scenes.push(['synthetic', { groups: [], projects: syntheticProjects(), projectsError: '', sessionsError: '', generatedAt: Date.now() }])
  for (const [label, snapshot] of scenes) {
    currentSnapshot = snapshot
    await scene(label)
  }
  fs.writeFileSync(path.join(OUT, 'probe-log.txt'), logs.join('\n'))
  app.exit(0)
}

if (process.versions.electron) {
  runAsElectronMain().catch((e) => {
    try { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'probe-error.txt'), String((e && e.stack) || e)) } catch {}
    process.exit(1)
  })
} else {
  launchWithElectron().catch((e) => { console.error(String((e && e.stack) || e)); process.exitCode = 1 })
}
