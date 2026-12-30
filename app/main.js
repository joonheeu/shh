import { app, BrowserWindow, clipboard, Menu, Tray, desktopCapturer, globalShortcut, ipcMain, nativeImage, screen, session, shell } from 'electron'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startHelper } from './helper.js'
import { FEEDBACK_EMAIL, SOURCE_URL, SPONSOR_URL } from './links.js'
import { openSettings } from './settings.js'
import { findBroadcast, placeTag, setExempt, shouldOffer, status, windowKey, windowList } from './state.js'
import { startUpdates } from './update.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const SIM = !app.isPackaged && process.argv.includes('--sim')
const ON_MS = 1200
const OFFER_MS = 6000

if (process.platform !== 'win32' && !SIM) {
  console.error('이 앱은 Windows에서만 작동합니다. 화면은 pnpm dev로 볼 수 있습니다.')
  app.exit(1)
}
// 앱 이름은 임시라 폴더 이름에 쓰지 않는다. 제거 프로그램도 package.json의 name과 같은 이 폴더를 지운다.
app.setPath('userData', SIM ? (process.env.SHH_DATA ?? path.join(app.getPath('temp'), 'shh-dev')) : path.join(app.getPath('appData'), 'shh'))
if (!app.requestSingleInstanceLock()) app.exit(0)

const sim = SIM ? await import('./sim/sim.js') : null

let settings, helper, updates, tray, setup, panel, overlay
let guard = null
let mics = []
let down = false
let paused = false
let hotkeyOk = true
let recent = []
let tag = null
let tagSize = null
let tagTimer
let blurredAt = 0
let dismissed = null
const offered = new Set()

const rect = (r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })

function displays() {
  const list = sim
    ? sim.displays()
    : screen.getAllDisplays().map((d) => ({
        id: String(d.id),
        label: d.label,
        dip: rect(d.bounds),
        work: rect(d.workArea),
        rect: rect(screen.dipToScreenRect(null, d.bounds)),
      }))
  return list.sort((a, b) => a.dip.x - b.dip.x || a.dip.y - b.dip.y).map((d, i) => ({ ...d, name: `모니터 ${i + 1}` }))
}

const broadcast = () => findBroadcast(settings.data.broadcast, displays())

function snapshot() {
  const all = displays()
  const b = broadcast()
  const { mic, exempt, voiceFirst, autoUpdate, hotkey, ready } = settings.data
  return {
    status: status({ down, guard, paused, broadcast: b, displays: all, mics }),
    muted: !!guard?.muted,
    displays: all.map(({ id, name, label, dip }) => ({ id, name, label, rect: dip })),
    broadcast: b?.id ?? null,
    mics,
    mic,
    windows: windowList(recent, exempt),
    paused,
    voiceFirst,
    hotkey,
    hotkeyOk,
    ready,
    sim: SIM,
    version: app.getVersion(),
    update: updates?.state ?? { phase: 'idle' },
    autoUpdate,
    email: FEEDBACK_EMAIL,
    links: { sponsor: !!SPONSOR_URL },
  }
}

function configure() {
  const { mic, exempt, voiceFirst } = settings.data
  helper?.send({ t: 'config', mic: mic?.id ?? null, broadcast: broadcast()?.rect ?? null, exempt, paused: paused || !settings.data.ready, voiceFirst })
}

function refresh() {
  const s = snapshot()
  for (const w of [setup, panel, sim?.window()]) if (w && !w.isDestroyed()) w.webContents.send('state', s)
  // 끄는 중에는 트레이를 먼저 없애고 보조 프로그램을 기다리는데, 그사이에도 소식이 온다.
  if (tray && !tray.isDestroyed()) {
    const icon = s.status.alert ? 'alert' : s.muted ? 'off' : ['paused', 'starting'].includes(s.status.code) ? 'paused' : 'on'
    tray.setImage(trayIcon(icon))
    tray.setToolTip(`쉿 · ${s.status.title}`)
  }
  alertTag(s.status)
}

const icons = {}
const trayIcon = (name) => (icons[name] ??= nativeImage.createFromPath(path.join(here, `../assets/tray-${name}.png`)))

// ── 마이크 표시 ──

