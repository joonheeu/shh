// 화면에 무엇을 보여 줄지 정하는 규칙. Electron을 부르지 않는다.

const same = (a, b) => ['x', 'y', 'w', 'h'].every((k) => a?.[k] === b?.[k])

/** 저장해 둔 방송 모니터를 지금 연결된 모니터에서 찾는다. 확실하지 않으면 고르지 않는다. */
export function findBroadcast(saved, displays) {
  return (
    displays.find((d) => d.id === saved?.id) ??
    displays.find((d) => saved && d.label === saved.label && same(d.rect, saved.rect)) ??
    (displays.length === 1 ? displays[0] : null)
  )
}

const TEXT = {
  down: ['보호가 멈춤', '타건음이 방송에 나갑니다.'],
  'unmute-failed': ['마이크를 다시 켜지 못함', '목소리가 방송에 나가지 않습니다. 계속 다시 시도하고 있습니다.'],
  'no-mic': ['마이크를 고르지 않음', '방송 프로그램에서 쓰는 마이크를 고르세요.'],
  'no-device': ['연결된 마이크가 없음', '마이크를 연결하면 바로 보호합니다.'],
  'mic-missing': ['마이크 연결이 끊김', '다시 연결하면 보호를 이어 갑니다. 다른 마이크를 고를 수도 있습니다.'],
  'mute-failed': ['마이크를 끄지 못함', '타건음이 방송에 나갑니다. 방송 프로그램에서 쓰는 마이크인지 확인하세요.'],
  'monitor-missing': ['방송 모니터를 찾을 수 없음', '방송 모니터를 다시 고를 때까지 보호하지 않습니다.'],
  paused: ['일시 정지', '타건음이 방송에 나갑니다.'],
  'user-muted': ['마이크가 이미 꺼져 있음', '직접 끈 마이크는 쉿이 켜지 않습니다.'],
  muted: ['마이크 꺼짐', '타자를 멈추면 다시 켭니다.'],
  leaking: ['마이크 켜짐', '말하는 중이라 타건음이 방송에 나갑니다.'],
  single: ['단축키와 비밀번호 칸만 보호', '모니터가 하나면 방송에 안 보이는 창을 구분할 수 없습니다.'],
  starting: ['보호를 켜는 중', '아직 마이크를 끄지 않습니다.'],
  on: ['보호 중', '방송 모니터 밖에서 치면 마이크를 끕니다.'],
}

const ACTION = {
  down: ['restart', '다시 시작'],
  'unmute-failed': ['sound-settings', '소리 설정 열기'],
  'mic-missing': ['panel', '마이크 고르기'],
  'no-mic': ['panel', '마이크 고르기'],
  'monitor-missing': ['panel', '모니터 고르기'],
}

export function status({ down, guard, paused, broadcast, displays, mics }) {
  const problem = guard?.problem
  const code =
    (down && 'down') ||
    (!guard && 'starting') ||
    (problem === 'unmute-failed' && problem) ||
    (!mics.length && 'no-device') ||
    problem ||
    (!broadcast && 'monitor-missing') ||
    (guard?.muted && 'muted') ||
    (guard?.leaking && 'leaking') ||
    (paused && 'paused') ||
    (guard?.userMuted && 'user-muted') ||
    (displays.length === 1 && 'single') ||
    'on'
  const alert = ['down', 'unmute-failed', 'no-device', 'no-mic', 'mic-missing', 'mute-failed', 'monitor-missing'].includes(code)
  const [title, detail] = TEXT[code]
  const [action, actionLabel] = ACTION[code] ?? []
  return { code, title, detail, alert, action, actionLabel }
}

const inside = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)))

/**
 * 표시를 띄울 자리. 창 위쪽 바깥에 붙여 대화를 가리지 않는다.
 * 방송 모니터에는 띄우지 않으며, 띄울 모니터가 없으면 null이다.
 * 마이크가 꺼진 채 남는 것 같은 사고(urgent)만 모니터가 하나일 때도 알린다.
 */
export function placeTag({ win, size, displays, broadcast, urgent }) {
  const gap = 4
  const home = win && displays.find((d) => inside(d.dip, win.x + win.w / 2, win.y + win.h / 2))
  if (home && home.id !== broadcast?.id && !urgent) {
    const a = home.work
    const above = win.y - size.h - gap
    return {
      x: Math.round(clamp(win.x + (win.w - size.w) / 2, a.x + gap, a.x + a.w - size.w - gap)),
      y: Math.round(above >= a.y ? above : clamp(win.y + gap, a.y + gap, a.y + a.h - size.h - gap)),
    }
  }
  const side = displays.find((d) => d.id !== broadcast?.id) ?? (urgent ? displays[0] : null)
  if (!side) return null
  const a = side.work
  return { x: Math.round(a.x + (a.w - size.w) / 2), y: Math.round(a.y + 12) }
}

const key = (w) => `${w.exe}\n${w.title}`

/** 최근에 마이크를 끈 창과 끄지 않기로 한 창을 한 목록으로 보여 준다. */
export function windowList(recent, exempt) {
  const off = new Set(exempt.map(key))
  const seen = new Set()
  return [...recent, ...exempt]
    .filter((w) => w.title && !seen.has(key(w)) && seen.add(key(w)))
    .map((w) => ({ exe: w.exe, title: w.title, guarded: !off.has(key(w)) }))
}

export function setExempt(exempt, win, on) {
  const rest = exempt.filter((w) => key(w) !== key(win))
  return on ? [...rest, { exe: win.exe, title: win.title }] : rest
}

/** 예외 버튼은 창마다 한 번, 모두 합쳐 다섯 번까지만 먼저 꺼내 보인다. 그 뒤에는 패널에서 바꾼다. */
export const OFFER_LIMIT = 5
export const shouldOffer = (win, reason, offered, count) =>
  reason === 'window' && !!win?.title && !offered.has(key(win)) && count < OFFER_LIMIT
export const windowKey = key
