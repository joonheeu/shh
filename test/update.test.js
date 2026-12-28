import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { startUpdates } from '../app/update.js'

function setup(t, auto = true) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const updater = Object.assign(new EventEmitter(), { checks: 0, installs: 0 })
  updater.checkForUpdates = async () => void updater.checks++
  updater.quitAndInstall = () => updater.installs++
  return { updater, updates: startUpdates({ updater, auto: () => auto, onChange() {} }) }
}

test('받아 두기만 하고 누르기 전에는 설치하지 않는다', (t) => {
  const { updater, updates } = setup(t)
  t.mock.timers.tick(30_000)
  assert.equal(updater.checks, 1)
  updater.emit('update-available', { version: '0.2.0' })
  updates.install()
  updater.emit('download-progress', { percent: 41.7 })
  assert.deepEqual(updates.state, { phase: 'downloading', version: '0.2.0', percent: 41 })
  updater.emit('update-downloaded', { version: '0.2.0' })
  updater.emit('error', new Error('임시 파일 정리 실패'))
  assert.equal(updates.state.phase, 'ready')
  t.mock.timers.tick(24 * 60 * 60_000)
  assert.equal(updater.checks, 1, '받아 둔 뒤에는 다시 확인하지 않는다')
  assert.equal(updater.installs, 0)
  updates.install()
  assert.equal(updater.installs, 1)
  assert.equal(updater.autoInstallOnAppQuit, true)
})

test('자동 업데이트를 끄면 직접 누를 때만 확인한다', async (t) => {
  const { updater, updates } = setup(t, false)
  t.mock.timers.tick(24 * 60 * 60_000)
  assert.equal(updater.checks, 0)
  await updates.check()
  assert.equal(updater.checks, 1)
})

test('실패해도 다음에 다시 확인한다', async (t) => {
  const { updater, updates } = setup(t)
  updater.checkForUpdates = async () => {
    updater.checks++
    updater.emit('error', new Error('offline'))
    throw new Error('offline')
  }
  await updates.check()
  assert.equal(updates.state.phase, 'failed')
  t.mock.timers.tick(30_000)
  assert.equal(updater.checks, 2)
})