function showTag(next, ms) {
  clearTimeout(tagTimer)
  tag = next
  // 크기를 알아야 자리를 정할 수 있어, 화면이 크기를 알려 주면 그때 옮기고 보여 준다.
  overlay.webContents.send('tag', next)
  if (ms) tagTimer = setTimeout(() => showTag(null), ms)
}

function moveTag() {
  if (!tag || !tagSize) return overlay.hide()
  const win = tag.win && !sim ? rect(screen.screenToDipRect(null, { x: tag.win.x, y: tag.win.y, width: tag.win.w, height: tag.win.h })) : tag.win
  const at = placeTag({ win, size: tagSize, displays: displays(), broadcast: broadcast(), urgent: tag.kind === 'alert' })
  if (!at) return overlay.hide()
  overlay.setIgnoreMouseEvents(!tag.clickable)
  overlay.setBounds({ ...at, width: tagSize.w, height: tagSize.h })
  if (!overlay.isVisible()) overlay.showInactive()
}

function alertTag(s) {
  if (!settings.data.ready) return
  if (!s.alert) {
    dismissed = null
    if (tag?.kind === 'alert') showTag(null)
  } else if (dismissed !== s.code && tag?.code !== s.code) {
    showTag({ kind: 'alert', code: s.code, text: s.title, detail: s.detail, action: s.action, actionLabel: s.actionLabel, clickable: true })
  }
}

function onGuard(next) {
  const prev = guard
  guard = next
  // 문제가 풀렸으면 경고부터 걷어야 아래 표시가 묻히지 않는다.
  alertTag(snapshot().status)
  const busy = next.reason !== 'test' && !(tag?.kind === 'alert')
  const win = next.win
  if (busy && next.muted) {
    if (!prev?.muted || tag?.kind !== 'off' || prev.win?.id !== win?.id) showTag({ kind: 'off', text: '마이크 꺼짐', win: win?.rect })
    else if (JSON.stringify(prev.win?.rect) !== JSON.stringify(win?.rect)) {
      tag.win = win?.rect
      moveTag()
    }
    if (win?.title && next.reason === 'window') recent = [win, ...recent.filter((w) => windowKey(w) !== windowKey(win))].slice(0, 6)
  } else if (busy && next.leaking && !prev?.leaking) {
    showTag({ kind: 'leak', text: '타건음 나가는 중', win: win?.rect })
  } else if (busy && prev?.muted && !next.muted) {
    const from = prev.win
    if (shouldOffer(from, prev.reason, offered, settings.data.offers)) {
      offered.add(windowKey(from))
      settings.set({ offers: settings.data.offers + 1 })
      showTag({ kind: 'offer', text: '마이크 켜짐', target: { exe: from.exe, title: from.title }, win: from.rect, clickable: true }, OFFER_MS)
    } else showTag({ kind: 'on', text: '마이크 켜짐', win: from?.rect }, ON_MS)
  } else if (tag?.kind === 'leak' && !next.leaking) showTag(null)
}

// ── 창 ──

function open(page, options) {
  const w = new BrowserWindow({
    show: false,
    title: '쉿',
    ...options,
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
  })
  w.setMenuBarVisibility(false)
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.loadFile(path.join(here, page))
  return w
}

function openSetup() {
  if (setup && !setup.isDestroyed()) return setup.show()
  setup = open('ui/setup.html', { width: 560, height: 480, resizable: false, maximizable: false, fullscreenable: false, backgroundColor: '#111213',
    // 어두운 무대가 창 맨 위까지 이어지게 제목 표시줄을 직접 그린다.
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#111213', symbolColor: '#ffffff', height: 40 }, trafficLightPosition: { x: 490, y: 14 },
  })
  setup.once('ready-to-show', () => setup.show())
  setup.on('blur', () => helper.send({ t: 'test', on: false }))
  setup.on('closed', () => {
    setup = null
    helper.send({ t: 'test', on: false })
    // 설정을 마치지 않으면 보호하지 않으므로, 조용히 남아 켜진 것처럼 보이지 않게 끝낸다.
    if (!settings.data.ready) app.quit()
  })
}

/** 창 이름처럼 사적인 내용이 있어 방송 모니터를 피해서 연다. */
function openPanel() {
  if (!settings.data.ready) return openSetup()
  const all = displays()
  const { work } = all.find((d) => d.id !== broadcast()?.id) ?? all[0]
  const [w, h] = panel.getContentSize()
  const height = Math.min(h, work.h - 24)
  panel.setBounds({ x: work.x + work.w - w - 12, y: work.y + work.h - height - 12, width: w, height })
  panel.show()
  panel.focus()
}

