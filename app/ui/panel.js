import { $, el, icon, micSelect, monitorMap } from './parts.js'

let state, recording = false

function drawStatus({ status: s }) {
  const box = $('#status')
  const key = JSON.stringify(s)
  if (box.dataset.key === key) return
  box.dataset.key = key
  $('#stage').className = `stage ${s.alert ? 'alert' : s.code === 'muted' ? 'quiet' : ''}`
  const name = s.alert ? 'alert' : { muted: 'off', 'user-muted': 'off', paused: 'pause' }[s.code]
  const title = el('b', { html: name ? icon(name) : '' }, s.title)
  box.replaceChildren(title, el('p', { class: 'sub', textContent: s.detail }))
  // 이 화면에서 바로 고를 수 있으므로 '고르기' 단추는 두지 않는다.
  if (s.action && s.action !== 'panel') box.append(el('button', { class: 'btn', textContent: s.actionLabel, onclick: () => shh.do(s.action) }))
}

function drawWindows({ windows }) {
  const list = $('#wins')
  const key = JSON.stringify(windows)
  if (list.dataset.key === key) return
  const at = [...list.querySelectorAll('button')].indexOf(document.activeElement)
  list.dataset.key = key
  list.replaceChildren(
    ...(windows.length
      ? windows.map((w) =>
          el('li', { class: w.guarded ? '' : 'off' }, el('span', { textContent: w.title, title: w.title }), el('button', { class: 'switch', html: '<i></i>', onclick: () => shh.do('guard', { ...w, on: !w.guarded }), attr: { role: 'switch', 'aria-checked': w.guarded, 'aria-label': `${w.title}에서 치면 마이크 끄기` } })),
        )
      : [el('li', { class: 'sub', textContent: '글을 치면 그 창이 여기에 나타납니다.' })]),
  )
  if (at >= 0) list.querySelectorAll('button')[at]?.focus()
}

function drawKey({ hotkey, hotkeyOk }) {
  const b = $('#key')
  b.classList.toggle('rec', recording)
  b.replaceChildren(...(recording ? ['새 단축키 누르기'] : hotkey ? hotkey.replace('Control', 'Ctrl').split('+').map((k) => el('kbd', { textContent: k })) : ['정하기']))
  b.ariaLabel = `지금 창 바로 보호 단축키 ${hotkey ?? '없음'}, 바꾸기`
  const note = $('#keynote')
  note.classList.toggle('bad', !hotkeyOk && !recording)
  note.textContent = recording ? 'Ctrl이나 Alt와 함께. Esc는 취소' : hotkeyOk ? '방송 모니터에서도 작동합니다.' : '다른 앱이 쓰는 단축키입니다.'
}

function draw(s) {
  state = s
  $('#power').setAttribute('aria-checked', !s.paused)
  drawStatus(s)
  monitorMap($('#map'), { displays: s.displays, broadcast: s.broadcast, width: 312, height: 108, label: '방송 모니터' })
  micSelect($('#mic'), s)
  drawWindows(s)
  drawKey(s)
  $('#voice').setAttribute('aria-checked', s.voiceFirst)
  $('#version').textContent = `버전 ${s.version}`
  $('#source').hidden = !s.links.source
  $('#sponsor').hidden = !s.links.sponsor
  $('#links').hidden = !s.links.source && !s.links.sponsor
}

$('#power').onclick = () => shh.do('pause', !state.paused)
$('#voice').onclick = () => shh.do('voice-first', !state.voiceFirst)
$('#quit').onclick = () => shh.do('quit')
$('#source').onclick = () => shh.do('link', 'source')
$('#sponsor').onclick = () => shh.do('link', 'sponsor')
$('#more').insertAdjacentHTML('beforeend', icon('next'))
$('#back').insertAdjacentHTML('afterbegin', icon('back'))

const page = (about) => {
  $('#main').hidden = about
  $('#about').hidden = !about
  $(about ? '#about' : '#main').className = 'enter'
  $(about ? '#back' : '#more').focus()
}
$('#more').onclick = () => page(true)
$('#back').onclick = () => page(false)

function record(on) {
  recording = on
  drawKey(state)
}
$('#key').onclick = () => {
  record(true)
  shh.do('hotkey-record')
}
$('#key').onblur = () => {
  if (!recording) return
  record(false)
  shh.do('hotkey-cancel')
}
addEventListener('keydown', (e) => {
  if (!recording) {
    if (e.key === 'Escape') $('#about').hidden ? window.close() : page(false)
    return
  }
  e.preventDefault()
  if (e.key === 'Escape') return $('#key').onblur()
  const name = e.code.match(/^(?:Key|Digit)([A-Z0-9])$/)?.[1] ?? e.code.match(/^F\d+$/)?.[0]
  if (!name || !(e.ctrlKey || e.altKey)) return
  record(false)
  shh.do('hotkey', [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', name].filter(Boolean).join('+'))
})

new ResizeObserver(() => shh.do('panel-size', $('#page').offsetHeight)).observe($('#page'))
shh.onState(draw)
draw(await shh.do('state'))
