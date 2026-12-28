// 보조 프로그램이 죽거나 멈춰도 마이크가 살아나는지, 가짜 마이크로 실제 프로세스를 죽여 확인한다.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'

const exe = path.resolve('helper/target/debug/shh-guard')
const skip = process.platform === 'win32' && '가짜 장치는 Windows 빌드에 없다'

function start(dir) {
  const world = path.join(dir, 'mic.json'), journal = path.join(dir, 'muted.json')
  if (!fs.existsSync(world)) fs.writeFileSync(world, JSON.stringify({ mics: [{ id: 'm', name: 'mic', muted: false }] }))
  const child = spawn(exe, ['--journal', journal], { env: { ...process.env, SHH_SIM: world }, stdio: ['pipe', 'ignore', 'inherit'] })
  const send = (m) => child.stdin.write(JSON.stringify(m) + '\n')
  const side = { x: 100, y: 0, w: 100, h: 100 }
  send({ t: 'config', mic: 'm', broadcast: { x: 0, y: 0, w: 100, h: 100 } })
  send({ t: 'sim', do: 'window', win: { id: 1, exe: 'a', title: 't', rect: side, monitor: side } })
  return { child, send, journal, muted: () => JSON.parse(fs.readFileSync(world)).mics[0].muted }
}

async function until(check, ms, what) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (check()) return
  assert.fail(what)
}

async function typing(h) {
  await wait(150)
  h.send({ t: 'sim', do: 'key' })
  await until(h.muted, 1000, '마이크가 꺼지지 않았다')
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'shh-'))

test('앱이 닫히면 바로 되살리고 끝난다', { skip }, async () => {
  const h = start(tmp())
  await typing(h)
  h.child.stdin.end()
  await until(() => !h.muted(), 500, '되살리지 못했다')
  await until(() => h.child.exitCode === 0, 1000, '끝나지 않았다')
})

test('보조 프로그램이 강제로 죽으면 감시자가 되살린다', { skip }, async () => {
  const h = start(tmp())
  await typing(h)
  h.child.kill('SIGKILL')
  await until(() => !h.muted(), 500, '되살리지 못했다')
  await until(() => !fs.existsSync(h.journal), 500, '기록이 남았다')
})

test('보조 프로그램이 멈추면 감시자가 되살린다', { skip }, async () => {
  const h = start(tmp())
  await typing(h)
  h.child.kill('SIGSTOP')
  await until(() => !h.muted(), 4000, '되살리지 못했다')
  h.child.kill('SIGKILL')
})

test('모두 강제로 꺼져도 다음 실행 때 되살린다', { skip }, async () => {
  const dir = tmp()
  fs.writeFileSync(path.join(dir, 'mic.json'), JSON.stringify({ mics: [{ id: 'm', name: 'mic', muted: true }] }))
  fs.writeFileSync(path.join(dir, 'muted.json'), '["m"]')
  const h = start(dir)
  await until(() => !h.muted(), 1000, '되살리지 못했다')
  h.child.stdin.end()
})

test('사용자가 꺼 둔 마이크는 앱이 닫혀도 그대로 둔다', { skip }, async () => {
  const dir = tmp()
  fs.writeFileSync(path.join(dir, 'mic.json'), JSON.stringify({ mics: [{ id: 'm', name: 'mic', muted: true }] }))
  const h = start(dir)
  await wait(150)
  h.send({ t: 'sim', do: 'key' })
  await wait(1000)
  h.child.stdin.end()
  await wait(300)
  assert.equal(h.muted(), true)
})
