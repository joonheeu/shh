import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { openSettings } from '../app/settings.js'
import { findBroadcast, placeTag, setExempt, shouldOffer, status, windowList } from '../app/state.js'

const mon = (id, x, label = id) => {
  const r = { x, y: 0, w: 1920, h: 1080 }
  return { id, label, dip: r, rect: r, work: { ...r, h: 1040 } }
}
const A = mon('a', 0), B = mon('b', 1920)
const base = { down: false, guard: {}, paused: false, broadcast: A, displays: [A, B], mics: [{ id: 'm' }] }
const code = (over) => status({ ...base, ...over }).code

test('방송 모니터가 사라지면 다른 모니터를 멋대로 고르지 않는다', () => {
  const saved = { id: 'a', label: 'a', rect: A.rect }
  assert.equal(findBroadcast(saved, [A, B]), A)
  assert.equal(findBroadcast(saved, [B, mon('c', 0, 'x')]), null)
  assert.equal(findBroadcast({ ...saved, id: '예전 id' }, [A, B]), A)
  assert.equal(findBroadcast(saved, [B]), B)
  assert.equal(findBroadcast(null, [A, B]), null)
})

test('위험한 상태를 먼저 알린다', () => {
  assert.equal(code({}), 'on')
  assert.equal(code({ guard: null }), 'starting')
  assert.equal(code({ paused: true, guard: { problem: 'unmute-failed' } }), 'unmute-failed')
  assert.equal(code({ down: true, guard: { problem: 'mic-missing' } }), 'down')
  assert.equal(code({ mics: [], guard: { problem: 'mic-missing' } }), 'no-device')
  assert.equal(code({ broadcast: null }), 'monitor-missing')
  assert.equal(code({ guard: { userMuted: true } }), 'user-muted')
  assert.equal(code({ displays: [A] }), 'single')
  assert.equal(code({ paused: true, guard: { muted: true } }), 'muted')
})

test('표시는 방송 모니터에 뜨지 않는다', () => {
  const size = { w: 120, h: 28 }
  const at = (win, over) => placeTag({ win, size, displays: [A, B], broadcast: A, ...over })
  assert.deepEqual(at({ x: 2000, y: 200, w: 400, h: 600 }), { x: 2140, y: 168 })
  assert.equal(at({ x: 1920, y: 0, w: 1920, h: 1040 }).y, 4)
  assert.ok(at({ x: 100, y: 100, w: 400, h: 400 }).x >= 1920)
  assert.equal(placeTag({ win: A.dip, size, displays: [A], broadcast: A }), null)
  assert.ok(placeTag({ win: A.dip, size, displays: [A], broadcast: A, urgent: true }))
  for (const x of [1700, 3700]) {
    const p = at({ x, y: 300, w: 300, h: 300 })
    assert.ok(p.x >= 1920 && p.x + size.w <= 3840)
  }
})

test('예외는 실행 파일과 제목이 모두 같은 창에만 적용한다', () => {
  const chat = { exe: 'chrome.exe', title: '방송 채팅' }, mail = { exe: 'chrome.exe', title: '메일' }
  const exempt = setExempt(setExempt([], chat, true), chat, true)
  assert.equal(exempt.length, 1)
  assert.deepEqual(windowList([chat, mail], exempt).map((w) => w.guarded), [false, true])
  assert.deepEqual(setExempt(exempt, chat, false), [])
})

test('예외 버튼은 창마다 한 번, 모두 다섯 번까지만 먼저 보인다', () => {
  const w = { exe: 'a', title: 't' }
  assert.ok(shouldOffer(w, 'window', new Set(), 0))
  assert.ok(!shouldOffer(w, 'window', new Set(['a\nt']), 1))
  assert.ok(!shouldOffer(w, 'window', new Set(), 5))
  assert.ok(!shouldOffer(w, 'password', new Set(), 0))
})

test('설정 파일이 깨져도 멀쩡한 항목은 살린다', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shh-')), 's.json')
  fs.writeFileSync(file, '{')
  assert.equal(openSettings(file).data.ready, false)
  fs.writeFileSync(file, JSON.stringify({ ready: true, exempt: '이상함', hotkey: 'A' }))
  const s = openSettings(file)
  assert.deepEqual([s.data.ready, s.data.exempt, s.data.hotkey], [true, [], 'Control+Alt+K'])
  assert.throws(() => s.set({ exempt: 1 }))
  s.set({ voiceFirst: true })
  assert.equal(openSettings(file).data.voiceFirst, true)
})
