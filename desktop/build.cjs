'use strict'

const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const { build, Platform, Arch } = require('electron-builder')
const pkg = require('./package.json')

const root = path.resolve(__dirname, '..')
const workdir = path.join(__dirname, '.work')
const release = path.join(__dirname, 'release')
const token = process.argv[2]
const checkMac = token === 'check-mac-bridge'
const win = token === 'windows'
const args = process.argv.slice(3)
const arches = args.length ? args : (win ? ['x64'] : ['arm64', 'x64'])
const appFiles = ['main.cjs', 'music-services.cjs', 'music-catalog.cjs', 'music-drop.cjs', 'numark-library.cjs', 'console-access.cjs', 'music-hls.cjs', 'music-preload.cjs', 'apple-search.cjs', 'Vela-LICENSE.txt', 'bridge.cjs', 'policy.cjs', 'preload.cjs', 'caption.css', 'ny27.cjs', 'ny27-now-playing.cjs', 'ny27-admin-vault.cjs', 'ny27-admin-access.cjs', 'ny27-orders.cjs', 'ny27-queue-events.cjs', 'ny27-publisher-key.cjs',
  'studio-account.cjs', 'studio-account-crypto.cjs', 'studio-account-document.cjs', 'studio-account-remote.cjs',
  'studio-account-ssh.cjs', 'studio-account-store.cjs', 'studio-account-seal.cjs', 'studio-account-plays.cjs', 'studio-panel-share.cjs', 'studio-stage-light.cjs']

