const $$ = (s) => [...document.querySelectorAll(s)]
const rect = (el, dh = 0) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height - dh } }

function layout() {
  shh.do('sim-layout', {
    monitors: $$('.mon').map((m) => ({ id: m.id, label: m.dataset.label, rect: rect(m), work: rect(m, 42) })),
    windows: $$('.win').map((w) => ({ id: +w.id, exe: w.dataset.exe, title: w.dataset.title, monitor: w.closest('.mon').id, rect: rect(w) })),
  })
}
addEventListener('resize', layout)
layout()

const SKIP = new Set(['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'Escape', 'CapsLock'])
let muted = false, talking = false, tap = 0
shh.onState((s) => (muted = s.muted))

for (const w of $$('.win')) {
  for (const input of w.querySelectorAll('input')) {
    input.autocomplete = 'off'
    input.onfocus = async () => {
      await shh.do('sim-focus', +w.id)
      shh.do('sim-password', input.type === 'password')
    }
    input.onkeydown = (e) => {
      if (SKIP.has(e.key) || e.metaKey || e.ctrlKey) return
      tap = muted ? 0 : 1
      shh.do('sim-key')
    }
  }
  w.querySelector('form').onsubmit = (e) => {
    e.preventDefault()
    const input = e.target.querySelector('input'), list = w.querySelector('ol')
    if (!list || !input.value.trim()) return
    list.append(Object.assign(document.createElement('li'), { className: 'me', textContent: input.value }))
    if (list.children.length > 6) list.firstChild.remove()
    input.value = ''
  }
}
addEventListener('blur', () => shh.do('sim-focus', null))
addEventListener('focus', () => document.activeElement.onfocus?.())

document.querySelector('#tray').onclick = () => shh.do('sim-panel')
for (const b of $$('[data-do]')) {
  b.onclick = () => {
    if (!b.hasAttribute('aria-pressed')) return shh.do(b.dataset.do)
    const on = b.getAttribute('aria-pressed') !== 'true'
    b.setAttribute('aria-pressed', on)
    if (b.dataset.do === 'sim-talking') talking = on
    shh.do(b.dataset.do, 'invert' in b.dataset ? !on : on)
  }
}

const cv = document.querySelector('#air'), bars = []
let t = 0
setInterval(() => {
  t++
  const voice = talking && Math.sin(t * 0.11) + Math.sin(t * 0.047 + 1) > -0.6 ? 0.18 + 0.42 * Math.abs(Math.sin(t * 0.9) * Math.sin(t * 0.37 + 2)) : 0
  bars.push(muted ? { off: true } : { voice, tap: tap * (0.6 + Math.random() * 0.4) })
  tap = 0
  const w = cv.clientWidth, h = cv.clientHeight, x = cv.getContext('2d')
  if (cv.width !== w) { cv.width = w; cv.height = h }
  x.clearRect(0, 0, w, h)
  while (bars.length > w / 5) bars.shift()
  bars.forEach((b, i) => {
    if (b.off) { x.fillStyle = '#f8c33c'; return x.fillRect(i * 5, 0, 5, h) }
    const bar = (v, c) => { const H = Math.max(2, v * (h - 8)); x.fillStyle = c; x.fillRect(i * 5, (h - H) / 2, 3, H) }
    bar(b.voice, '#8fa8b5')
    if (b.tap) bar(b.tap, '#ff8a5c')
  })
}, 50)
