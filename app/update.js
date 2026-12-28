// 새 버전을 받아 두었다가 쉿을 끌 때나 사용자가 누를 때만 설치한다. 방송 중에 저절로 다시 시작하지 않는다.

const FIRST = 30_000
const EVERY = 6 * 60 * 60_000

/** updater는 electron-updater의 autoUpdater, auto()는 자동 업데이트 설정값이다. */
export function startUpdates({ updater, auto, onChange }) {
  let state = { phase: 'idle' }
  const set = (next) => onChange((state = next))

  updater.autoDownload = true
  updater.autoInstallOnAppQuit = true
  updater.logger = null
  // 이 도구는 설치마다 다른 식별값을 함께 보낸다. 쓰지 않으므로 모두 같은 값으로 바꾼다.
  updater.requestHeaders = { 'x-user-staging-id': 'none' }

  updater.on('update-not-available', () => set({ phase: 'latest', at: Date.now() }))
  updater.on('update-available', ({ version }) => set({ phase: 'downloading', version, percent: 0 }))
  updater.on('download-progress', ({ percent }) => {
    const whole = Math.floor(percent)
    if (state.phase === 'downloading' && whole !== state.percent) set({ ...state, percent: whole })
  })
  updater.on('update-downloaded', ({ version }) => set({ phase: 'ready', version }))
  // 다 받아 둔 뒤의 오류(임시 파일 정리 등)로 설치할 수 있는 상태를 잃지 않게 한다.
  updater.on('error', () => state.phase !== 'ready' && set({ phase: 'failed' }))

  async function check() {
    // 받는 중이거나 이미 받아 두었으면 다시 시작하지 않는다.
    if (['checking', 'downloading', 'ready'].includes(state.phase)) return
    set({ phase: 'checking' })
    // 실패는 error 이벤트로도 오므로 여기서는 처리되지 않은 오류만 막는다. 받기는 따로 진행된다.
    const result = await updater.checkForUpdates().catch(() => null)
    result?.downloadPromise?.catch(() => {})
  }

  const tick = () => auto() && check()
  const timers = [setTimeout(tick, FIRST), setInterval(tick, EVERY)]
  timers.forEach((t) => t.unref?.())

  return {
    check,
    install: () => state.phase === 'ready' && updater.quitAndInstall(true, true),
    get state() {
      return state
    },
  }
}
