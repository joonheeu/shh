// 아이콘을 다시 만들 때만 쓴다: pnpm electron scripts/icons.cjs
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const mic = '<rect x="9" y="3" width="6" height="11" rx="3" fill="C"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'
const tray = {
  on: ['#ffffff', mic],
  off: ['#f8c33c', mic + '<path d="M3 3l18 18" stroke="#0008" stroke-width="5"/><path d="M3 3l18 18"/>'],
  paused: ['#9aa4ab', mic],
  alert: ['#ff6b61', '<path d="M12 4 2.8 20h18.4z" fill="C"/><path d="M12 10v4M12 17v.01" stroke="#fff"/>'],
}
const svg = ([color, body], px) => `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${body.replaceAll('"C"', `"${color}"`)}</svg>`
const font = path.join(__dirname, '../app/ui/fonts/PretendardVariable.woff2')
const logo = `<style>@font-face{font-family:P;src:url(data:font/woff2;base64,${fs.readFileSync(font, 'base64')});font-weight:100 900}</style><div style="width:512px;height:512px;border-radius:112px;background:#1b1e21;color:#f8c33c;font:800 340px/500px P;text-align:center">쉿</div>`

app.whenReady().then(async () => {
  const jobs = [['icon', 512, logo], ...Object.entries(tray).flatMap(([k, v]) => [[`tray-${k}`, 16, svg(v, 16)], [`tray-${k}@2x`, 32, svg(v, 32)]])]
  for (const [name, px, html] of jobs) {
    const w = new BrowserWindow({ width: px, height: px, useContentSize: true, show: false, frame: false, transparent: true, webPreferences: { offscreen: { deviceScaleFactor: 1 } } })
    const page = path.join(app.getPath('temp'), 'shh-icon.html')
    fs.writeFileSync(page, `<meta charset=utf-8><style>body{margin:0;overflow:hidden}svg{display:block}</style>${html}`)
    await w.loadFile(page)
    await w.webContents.executeJavaScript('document.fonts.ready.then(() => new Promise(requestAnimationFrame))')
    await new Promise((r) => setTimeout(r, 300))
    fs.writeFileSync(path.join(__dirname, `../assets/${name}.png`), (await w.webContents.capturePage()).resize({ width: px, height: px }).toPNG())
    w.destroy()
  }
  app.exit(0)
})
app.on('window-all-closed', () => {})
