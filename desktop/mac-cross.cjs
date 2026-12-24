'use strict'

// Builds Engine Studio for macOS on Windows and, with an SSH name, installs it:
//   node mac-cross.cjs [arm64|x64] [ssh-name] [--restart] [--working]
// It builds the last commit, so unfinished work never reaches the other Mac;
// --working takes the files as they are now.
// build.cjs makes the .dmg on a Mac; this needs no developer tools there. The
// app is signed ad-hoc on the target Mac, as Apple Silicon wants a signature.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const { createHash } = require('node:crypto')

const root = path.resolve(__dirname, '..')
const args = process.argv.slice(2)
const flags = ['--restart', '--working']
const restart = args.includes('--restart')
const working = args.includes('--working')
const arch = args.find(a => ['arm64', 'x64'].includes(a)) || 'arm64'
const mac = args.find(a => !['arm64', 'x64', ...flags].includes(a))
if (mac && !/^[\w][\w.@-]*$/.test(mac)) throw Error('Unexpected SSH name')
const bundle = 'Engine Studio.app'
const windows = process.platform === 'win32'
// Windows' own tar reads drive letters; Git's, earlier in PATH, does not.
if (windows) process.env.PATH = path.join(process.env.SystemRoot, 'System32') + ';' + process.env.PATH
const ssh = windows ? path.join(process.env.SystemRoot, 'System32', 'OpenSSH', 'ssh.exe') : 'ssh'

function run(file, argv, options = {}) {
  const done = cp.spawnSync(file, argv, { stdio: 'inherit', windowsHide: true, ...options })
  if (done.error) throw done.error
  if (done.status !== 0) throw Error(path.basename(file) + ' returned ' + done.status)
}

// The one list of the app's files stays in build.cjs.
function appFiles(desktop) {
  const list = /const appFiles = (\[[^\]]+\])/.exec(fs.readFileSync(path.join(desktop, 'build.cjs'), 'utf8'))?.[1]
  const files = list && require('node:vm').runInNewContext(list)
  if (!files?.includes('main.cjs')) throw Error('No app file list in build.cjs')
  return files
}

// The source to build: the last commit unpacked beside our own packages.
function source(temp) {
  if (working) return root
  const tree = path.join(temp, 'tree')
  fs.mkdirSync(tree)
  const archive = path.join(temp, 'tree.tar')
  run('git', ['archive', '--format=tar', '-o', archive, 'HEAD', 'cmd', 'internal', 'profiles', 'web', 'desktop', 'go.mod', 'go.sum'], { cwd: root })
  run('tar', ['-xf', archive, '-C', tree])
  fs.symlinkSync(path.join(root, 'web', 'node_modules'), path.join(tree, 'web', 'node_modules'), 'junction')
  return tree
}

