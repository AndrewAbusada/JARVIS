// Builds the small Windows helper with the C# compiler that is part of Windows.
// Usage: node scripts/build-hands.mjs [--with-test-window]
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const net = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET\\Framework64\\v4.0.30319')
const wpf = ['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase'].map((name) => `/r:${join(net, 'WPF', `${name}.dll`)}`)

function compile(source, output, references) {
  execFileSync(join(net, 'csc.exe'), ['/nologo', '/optimize+', '/platform:x64', '/target:winexe', `/out:${output}`, ...references, source], { stdio: 'inherit' })
  console.log(`Built ${output}`)
}

compile('native\\Hands.cs', 'resources\\jarvis-hands.exe', ['/r:System.Web.Extensions.dll', '/r:Microsoft.CSharp.dll', '/r:System.Core.dll', ...wpf])
if (process.argv.includes('--with-test-window')) {
  mkdirSync('dist', { recursive: true })
  compile('native\\TestWindow.cs', 'dist\\test-window.exe', ['/r:System.Windows.Forms.dll', '/r:System.Drawing.dll'])
}
