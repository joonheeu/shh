import { spawn } from 'node:child_process'
import readline from 'node:readline'

const SILENT = 5000

/** 보조 프로그램을 띄우고, 죽거나 멈추면 다시 띄운다. */
export function startHelper({ exe, args, env, onEvent, onSpawn, onDown }) {
  let child
  let beat = 0
  let exits = []
  let quitting = false
  let lastCheck = Date.now()

  function run() {
    // Node는 부모가 죽으면 자식도 바로 끝낸다. 마이크를 되살릴 틈을 주려고 따로 뗀다.
    child = spawn(exe, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'], detached: true, windowsHide: true })
    const mine = child
    let ended = false
    beat = Date.now()
    const end = () => {
      if (ended) return
      ended = true
      if (quitting) return
      const now = Date.now()
      exits = [...exits.filter((t) => now - t < 30_000), now]
      onEvent({ t: 'gone' })
      if (exits.length > 3) onDown(true)
      else setTimeout(() => !quitting && run(), 500)
    }
    mine.on('error', end)
    mine.on('exit', end)
    mine.stdin.on('error', () => {})
    readline.createInterface({ input: mine.stdout }).on('line', (line) => {
      let event
      try {
        event = JSON.parse(line)
      } catch {
        return
      }
      if (event.t === 'beat') beat = Date.now()
      else onEvent(event)
    })
    // 호출한 쪽이 돌려받은 값을 쓸 수 있게 한 박자 늦춘다.
    queueMicrotask(onSpawn)
  }

  const timer = setInterval(() => {
    const now = Date.now()
    // 절전에서 막 깨어났으면 그동안의 침묵을 고장으로 보지 않는다.
    if (now - lastCheck > 3000) beat = now
    lastCheck = now
    if (now - beat > SILENT && child.exitCode === null) {
      beat = now
      child.kill('SIGKILL')
    }
  }, 1000)

  run()
  return {
    send: (msg) => child.stdin.writable && child.stdin.write(JSON.stringify(msg) + '\n'),
    restart() {
      exits = []
      onDown(false)
      if (child.exitCode !== null || child.signalCode || !child.pid) run()
    },
    get pid() {
      return child.pid
    },
    /** 표준 입력을 닫으면 보조 프로그램이 마이크를 되살리고 스스로 끝난다. */
    stop() {
      quitting = true
      clearInterval(timer)
      return new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode) return resolve()
        child.once('exit', resolve)
        child.stdin.end()
        setTimeout(resolve, 1500)
      })
    },
  }
}
