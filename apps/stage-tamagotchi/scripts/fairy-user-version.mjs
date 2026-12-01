/**
 * FAIRY: starts the user version of the companion. This is the finished build, without the Vite dev server.
 *
 * - When the code changed since the last build, it builds again first (about a minute).
 * - It serves the built pages on http://localhost:5173. That is the address of the developer version, so both
 *   versions share the same saved settings, chats, and characters.
 * - It starts Electron with the built main process. A quit from her menu stops it. After a crash she starts again,
 *   unless she crashed several times in a short time.
 *
 * Run it from the repository root: `node apps/stage-tamagotchi/scripts/fairy-user-version.mjs`.
 * The Lumi shortcut runs it through `start-lumi.vbs`.
 */

import process from 'node:process'

import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoDir = resolve(appDir, '..', '..')
const outDir = join(appDir, 'out')
const rendererDir = join(outDir, 'bundle', 'renderer')
const mainFile = join(outDir, 'bundle', 'main', 'index.mjs')
const stampFile = join(outDir, 'fairy-user-version.json')
const PORT = 5173
/** After this many crashes within the window, she stays off. */
const CRASH_LIMIT = 3
const CRASH_WINDOW_MS = 10 * 60_000
const RESTART_DELAY_MS = 3_000
const RENDERER_URL = `http://localhost:${PORT}/`

function log(message) {
  console.info(`${new Date().toISOString()} [fairy-user-version] ${message}`)
}

function git(...args) {
  return execFileSync('git', args, { cwd: repoDir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
}

/** A fingerprint of the code: the commit plus any changes that are not committed yet. */
function codeVersion() {
  const hash = createHash('sha256')
  hash.update(git('rev-parse', 'HEAD'))
  hash.update(git('diff', 'HEAD', '--', 'apps', 'packages', 'plugins', 'services'))
  for (const file of git('ls-files', '--others', '--exclude-standard', '--', 'apps', 'packages', 'plugins', 'services').split('\n').filter(Boolean)) {
    hash.update(file)
    hash.update(readFileSync(join(repoDir, file)))
  }
  return hash.digest('hex')
}

/** Whether the last build is complete and built from this code. A developer run rebuilds the main process, so that counts as outdated. */
function buildIsCurrent(version) {
  if (!existsSync(stampFile) || !existsSync(mainFile) || !existsSync(join(rendererDir, 'index.html')))
    return false
  const stamp = JSON.parse(readFileSync(stampFile, 'utf8'))
  return stamp.version === version && statSync(mainFile).mtimeMs <= stamp.builtAt
}

function showNotice(text) {
  spawn('powershell', ['-NoProfile', '-Command', `(New-Object -ComObject WScript.Shell).Popup('${text}', 8, 'Lumi', 64)`], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
}

const requireFromApp = createRequire(join(appDir, 'package.json'))

function runStep(command, args, cwd) {
  const child = spawn(command, args, { cwd, stdio: 'inherit', windowsHide: true })
  return new Promise(resolvePromise => child.on('exit', resolvePromise))
}

async function build(version) {
  log('the code changed, building the user version')
  showNotice('Lumi got an update and is installing it. She appears in about a minute.')
  // The app uses the built copies of the shared packages, so a change there needs their build first. Turbo skips the
  // packages that did not change.
  if (await runStep('cmd.exe', ['/d', '/s', '/c', 'pnpm run build:packages'], repoDir) !== 0)
    return false
  const electronVite = join(dirname(requireFromApp.resolve('electron-vite/package.json')), 'bin', 'electron-vite.js')
  if (await runStep(process.execPath, [electronVite, 'build'], appDir) !== 0)
    return false
  writeFileSync(stampFile, JSON.stringify({ version, builtAt: Date.now() }))
  log('build done')
  return true
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.avif': 'image/avif',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
}

let building = false

/**
 * Serves the built pages on localhost only. The server starts before a build, so the port is taken during the
 * update and a second click on the shortcut says that she is already starting.
 */
function serveRenderer() {
  const server = createServer(async (request, response) => {
    if (building) {
      response.writeHead(503).end()
      return
    }
    try {
      const path = decodeURIComponent(new URL(request.url ?? '/', RENDERER_URL).pathname)
      let file = normalize(join(rendererDir, path))
      if (file !== rendererDir && !file.startsWith(rendererDir + sep)) {
        response.writeHead(403).end()
        return
      }
      if ((await stat(file).catch(() => undefined))?.isDirectory())
        file = join(file, 'index.html')
      const body = await readFile(file)
      response.writeHead(200, { 'Content-Type': MIME_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' })
      response.end(body)
    }
    catch {
      response.writeHead(404).end()
    }
  })
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject)
    server.listen(PORT, 'localhost', () => resolvePromise(server))
  })
}

/** Reads keys that were saved in the Windows user environment after Windows started, so no reboot is needed. */
function userEnvironment(names) {
  const values = {}
  for (const name of names) {
    const result = spawnSync('reg', ['query', 'HKCU\\Environment', '/v', name], { encoding: 'utf8', windowsHide: true })
    const match = result.stdout?.match(new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`))
    if (match)
      values[name] = match[1].trim()
  }
  return values
}

function startDeveloperVersion() {
  log('starting the developer version instead')
  const child = spawn('cmd.exe', ['/c', join(repoDir, 'start-fairy.cmd')], { cwd: repoDir, stdio: 'inherit', windowsHide: true })
  child.on('exit', code => process.exit(code ?? 0))
}

async function main() {
  const server = await serveRenderer()
  const version = codeVersion()
  if (!buildIsCurrent(version)) {
    building = true
    const built = await build(version)
    building = false
    if (!built) {
      log('the build failed')
      // The developer version needs the port.
      await new Promise(resolvePromise => server.close(resolvePromise))
      startDeveloperVersion()
      return
    }
  }
  log(`serving the built pages on ${RENDERER_URL}`)

  const electron = requireFromApp('electron')
  const env = {
    ...process.env,
    ...userEnvironment(['FAIRY_TAVILY_API_KEY']),
    ELECTRON_RENDERER_URL: RENDERER_URL,
    NODE_ENV: 'production',
  }
  /** The times of her recent crashes. */
  const crashes = []

  // A quit from her menu ends with exit code 0. Any other end is a crash, and she starts again. Many crashes in a
  // short time stop that, so a broken build does not loop forever.
  function startElectron() {
    const child = spawn(electron, ['.'], { cwd: appDir, stdio: 'inherit', env })
    child.on('exit', (code, signal) => {
      if (code === 0) {
        log('she quit')
        server.close()
        process.exit(0)
      }
      const now = Date.now()
      while (crashes.length && now - crashes[0] > CRASH_WINDOW_MS)
        crashes.shift()
      if (crashes.length >= CRASH_LIMIT) {
        log(`she stopped ${CRASH_LIMIT + 1} times in ${CRASH_WINDOW_MS / 60_000} minutes, so she stays off`)
        showNotice('Lumi stopped working several times. Start her again from the shortcut, and tell Claude if it keeps happening.')
        server.close()
        process.exit(code ?? 1)
      }
      crashes.push(now)
      log(`she stopped unexpectedly (exit code ${code}${signal ? `, ${signal}` : ''}), starting her again`)
      setTimeout(startElectron, RESTART_DELAY_MS)
    })
  }
  startElectron()
}

main().catch((error) => {
  log(`could not start: ${error instanceof Error ? error.stack : String(error)}`)
  process.exit(1)
})