function createWindows() {
  overlay = open('ui/overlay.html', {
    width: 120, height: 32, frame: false, transparent: true, resizable: false, focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true,
  })
  overlay.setAlwaysOnTop(true, 'screen-saver')
  overlay.setIgnoreMouseEvents(true)
  // 방송 프로그램의 화면 캡처에서도 빠지게 한다.
  overlay.setContentProtection(true)
  panel = open('ui/panel.html', { width: 344, height: 560, frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true })
  panel.setContentProtection(true)
  panel.on('blur', () => {
    panel.hide()
    blurredAt = Date.now()
  })
  panel.on('hide', setHotkey)
  panel.on('close', (e) => {
    if (helper && !quitting) {
      e.preventDefault()
      panel.hide()
    }
  })
}

function setHotkey() {
  globalShortcut.unregisterAll()
  const key = settings.data.hotkey
  try {
    hotkeyOk = !key || globalShortcut.register(key, () => helper.send({ t: 'manual' }))
  } catch {
    hotkeyOk = false
  }
}

function setPaused(on) {
  paused = on
  configure()
  refresh()
}

// ── 화면이 부를 수 있는 일 ──

const str = (v) => {
  if (typeof v !== 'string' || v.length > 512) throw new TypeError('잘못된 값')
  return v
}

const actions = {
  state: () => snapshot(),
  monitor(id) {
    const d = displays().find((d) => d.id === str(id))
    if (d) settings.set({ broadcast: { id: d.id, label: d.label, rect: d.rect } })
  },
  mic(id) {
    const m = mics.find((m) => m.id === str(id))
    if (m) settings.set({ mic: { id: m.id, name: m.name } })
  },
  pause: (on) => setPaused(on === true),
  'voice-first': (on) => settings.set({ voiceFirst: on === true }),
  guard({ exe, title, on }) {
    settings.set({ exempt: setExempt(settings.data.exempt, { exe: str(exe), title: str(title) }, on !== true) })
  },
  hotkey(key) {
    settings.set({ hotkey: key === null ? null : str(key) })
    setHotkey()
  },
  /** 새 단축키를 누르는 동안 지금 단축키가 먼저 받지 않게 한다. */
  'hotkey-record': () => globalShortcut.unregisterAll(),
  'hotkey-cancel': () => setHotkey(),
  test: (on) => helper.send({ t: 'test', on: on === true }),
  start() {
    settings.set({ ready: true })
    setup?.close()
    setTimeout(openPanel, 200)
  },
  async thumbs() {
    if (sim) return sim.thumbs()
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 480, height: 300 } })
    return Object.fromEntries(sources.map((s) => [s.display_id, s.thumbnail.toDataURL()]))
  },
  panel: () => openPanel(),
  'panel-size'(h) {
    if (!Number.isFinite(h)) return
    // 아래쪽을 고정하고 위로 늘어난다.
    const { x, y, width, height } = panel.getBounds()
    const next = Math.round(Math.min(Math.max(h, 200), 900))
    panel.setBounds({ x, y: y + height - next, width, height: next })
  },
  'tag-size'(size) {
    tagSize = size && Number.isFinite(size.w) && Number.isFinite(size.h) ? { w: Math.ceil(size.w), h: Math.ceil(size.h) } : null
    moveTag()
  },
  'tag-exempt'() {
    if (tag?.kind !== 'offer') return
    const { target, win } = tag
    actions.guard({ ...target, on: false })
    showTag({ kind: 'done', text: '이제 이 창에서는 끄지 않습니다', target, win, clickable: true }, OFFER_MS)
  },
  'tag-undo'() {
    if (tag?.kind !== 'done') return
    actions.guard({ ...tag.target, on: true })
    showTag(null)
  },
  /** 포인터를 올려 둔 동안에는 사라지지 않는다. */
  'tag-hold'(on) {
    clearTimeout(tagTimer)
    if (!on && (tag?.kind === 'offer' || tag?.kind === 'done')) tagTimer = setTimeout(() => showTag(null), 2000)
  },
  'tag-close'() {
    if (tag?.kind === 'alert') dismissed = tag.code
    showTag(null)
  },
  restart: () => helper.restart(),
  'sound-settings': () => shell.openExternal('ms-settings:sound'),
  'auto-update': (on) => settings.set({ autoUpdate: on === true }),
  'update-check': () => updates?.check(),
  'update-install': () => updates?.install(),
  'copy-email': () => clipboard.writeText(FEEDBACK_EMAIL),
  /** 버전만 미리 적는다. 창 제목이나 설정은 넣지 않으며, 보내기 전에 사용자가 고칠 수 있다. */
  feedback() {
    const body = `\n\n\n쉿 ${app.getVersion()}, Windows ${os.release()}`
    shell.openExternal(`mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent('쉿 의견')}&body=${encodeURIComponent(body)}`)
  },
  link(name) {
    const url = { sponsor: SPONSOR_URL, source: SOURCE_URL, changes: `${SOURCE_URL}/releases` }[name]
    if (url) shell.openExternal(url)
  },
  quit: () => app.quit(),
}

