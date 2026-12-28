import { $, el, icon, micSelect, monitorMap } from './parts.js'

const BEFORE = 8 // 이만큼은 보호 없이 녹음해 차이를 보여 준다
const AFTER = 8
const LOUD = 0.02
let state, thumbs = {}

function draw(s) {
  state = s
  monitorMap($('#map'), { displays: s.displays, broadcast: s.broadcast, thumbs, width: 512, height: 176, label: '방송에 나가는 모니터' })
  micSelect($('#mic'), s)
  $('#single').hidden = s.displays.length > 1
  $('#next').disabled = !s.broadcast || !s.mic || !s.mics.some((m) => m.id === s.mic.id)
  if (rec) marks.push({ at: performance.now() - t0, muted: s.muted })
}

// ── 소리 확인 ──

let rec, input, ctx, level, clicks, raf, t0 = 0, keys = 0, peaks = [], marks = [], guardAt = null, audio, stopTimer

/** 마이크를 여는 데 1초 넘게 걸리기도 해서 치기 전에 미리 연다. */
const prepare = () => (input ??= openMic())

async function openMic() {
  ctx = new AudioContext()
  let stream
  if (state.sim) {
    // 개발용: 친 만큼 딸깍 소리를 만들고, 가짜 마이크가 꺼지면 소리도 끊는다.
    const out = ctx.createMediaStreamDestination()
    clicks = ctx.createGain()
    clicks.connect(out)
    stream = out.stream
  } else {
    const open = (deviceId) => navigator.mediaDevices.getUserMedia({ audio: { deviceId, echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
    // 장치 이름은 한 번 허락받은 뒤에야 읽을 수 있다.
    const first = await open()
    const device = (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'audioinput' && !['default', 'communications'].includes(d.deviceId) && d.label.startsWith(state.mic.name))
    first.getTracks().forEach((t) => t.stop())
    if (!device) throw new Error('마이크를 찾지 못함')
    stream = await open({ exact: device.deviceId })
  }
  level = ctx.createAnalyser()
  level.fftSize = 2048
  ctx.createMediaStreamSource(stream).connect(level)
  // 소리 처리가 실제로 돌기 시작한 뒤에 넘겨야 처음 친 소리를 놓치지 않는다.
  await ctx.resume()
  return stream
}

function closeMic() {
  input?.then((stream) => stream.getTracks().forEach((t) => t.stop())).catch(() => {})
  input = null
  ctx?.close()
  ctx = null
}

function begin(stream) {
  rec = new MediaRecorder(stream)
  const chunks = []
  rec.ondataavailable = (e) => chunks.push(e.data)
  rec.onstop = () => {
    audio = new Audio(URL.createObjectURL(new Blob(chunks, { type: 'audio/webm' })))
    audio.onended = () => playing(false)
    $('#play').disabled = false
  }
  peaks = []; marks = [{ at: 0, muted: state.muted }]; keys = 0; guardAt = null
  rec.start()
  t0 = performance.now()
  loop()
}

function loop() {
  const buf = new Float32Array(level.fftSize)
  level.getFloatTimeDomainData(buf)
  peaks.push({ at: performance.now() - t0, v: buf.reduce((m, v) => Math.max(m, Math.abs(v)), 0) })
  paint()
  raf = requestAnimationFrame(loop)
}

const mutedAt = (t) => marks.findLast((m) => m.at <= t)?.muted

function paint(head) {
  const cv = $('#cv'), r = devicePixelRatio, w = cv.clientWidth, h = cv.clientHeight
  if (cv.width !== w * r) { cv.width = w * r; cv.height = h * r }
  const x = cv.getContext('2d')
  const css = getComputedStyle(cv)
  const color = (n) => css.getPropertyValue(n)
  x.setTransform(r, 0, 0, r, 0, 0)
  x.clearRect(0, 0, w, h)
  const end = peaks.at(-1)?.at ?? 0
  const span = rec ? Math.max(5000, end) : end || 1
  const X = (t) => (t / span) * w
  marks.forEach((m, i) => {
    if (!m.muted) return
    const to = marks[i + 1]?.at ?? end
    x.fillStyle = color('--quiet')
    x.fillRect(X(m.at), 0, Math.max(1, X(to) - X(m.at)), h)
  })
  const step = 5, mid = h / 2 + 8
  const cols = new Map()
  for (const p of peaks) { const c = Math.floor(X(p.at) / step); if (p.v >= (cols.get(c)?.v ?? 0)) cols.set(c, p) }
  for (let c = 0; c < w / step; c++) {
    const p = cols.get(c)
    const H = Math.max(3, Math.min(1, (p?.v ?? 0) * 1.6) * (h - 56))
    x.fillStyle = !p ? '#3a3b40' : mutedAt(p.at) ? color('--on-quiet') : p.v < LOUD ? '#77787e' : '#ffffff'
    x.beginPath()
    x.roundRect(c * step + 1, mid - H / 2, 3, H, 1.5)
    x.fill()
  }
  x.font = '600 12px Pretendard'
  const m = marks.find((m) => m.muted)
  x.fillStyle = color('--stage-ink-2')
  if (!m || X(m.at) > 76) x.fillText(peaks.length ? '보호 전' : '치면 여기에 소리가 나타납니다', 24, 20)
  if (m) { x.fillStyle = color('--on-quiet'); x.fillText('마이크 꺼짐', X(m.at) + 10, 20) }
  if (head != null) { x.fillStyle = m && head >= m.at && mutedAt(head) ? color('--on-quiet') : '#ffffff'; x.fillRect(X(head), 0, 2, h) }
}

function say(name, title, detail, bad) {
  const box = $('#result')
  box.className = bad ? 'bad' : 'enter'
  box.replaceChildren(el('span', { html: icon(name) }), el('div', {}, el('b', { textContent: title }), el('p', { class: 'sub', textContent: detail })))
}

function finish() {
  if (!rec) return
  cancelAnimationFrame(raf)
  rec.stop()
  rec = null
  shh.do('test', false)
  const during = peaks.filter((p) => mutedAt(p.at) && mutedAt(p.at - 120))
  const before = peaks.filter((p) => p.at < guardAt)
  const top = (list) => list.reduce((m, p) => Math.max(m, p.v), 0)
  paint()
  if (!during.length) say('alert', '마이크가 꺼지지 않았습니다', '이전으로 돌아가 방송 프로그램에서 쓰는 마이크를 골랐는지 확인하세요.', true)
  else if (top(during) > LOUD) say('alert', '마이크를 껐는데도 소리가 들어왔습니다', '다른 마이크를 고르거나, 마이크 전용 프로그램이 따로 있는지 확인하세요.', true)
  else if (top(before) < LOUD) say('alert', '보호 전에도 소리가 거의 없었습니다', '방송 프로그램에서 쓰는 마이크가 아닐 수 있습니다. 이전으로 돌아가 확인하세요.', true)
  else say('off', '마이크가 꺼진 뒤에는 소리가 들어오지 않았습니다', '치는 동안에는 목소리도 끊깁니다. 치기 시작한 첫 소리는 새어 나갈 수 있습니다.')
}

function reset() {
  clearTimeout(stopTimer)
  cancelAnimationFrame(raf)
  if (rec) { rec.onstop = null; rec.stop(); rec = null }
  shh.do('test', false)
  playing(false)
  audio = null
  peaks = []; marks = []
  $('#play').disabled = true
  $('#try').value = ''
  $('#result').className = ''
  $('#result').replaceChildren(el('p', { class: 'sub', textContent: '녹음한 소리는 이 창을 닫으면 지워집니다.' }))
  paint()
}

const SKIP = new Set(['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'Escape', 'CapsLock', 'HangulMode', 'HanjaMode'])
let opening = false
$('#try').onkeydown = async (e) => {
  if (SKIP.has(e.key) || e.ctrlKey || e.metaKey || e.repeat) return
  if (!rec) {
    if (opening) return
    if (audio) reset()
    opening = true
    try {
      begin(await prepare())
    } catch {
      closeMic()
      return say('alert', '이 마이크의 소리를 들을 수 없습니다', '확인을 건너뛰고 시작할 수 있습니다. Windows 설정에서 마이크 접근이 켜져 있는지도 확인하세요.', true)
    } finally {
      opening = false
    }
  }
  keys++
  if (clicks) click()
  if (keys === BEFORE) {
    guardAt = performance.now() - t0
    shh.do('test', true)
  }
  if (state.sim) shh.do('sim-key')
  clearTimeout(stopTimer)
  // 멈춘 뒤 마이크가 다시 켜지는 것까지 담고 끝낸다.
  if (keys >= BEFORE + AFTER) stopTimer = setTimeout(finish, 1300)
}

function click() {
  const n = ctx.sampleRate * 0.04, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0)
  const a = 0.3 + Math.random() * 0.3
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * a * Math.exp(-i / (n * 0.15))
  const s = ctx.createBufferSource()
  s.buffer = b
  clicks.gain.value = state.muted ? 0 : 1
  s.connect(clicks)
  s.start()
}

function playing(on) {
  const b = $('#play')
  b.innerHTML = icon(on ? 'stop' : 'play')
  b.ariaLabel = on ? '멈추기' : '녹음한 소리 듣기'
  if (!on) { audio?.pause(); if (peaks.length) paint() }
}
$('#play').onclick = () => {
  if (!audio.paused) return playing(false)
  audio.currentTime = 0
  audio.play()
  playing(true)
  const step = () => { if (!audio || audio.paused) return; paint(audio.currentTime * 1000); requestAnimationFrame(step) }
  requestAnimationFrame(step)
}

const show = (a, b) => { $(a).hidden = true; $(b).hidden = false; $(b).className = 'enter' }
$('#next').onclick = () => { show('#s1', '#s2'); reset(); prepare().catch(() => {}); $('#try').focus() }
$('#back').onclick = () => { reset(); closeMic(); show('#s2', '#s1'); $('#next').focus() }
$('#start').onclick = () => { reset(); closeMic(); shh.do('start') }
playing(false)

shh.onState(draw)
draw(await shh.do('state'))
shh.do('thumbs').then((t) => { thumbs = t; draw(state) })
