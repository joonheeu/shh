export const $ = (s, el = document) => el.querySelector(s)

const PATHS = {
  on: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  off: '<path d="M9 9v2a3 3 0 0 0 4.5 2.6M15 10V6a3 3 0 0 0-5.7-1.3M5 11a7 7 0 0 0 11 5.7M19 11a7 7 0 0 1-.6 2.8M12 18v3M4 4l16 16"/>',
  alert: '<path d="M12 4 2.8 20h18.4zM12 10v4M12 17v.01"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  play: '<path d="M8 5l11 7-11 7z"/>',
  stop: '<path d="M7 7h10v10H7z"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
}

export const icon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`

/** 글자는 언제나 textContent로 넣는다. 창 제목에는 무엇이든 들어올 수 있다. */
export function el(tag, props = {}, ...kids) {
  const { class: cls, html, attr, ...rest } = props
  const node = Object.assign(document.createElement(tag), rest)
  if (cls) node.className = cls
  if (html) node.innerHTML = html
  for (const [k, v] of Object.entries(attr ?? {})) node.setAttribute(k, v)
  node.append(...kids)
  return node
}

export function monitorMap(box, { displays, broadcast, thumbs = {}, width, height, label }) {
  const key = JSON.stringify([displays, broadcast, Object.keys(thumbs)])
  if (box.dataset.key === key) return
  const focused = box.contains(document.activeElement)
  box.dataset.key = key
  box.className = 'map'
  box.setAttribute('role', 'radiogroup')
  box.setAttribute('aria-label', label)
  const x0 = Math.min(...displays.map((d) => d.rect.x))
  const y0 = Math.min(...displays.map((d) => d.rect.y))
  const w = Math.max(...displays.map((d) => d.rect.x + d.rect.w)) - x0
  const h = Math.max(...displays.map((d) => d.rect.y + d.rect.h)) - y0
  const gap = 12
  const k = Math.min(width / w, height / h)
  box.style.cssText = `width:${w * k}px;height:${h * k}px`
  box.replaceChildren(
    ...displays.map((d) => {
      const on = d.id === broadcast
      const cap = on
        ? el('span', { class: 'cap', html: '<span class="dot"></span><span>방송</span>' })
        : broadcast
          ? el('span', { class: 'cap mute', html: `${icon('off')}<span>치면 꺼짐</span>` })
          : el('span', { class: 'cap', textContent: d.name })
      const scr = el('span', { class: 'scr' }, cap)
      if (thumbs[d.id]) {
        scr.classList.add('pic')
        scr.style.backgroundImage = `url("${thumbs[d.id]}")`
      }
      const input = el('input', { type: 'radio', name: 'monitor', checked: on, onchange: () => shh.do('monitor', d.id), attr: { 'aria-label': `${d.name}${d.label ? `, ${d.label}` : ''}` } })
      const node = el('label', { title: d.label || d.name }, input, scr)
      node.style.cssText = `left:${(d.rect.x - x0) * k + gap / 2}px;top:${(d.rect.y - y0) * k + gap / 2}px;width:${d.rect.w * k - gap}px;height:${d.rect.h * k - gap}px`
      return node
    }),
  )
  if (focused) $('input:checked', box)?.focus()
}

export function micSelect(select, { mics, mic }) {
  const list = mic && !mics.some((m) => m.id === mic.id) ? [{ ...mic, name: `${mic.name} (연결 안 됨)` }, ...mics] : mics
  const key = JSON.stringify([list, mic?.id])
  if (select.dataset.key === key) return
  select.dataset.key = key
  select.disabled = !list.length
  // 이름이 길면 한 줄로 줄여 보여 주려고 고른 값을 담는 요소를 직접 둔다.
  const shown = el('button', {}, document.createElement('selectedcontent'))
  select.replaceChildren(shown, ...(list.length ? list : [{ id: '', name: '연결된 마이크 없음' }]).map((m) => el('option', { value: m.id, textContent: m.name })))
  select.value = mic?.id ?? ''
  select.title = mic?.name ?? ''
  select.onchange = () => shh.do('mic', select.value)
}
