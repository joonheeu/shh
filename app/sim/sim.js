// Windows 없이 화면과 흐름을 보는 개발 모드. 창·모니터·마이크만 가짜이고 규칙과 복구는 실제 보조 프로그램이 맡는다.
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { app } from 'electron'

const here = path.dirname(fileURLToPath(import.meta.url))
const MICS = [
  { id: 'sim-main', name: '마이크 (Shure MV7)', muted: false },
  { id: 'sim-cam', name: '마이크(High Definition Audio Device 2- Webcam)', muted: false },
]
const world = path.join(process.env.SHH_DATA ?? os.tmpdir(), 'shh-sim-mic.json')
fs.mkdirSync(path.dirname(world), { recursive: true })
if (!fs.existsSync(world)) fs.writeFileSync(world, JSON.stringify({ mics: MICS }))

export const helper = path.join(here, '../../helper/target/debug/shh-guard')
export const env = { SHH_SIM: world }

let desk, host, layout, focused = null
let single = false

const abs = (r) => {
  const c = desk.getContentBounds()
  return { x: Math.round(c.x + r.x), y: Math.round(c.y + r.y), w: Math.round(r.w), h: Math.round(r.h) }
}

export const window = () => desk

export function displays() {
  if (!layout || desk.isDestroyed()) return []
  return layout.monitors
    .filter((m) => !single || m.id === 'sim-1')
    .map((m) => ({ id: m.id, label: m.label, dip: abs(m.rect), rect: abs(m.rect), work: abs(m.work) }))
}

export async function thumbs() {
  const list = await Promise.all(
    layout.monitors.map(async ({ id, rect: { x, y, w, h } }) => {
      const image = await desk.webContents.capturePage({ x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) })
      return [id, image.resize({ width: 480 }).toDataURL()]
    }),
  )
  return Object.fromEntries(list)
}

function sendWindow() {
  const w = focused && layout?.windows.find((w) => w.id === focused)
  const monitor = w && layout.monitors.find((m) => m.id === w.monitor)
  const win = w ? { id: w.id, exe: w.exe, title: w.title, rect: abs(w.rect), monitor: abs(monitor.rect) } : null
  host.send({ t: 'sim', do: 'window', win })
}

const send = (msg) => host.send({ t: 'sim', ...msg })

// 업데이트도 흉내 낸다. 단추를 켜 두면 새 버전이 있는 것처럼 받는다.
let hasUpdate = false
export const updater = Object.assign(new EventEmitter(), {
  async checkForUpdates() {
    await new Promise((ok) => setTimeout(ok, 600))
    if (!hasUpdate) return updater.emit('update-not-available', {})
    updater.emit('update-available', { version: '0.2.0' })
    for (let percent = 0; percent <= 100; percent += 4) {
      await new Promise((ok) => setTimeout(ok, 60))
      updater.emit('download-progress', { percent })
    }
    updater.emit('update-downloaded', { version: '0.2.0' })
  },
  quitAndInstall: () => app.quit(),
})

export const actions = {
  'sim-update'(on) {
    hasUpdate = on
  },
  'sim-layout'(next) {
    layout = next
    host.refresh()
    sendWindow()
  },
  'sim-focus'(id) {
    focused = id
    sendWindow()
  },
  'sim-key': () => send({ do: 'key' }),
  'sim-password': (on) => send({ do: 'password', on }),
  'sim-plug': (on) => MICS.forEach((m) => send(on ? { do: 'plug', id: m.id, name: m.name } : { do: 'unplug', id: m.id })),
  'sim-user-mute': (on) => send({ do: 'user-mute', id: 'sim-main', on }),
  'sim-stuck': (on) => send({ do: 'stuck', on }),
  'sim-talking': (on) => send({ do: 'talking', on }),
  'sim-single'(on) {
    single = on
  },
  'sim-kill': () => process.kill(host.pid(), 'SIGKILL'),
  'sim-panel': () => host.openPanel(),
}

export async function open(h) {
  host = h
  desk = h.open('sim/desk.html', { width: 1240, height: 720, useContentSize: true, minWidth: 900, minHeight: 640, title: '쉿 개발용 가상 방송 환경' })
  desk.on('move', () => {
    host.refresh()
    sendWindow()
  })
  desk.on('closed', () => process.exit(0))
  await new Promise((ok) => desk.once('ready-to-show', ok))
  desk.showInactive()
  while (!layout) await new Promise((ok) => setTimeout(ok, 30))
}

export const ready = sendWindow