async function buildApp(temp) {
  const src = source(temp)
  const desktop = path.join(src, 'desktop')
  const pkg = JSON.parse(fs.readFileSync(path.join(desktop, 'package.json'), 'utf8'))
  const version = /^const version = "([\w.+-]+)"/m.exec(fs.readFileSync(path.join(src, 'cmd/ozl-dmx-studio/main.go'), 'utf8'))?.[1]
  if (!version) throw Error('No bridge version')
  const go = path.join(temp, 'go')
  const dist = path.join(src, 'internal', 'webassets', 'dist')
  for (const part of ['cmd/ozl-dmx-studio', 'internal', 'go.mod', 'go.sum']) {
    const from = path.join(src, part)
    if (fs.existsSync(from)) fs.cpSync(from, path.join(go, part), { recursive: true, filter: p => p !== dist })
  }
  const web = path.join(src, 'web')
  run(process.execPath, [path.join(web, 'node_modules/vue-tsc/bin/vue-tsc.js'), '-b'], { cwd: web })
  run(process.execPath, [path.join(web, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn', '--emptyOutDir',
    '--outDir', path.join(go, 'internal/webassets/dist')], { cwd: web })
  const bridge = path.join(temp, 'bridge')
  run('go', ['build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', bridge, './cmd/ozl-dmx-studio'],
    { cwd: go, env: { ...process.env, CGO_ENABLED: '0', GOOS: 'darwin', GOARCH: arch === 'x64' ? 'amd64' : arch } })

  const staged = path.join(temp, 'app')
  fs.mkdirSync(staged)
  for (const f of appFiles(desktop)) fs.copyFileSync(path.join(desktop, f), path.join(staged, f))
  fs.writeFileSync(path.join(staged, 'package.json'), JSON.stringify({ name: pkg.name, version, productName: pkg.productName,
    description: pkg.description, author: pkg.author, main: pkg.main, private: true }))
  const asar = await import('@electron/asar')
  const packed = path.join(temp, 'app.asar')
  await asar.createPackage(staged, packed)
  const asarHash = createHash('sha256').update(asar.getRawHeader(packed).headerString).digest('hex')

  const { downloadArtifact } = await import('@electron/get')
  const electron = await downloadArtifact({ version: pkg.devDependencies.electron, artifactName: 'electron', platform: 'darwin', arch })
  // The same switches as build.cjs, set in the framework before it is packed.
  const inside = 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework'
  const framework = path.join(temp, 'framework')
  const { flipFuses, FuseVersion, FuseV1Options: F } = await import('@electron/fuses')
  fs.writeFileSync(framework, cp.execFileSync('python', ['-I', '-c',
    'import sys,zipfile;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))',
    electron, 'Electron.app/' + inside], { maxBuffer: 1 << 30 }))
  await flipFuses(framework, { version: FuseVersion.V1, [F.RunAsNode]: false, [F.EnableNodeOptionsEnvironmentVariable]: false,
    [F.EnableNodeCliInspectArguments]: false, [F.OnlyLoadAppFromAsar]: true, [F.EnableEmbeddedAsarIntegrityValidation]: true })

  const ffmpeg = require('./mac-ffmpeg.cjs').stage(arch, temp).from
  const profiles = path.join(src, 'profiles')
  const out = path.join(__dirname, 'release', 'macos-' + arch)
  fs.mkdirSync(out, { recursive: true })
  const output = path.join(out, 'EngineStudio-macOS-' + arch + '-v' + version + '.tar.gz')
  const plan = path.join(temp, 'plan.json')
  fs.writeFileSync(plan, JSON.stringify({ bundle, name: pkg.productName, title: 'Engine Studio', id: 'studio.ozl.dmx', version,
    time: Math.floor(Date.now() / 1000), electron, framework, asarHash, output, icon: path.join(desktop, 'assets', 'icon.png'),
    files: [{ from: packed, to: 'app.asar' }, { from: bridge, to: 'bridge/bridge', run: true },
      ...fs.readdirSync(profiles).filter(f => f.endsWith('.json')).map(f => ({ from: path.join(profiles, f), to: 'bridge/profiles/' + f })),
      ...fs.readdirSync(ffmpeg).map(f => ({ from: path.join(ffmpeg, f), to: 'ffmpeg/' + f, run: f === 'ffmpeg' }))] }))
  run('python', ['-I', path.join(__dirname, 'mac-pack.py'), plan])
  console.log('Built ' + output + ', ' + Math.round(fs.statSync(output).size / 1048576) + ' MB')
  return { output, version }
}

// On the Mac: unpack beside the app, sign, check, then swap. A running Studio
// is never closed unless --restart says so. The last version stays for a return.
function install({ output, version }) {
  const script = `set -e
app="/Applications/${bundle}"; old="$HOME/Library/Application Support/Engine Studio previous"
work=$(mktemp -d /Applications/.engine-studio.XXXXXX); trap 'rm -rf "$work"' EXIT
tar -xzf - -C "$work"; new="$work/${bundle}"
codesign --force --deep --sign - "$new" 2>/dev/null
codesign --verify --deep --strict "$new"
running() { pgrep -f "^$app/Contents/MacOS/" >/dev/null; }
if running; then
  [ "${restart ? 1 : 0}" = 1 ] || { echo "Studio is open on this Mac. Close it, or add --restart."; exit 3; }
  pkill -TERM -f "^$app/Contents/MacOS/"; for i in 1 2 3 4 5 6 7 8 9 10; do running || break; sleep 1; done
  running && { echo "Studio did not close, nothing changed."; exit 3; }
fi
if [ -d "$app" ]; then rm -rf "$old"; mkdir -p "$old"; mv "$app" "$old/"; fi
mv "$new" "$app"
echo "Installed $(defaults read "$app/Contents/Info" CFBundleShortVersionString)"
[ "${restart ? 1 : 0}" = 1 ] && open "$app" || true
`
  console.log('Sending ' + version + ' to ' + mac)
  const file = fs.openSync(output, 'r')
  try {
    run(ssh, ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', mac,
      "/bin/bash -c \"$(echo " + Buffer.from(script).toString('base64') + ' | base64 -d)"'], { stdio: [file, 'inherit', 'inherit'] })
  } finally { fs.closeSync(file) }
}

async function main() {
  const work = path.join(__dirname, '.work')
  fs.mkdirSync(work, { recursive: true })
  const temp = fs.mkdtempSync(path.join(work, 'mac-'))
  try {
    const built = await buildApp(temp)
    if (mac) install(built)
  } finally {
    // The link goes first, so clearing the folder cannot reach the packages.
    const link = path.join(temp, 'tree', 'web', 'node_modules')
    if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(link)
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
  }
}
main().catch(e => { console.error(e.message || e); process.exitCode = 1 })
