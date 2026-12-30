const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { app, BrowserWindow } = require('electron')

const root = join(__dirname, '..')
const ring = (r, width, color, dash = '') =>
  `<circle cx="256" cy="256" r="${r}" fill="none" stroke="${color}" stroke-width="${width}" stroke-dasharray="${dash}" transform="rotate(-60 256 256)"/>`
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${body}</svg>`

const large = svg(`
  <defs>
    <radialGradient id="bg"><stop offset="0" stop-color="#0d3a66"/><stop offset="1" stop-color="#030a15"/></radialGradient>
    <radialGradient id="core"><stop offset="0" stop-color="#fff"/><stop offset=".35" stop-color="#7fe6ff"/><stop offset="1" stop-color="#2f7dff" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  ${ring(188, 14, '#58dcff', '300 94')}${ring(144, 7, '#2f7dff', '200 26')}
  <circle cx="256" cy="256" r="118" fill="url(#core)"/>`)
// The tray draws this at 16 to 32 pixels, so it is only two bold shapes.
const small = (color, muted) =>
  svg(`${ring(206, 60, color, '340 91')}<circle cx="256" cy="256" r="92" fill="${color}"/>${
    muted ? '<path d="M70 442 442 70" stroke="#02060d" stroke-width="120"/><path d="M70 442 442 70" stroke="#e9b16a" stroke-width="56" stroke-linecap="round"/>' : ''
  }`)

async function draw(window, markup, size, file) {
  const png = await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const image = new Image()
    image.onerror = () => reject(new Error('bad svg'))
    image.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = ${size}
      canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size})
      resolve(canvas.toDataURL('image/png').split(',')[1])
    }
    image.src = 'data:image/svg+xml,' + encodeURIComponent(${JSON.stringify(markup)})
  })`)
  writeFileSync(join(root, file), Buffer.from(png, 'base64'))
}

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false })
  await window.loadURL('data:text/html,')
  await draw(window, large, 512, 'build/icon.png')
  await draw(window, large, 256, 'resources/icon.png')
  for (const [name, color, muted] of [['tray', '#58dcff', false], ['tray-muted', '#8ba9bd', true]]) {
    await draw(window, small(color, muted), 16, `resources/${name}.png`)
    await draw(window, small(color, muted), 32, `resources/${name}@2x.png`)
  }
  app.quit()
})