ipcMain.handle('do', async (event, name, arg) => {
  if (!event.senderFrame?.url.startsWith('file://')) throw new Error('허용하지 않은 화면')
  const run = Object.hasOwn(actions, name) ? actions[name] : sim?.actions[name]
  if (!run) throw new Error('없는 동작')
  const result = await run(arg)
  if (!['state', 'thumbs', 'panel-size', 'tag-size', 'tag-hold', 'sim-key'].includes(name)) {
    configure()
    refresh()
  }
  return result
})

// ── 시작과 끝 ──

let quitting = false

app.on('second-instance', () => (settings?.data.ready ? openPanel() : openSetup()))
app.on('window-all-closed', () => {})
app.on('before-quit', (e) => {
  if (quitting) return
  e.preventDefault()
  quitting = true
  globalShortcut.unregisterAll()
  tray?.destroy()
  Promise.resolve(helper?.stop()).then(() => app.exit(0))
})

// 여기서 최상위 await로 기다리면 Electron이 준비를 마치지 못한다.
app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((wc, permission, done, details) =>
    done(permission === 'media' && wc === setup?.webContents && details.mediaTypes?.join() === 'audio'),
  )
  session.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media' && wc === setup?.webContents)

  settings = openSettings(path.join(app.getPath('userData'), 'settings.json'))
  createWindows()
  if (sim) await sim.open({ open, refresh: () => (configure(), refresh()), send: (m) => helper?.send(m), pid: () => helper.pid, openPanel })

  helper = startHelper({
    exe: sim ? sim.helper : path.join(process.resourcesPath, 'shh-guard.exe'),
    args: ['--journal', path.join(app.getPath('userData'), 'muted.json'), '--owner', String(process.pid)],
    env: sim?.env,
    onSpawn: () => {
      down = false
      configure()
    },
    onDown(on) {
      down = on
      refresh()
    },
    onEvent(event) {
      if (event.t === 'gone') {
        guard = null
        if (tag?.kind === 'off') showTag(null)
      }
      if (event.t === 'state') onGuard(event)
      if (event.t === 'mics') {
        mics = event.list
        if (!settings.data.mic && mics.length) {
          const m = mics.find((m) => m.default) ?? mics[0]
          settings.set({ mic: { id: m.id, name: m.name } })
          configure()
        }
      }
      refresh()
    },
  })
  sim?.ready()
  const updater = sim ? sim.updater : (await import('electron-updater')).default.autoUpdater
  updates = startUpdates({ updater, auto: () => settings.data.autoUpdate, onChange: refresh })

  tray = new Tray(trayIcon('on'))
  // 열린 패널은 트레이를 누르는 순간 포커스를 잃고 닫힌다. 바로 다시 열지 않는다.
  tray.on('click', () => Date.now() - blurredAt > 250 && openPanel())
  tray.on('right-click', () =>
    tray.popUpContextMenu(
      Menu.buildFromTemplate([
        { label: '설정 열기', click: openPanel },
        { label: '일시 정지', type: 'checkbox', checked: paused, click: () => setPaused(!paused) },
        { type: 'separator' },
        { label: '쉿 종료', click: () => app.quit() },
      ]),
    ),
  )
  setHotkey()
  for (const e of ['display-added', 'display-removed', 'display-metrics-changed'])
    screen.on(e, () => {
      configure()
      refresh()
    })
  if (!settings.data.ready) openSetup()
  refresh()
})
