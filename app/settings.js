import fs from 'node:fs'

const DEFAULTS = { ready: false, broadcast: null, mic: null, exempt: [], voiceFirst: false, autoUpdate: true, hotkey: 'Control+Alt+K', offers: 0 }

const text = (v) => typeof v === 'string' && v.length <= 512
const VALID = {
  ready: (v) => typeof v === 'boolean',
  broadcast: (v) => v === null || (typeof v?.id === 'string' && typeof v.rect === 'object'),
  mic: (v) => v === null || (text(v?.id) && text(v.name)),
  exempt: (v) => Array.isArray(v) && v.every((w) => text(w?.exe) && text(w.title)),
  voiceFirst: (v) => typeof v === 'boolean',
  autoUpdate: (v) => typeof v === 'boolean',
  hotkey: (v) => v === null || (text(v) && /^((Control|Alt|Shift)\+)+[A-Z0-9]+$/i.test(v)),
  offers: Number.isInteger,
}

export function openSettings(file) {
  let saved = {}
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8')) ?? {}
  } catch {}
  // 손상된 값은 그 항목만 기본값으로 되돌린다.
  const data = Object.fromEntries(Object.entries(DEFAULTS).map(([k, d]) => [k, k in saved && VALID[k](saved[k]) ? saved[k] : d]))
  return {
    data,
    set(patch) {
      for (const [k, v] of Object.entries(patch)) if (!VALID[k]?.(v)) throw new TypeError(`잘못된 설정: ${k}`)
      Object.assign(data, patch)
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2))
      fs.renameSync(`${file}.tmp`, file)
    },
  }
}