function command(binary, a, cwd, env = {}) {
  const npmOnWindows = binary === 'npm' && process.platform === 'win32'
  // Only the two fixed npm commands below pass through cmd.exe. No path or
  // user argument is interpolated into the shell; cwd is a separate parameter.
  const name = npmOnWindows ? (process.env.ComSpec || 'cmd.exe') : binary
  const argv = npmOnWindows ? ['/d', '/c', 'npm.cmd', ...a] : a
  const result = cp.spawnSync(name, argv, { cwd, env: { ...process.env, ...env },
    stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(binary + ' returned ' + result.status)
}

// A running Studio locks its own portable file; the new one then takes a name
// with its version instead of waiting for the old window to close.
function artifactBase(folder, name, version) {
  const file = path.join(folder, name + '.exe')
  if (!win || !fs.existsSync(file)) return name
  try { fs.closeSync(fs.openSync(file, 'r+')); return name } catch { return name + '-v' + version }
}

function copySource(source, dest, filter) {
  fs.cpSync(source, dest, { recursive: true, filter: (p) => {
    if (fs.lstatSync(p).isSymbolicLink()) throw Error('Unexpected linked build input: ' + p)
    return !filter || filter(p)
  } })
}

function buildWebAndSnapshot(temp) {
  const web = path.join(temp, 'web')
  const go = path.join(temp, 'go')
  fs.mkdirSync(web, { recursive: true })
  fs.mkdirSync(go)
  for (const f of ['src', 'public', 'index.html', 'vite.config.ts',
    'tsconfig.json', 'tsconfig.app.json', 'tsconfig.node.json', 'package.json', 'package-lock.json']) {
    const input = path.join(root, 'web', f)
    if (f === 'public' && !fs.existsSync(input)) continue
    copySource(input, path.join(web, f))
  }
  copySource(path.join(root, 'cmd', 'ozl-dmx-studio'), path.join(go, 'cmd', 'ozl-dmx-studio'))
  const internal = path.join(root, 'internal')
  copySource(internal, path.join(go, 'internal'), p => p !== path.join(internal, 'webassets', 'dist'))
  for (const f of ['go.mod', 'go.sum']) {
    if (fs.existsSync(path.join(root, f))) copySource(path.join(root, f), path.join(go, f))
  }
  command('npm', ['ci', '--include=dev', '--no-audit', '--no-fund'], web)
  command('npm', ['run', 'build'], web)
  if (!fs.statSync(path.join(web, 'dist', 'index.html')).isFile()) throw Error('Missing Vue index')
  copySource(path.join(web, 'dist'), path.join(go, 'internal', 'webassets', 'dist'))
  const main = fs.readFileSync(path.join(go, 'cmd', 'ozl-dmx-studio', 'main.go'), 'utf8')
  const version = /^const version = "(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)"/m.exec(main)?.[1]
  if (!version || !main.includes('flag.Bool("desktop-lifetime"')) throw Error('Unsupported bridge source')
  return { go, version }
}

async function run() {
  if (!['windows', 'macos', 'check-mac-bridge'].includes(token) ||
      arches.some(a => !['x64', 'arm64'].includes(a))) throw Error('Usage: node build.cjs windows|macos|check-mac-bridge [x64] [arm64]')
  if (!checkMac && (win ? process.platform !== 'win32' : process.platform !== 'darwin')) {
    throw Error(win ? 'Build Windows packages on Windows.' : 'Build signed .app and .dmg packages on macOS.')
  }
  fs.mkdirSync(workdir, { recursive: true })
  const temp = fs.mkdtempSync(path.join(workdir, 'build-'))
  try {
    const { go, version } = buildWebAndSnapshot(temp)
    const staged = path.join(temp, 'app')
    fs.mkdirSync(staged)
    for (const f of appFiles) copySource(path.join(__dirname, f), path.join(staged, f))
    fs.writeFileSync(path.join(staged, 'package.json'), JSON.stringify({
      name: pkg.name, version, productName: pkg.productName, description: pkg.description,
      author: pkg.author, main: pkg.main, private: true,
    }))
    for (const arch of new Set(arches)) {
      const target = win ? 'windows' : 'macos'
      const folder = path.join(temp, target + '-' + arch)
      const out = path.join(release, target + '-' + arch)
      fs.mkdirSync(folder)
      const binaryName = win ? 'bridge.exe' : 'bridge'
      const binary = path.join(folder, binaryName)
      command('go', ['build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', binary, './cmd/ozl-dmx-studio'],
        go, { CGO_ENABLED: '0', GOOS: win ? 'windows' : 'darwin', GOARCH: arch === 'x64' ? 'amd64' : arch })
      const media = win ? [] : [require('./mac-ffmpeg.cjs').stage(arch, folder)]
      if (checkMac) {
        console.log('Verified Darwin Go build for ' + arch + ', ' + fs.statSync(binary).size + ' bytes')
        continue
      }
      if (!win) fs.chmodSync(binary, 0o755)
      const a = arch === 'x64' ? Arch.x64 : Arch.arm64
      const platform = win ? Platform.WINDOWS : Platform.MAC
      const projectDir = __dirname
      const targets = platform.createTarget(win ? ['portable'] : ['dmg'], a)
      const artifacts = await build({ targets, projectDir, publish: 'never', config: {
        appId: 'studio.ozl.dmx', productName: pkg.productName,
        electronVersion: pkg.devDependencies.electron,
        directories: { app: staged, output: out },
        files: ['**/*'], asar: true, npmRebuild: false,
        extraResources: [...media, { from: binary, to: 'bridge/' + binaryName },
          { from: path.join(root, 'profiles'), to: 'bridge/profiles', filter: ['*.json'] }],
        electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: false,
          enableNodeCliInspectArguments: false, onlyLoadAppFromAsar: true,
          enableEmbeddedAsarIntegrityValidation: true },
        artifactName: artifactBase(out, 'ozl.dmx.studio-' + (win ? 'Windows-' : 'macOS-') + arch, version) + '.${ext}',
        win: { target: 'portable', signExecutable: false, icon: path.join(__dirname, 'assets', 'icon.ico') },
        // Local builds are explicitly ad-hoc signed; no Developer ID is assumed,
        // no Apple credentials are read and no notarization/publishing is attempted.
        mac: { target: 'dmg', category: 'public.app-category.music', identity: '-',
          icon: path.join(__dirname, 'assets', 'icon.png'),
          hardenedRuntime: false, notarize: false, binaries: ['Contents/Resources/bridge/bridge', 'Contents/Resources/ffmpeg/ffmpeg'] },
        publish: null,
      } })
      console.log('Desktop ' + version + ' ' + target + '-' + arch + ':\n' + artifacts.join('\n'))
    }
  } finally {
    // Delete only our unique, real staging child. Never clean the source/project.
    const actual = fs.realpathSync(temp)
    if (path.dirname(actual) !== fs.realpathSync(workdir) || !path.basename(actual).startsWith('build-')) {
      throw Error('Unexpected staging directory: ' + actual)
    }
    fs.rmSync(actual, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
  }
}

run().catch(e => { console.error(e.message || e); process.exitCode = 1 })
