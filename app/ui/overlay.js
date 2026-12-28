import { $, el, icon } from './parts.js'

const box = $('#tag')
const ICON = { off: 'off', on: 'on', offer: 'on', done: 'on', leak: 'on', alert: 'alert' }
let gone

shh.onTag((tag) => {
  clearTimeout(gone)
  if (!tag) {
    box.classList.add('gone')
    gone = setTimeout(() => { box.hidden = true; shh.do('tag-size', null) }, 100)
    return
  }
  box.hidden = false
  box.className = tag.kind
  box.setAttribute('role', tag.kind === 'alert' ? 'alert' : 'status')
  const act = (name, text, cls = '') => el('button', { type: 'button', class: cls, textContent: text, onclick: () => shh.do(name) })
  const close = el('button', { type: 'button', class: 'x', html: icon('close'), ariaLabel: '닫기', onclick: () => shh.do('tag-close') })
  const mark = el('span', { html: icon(ICON[tag.kind]) })
  mark.style.display = 'flex'
  const text = el('span', { textContent: tag.text })
  if (tag.kind === 'offer') box.replaceChildren(mark, text, act('tag-exempt', '이 창에서는 끄지 않기'), close)
  else if (tag.kind === 'done') box.replaceChildren(mark, text, act('tag-undo', '되돌리기'))
  else if (tag.kind === 'alert') {
    const body = el('div', {}, text, el('p', { textContent: tag.detail }))
    if (tag.action) body.append(act(tag.action, tag.actionLabel, 'act'))
    box.replaceChildren(mark, body, close)
  } else box.replaceChildren(mark, text)
  // 그려지기를 기다리지 않고 바로 크기를 재서 알린다.
  const r = box.getBoundingClientRect()
  shh.do('tag-size', { w: r.width, h: r.height })
})
box.onmouseenter = () => shh.do('tag-hold', true)
box.onmouseleave = () => shh.do('tag-hold', false)
await document.fonts.load('600 13px Pretendard', '마이크')
