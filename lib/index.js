/**
 * dsh-sf-theme — host half.
 *
 * Deliberately follows the same stable shape as the shipped endfield theme:
 *   - a prefix route serving the browser half (theme.css / theme.js / splash / assets)
 *   - one `webserver/index-inject` registration adding style + body rows
 *   - an INLINE loader row that appends its own <script src> (a failed script-src
 *     row is fatal to the desktop page; an inline append with onerror swallowed is not)
 *
 * The browser half only remaps --dsw-* tokens and paints two fixed decoration
 * layers. It never inserts nodes into the host's React tree and never touches
 * layout — that is what kept the earlier theme-layer from crashing.
 */

import { createReadStream, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const PACKAGE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const CLIENT_ROOT = join(PACKAGE_ROOT, 'client')
const ROUTE_PREFIX = '/dsh-sf-theme'

/* User-imported wallpaper: kept on disk next to the profile data so it survives
   client restarts (localStorage / IndexedDB are origin-scoped and the dev origin
   can change between launches). */
const DATA_ROOT = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'dsh-sf-theme')
const CUSTOM_WALL_FILE = join(DATA_ROOT, 'custom-wall.bin')
const CUSTOM_WALL_META = join(DATA_ROOT, 'custom-wall.json')
const CUSTOM_WALL_MAX = 200 * 1024 * 1024
/* Sleep mode: the only host-side state this theme owns. The page reads it at
   boot, the crest click writes it, and an agent toggles it over the same route. */
const SLEEP_FILE = join(DATA_ROOT, 'sleep.json')

const CONTENT_TYPES = {
  '.avif': 'image/avif',
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

/** Boot backdrop colour: only on injected layers, prevents the white flash. */
const CRITICAL_CSS = 'html,body{background-color:#040405}'

/** Hide the splash fragment until its driver opens the gate. */
const SPLASH_GATE_STYLE = '<style data-dsh-sf-splash-gate>'
  + 'html:not([data-sf-splash="on"]) .sf-splash{display:none}'
  + '</style>'

/** Windows caption strip adaptation for the full-window splash layer. */
const SPLASH_HOST_CSS = '<style data-dsh-sf-splash-host>'
  + 'html[data-windows-titlebar] .sf-splash .sf-hud{padding-top:var(--dsh-windows-titlebar-height,32px)}'
  + '</style>'

/** Opens the gate for the splash, closes it on done() or if the driver never init's. */
const SPLASH_MARK_ROW = '(function(){try{'
  + 'try{if(window.localStorage&&localStorage.getItem("dsh-sf-theme.sleep")==="1")return}catch(e){}'
  + 'var h=document.documentElement;'
  + 'try{if(matchMedia("(prefers-reduced-motion: reduce)").matches)return}catch(e){}'
  + 'h.setAttribute("data-sf-splash","on");'
  + 'var p=function(){try{h.lang=h.lang}catch(e){}};'
  + 'var shut=function(){h.removeAttribute("data-sf-splash");p()};'
  + 'p();'
  + 'document.addEventListener("dsh:splash:done",shut,{once:true});'
  + 'setTimeout(function(){var el=document.getElementById("sfSplash");if(!el||!el.__sfInit)shut()},1500)'
  + '}catch(e){}})()'

const THEME_SCRIPT = `${ROUTE_PREFIX}/theme.js`
const SPLASH_SCRIPT = `${ROUTE_PREFIX}/splash.js`

/** Generic inline loader: append our own <script src>, swallow load errors. */
function loaderRow(src, tag) {
  return '(function(){try{'
    + 'var d=document.body||document.head||document.documentElement;if(!d)return;'
    + 'if(document.querySelector(\'script[' + tag + ']\'))return;'
    + 'var s=document.createElement("script");s.src="' + src + '";'
    + 's.async=false;s.setAttribute("' + tag + '","1");s.onerror=function(){};'
    + 'd.appendChild(s)'
    + '}catch(e){}})()'
}
const THEME_LOADER_ROW = loaderRow(THEME_SCRIPT, 'data-dsh-sf-theme-js')
const SPLASH_LOADER_ROW = loaderRow(SPLASH_SCRIPT, 'data-dsh-sf-splash-js')

/** The splash fragment: stylesheet + gate + host adaptation + markup in one row. */
function splashRow() {
  const css = readClientFile('splash.css').body.toString('utf8')
  const markup = readClientFile('splash.html').body.toString('utf8')
  return `<style data-dsh-sf-splash>${css}</style>${SPLASH_GATE_STYLE}${SPLASH_HOST_CSS}${markup}`
}

/** mtime-keyed file cache: editing a client file shows up on the next reload. */
const fileCache = new Map()
function readClientFile(relative) {
  const absolute = join(CLIENT_ROOT, relative)
  const stats = statSync(absolute)
  const cached = fileCache.get(absolute)
  if (cached !== undefined && cached.mtimeMs === stats.mtimeMs) return cached
  const entry = { mtimeMs: stats.mtimeMs, body: readFileSync(absolute) }
  fileCache.set(absolute, entry)
  return entry
}

/** Resolve a request path inside client/, refusing anything that escapes it. */
function resolveRelative(requestPath) {
  let decoded
  try { decoded = decodeURIComponent(requestPath) } catch { return null }
  if (decoded.includes('\0')) return null
  const relative = normalize(decoded).replace(/^[/\\]+/u, '')
  if (relative === '' || relative === '.') return null
  if (relative.split(/[/\\]/u).some((segment) => segment === '..')) return null
  const absolute = join(CLIENT_ROOT, relative)
  if (absolute !== CLIENT_ROOT && !absolute.startsWith(CLIENT_ROOT + sep)) return null
  return relative
}

const sameOriginOnly = (request) => {
  const site = request.headers['sec-fetch-site']
  if (typeof site === 'string' && site !== 'same-origin' && site !== 'none') return false
  const origin = request.headers.origin
  if (typeof origin !== 'string' || origin === '') return true
  try {
    const parsed = new URL(origin)
    /* The desktop shell can serve pages under its own dsh-app scheme; only
       ordinary web origins are compared by host. */
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true
    return parsed.host === request.headers.host
  } catch { return false }
}

/* Only image/video uploads are stored; anything else is served as an opaque
   byte stream with nosniff, never as active content in the app origin. */
function safeWallType(type) {
  const value = String(type || '').toLowerCase()
  if (value.startsWith('image/') || value.startsWith('video/')) return value
  return 'application/octet-stream'
}

function readCustomMeta() {
  try { return JSON.parse(readFileSync(CUSTOM_WALL_META, 'utf8')) } catch { return null }
}

/** Sleep state survives host restarts; a missing or broken file means awake. */
function readSleepFile() {
  try {
    const parsed = JSON.parse(readFileSync(SLEEP_FILE, 'utf8'))
    return parsed !== null && typeof parsed === 'object' && parsed.on === true
  } catch { return false }
}

function writeSleepFile(on) {
  try {
    mkdirSync(DATA_ROOT, { recursive: true })
    const tmp = SLEEP_FILE + '.tmp'
    writeFileSync(tmp, JSON.stringify({ on, at: new Date().toISOString() }))
    renameSync(tmp, SLEEP_FILE)
  } catch { /* the in-memory flag still applies for this process */ }
}

/** GET/HEAD: stream the stored wallpaper; POST: replace it; DELETE: drop it. */
function handleCustomWall(request, response) {
  if (request.method === 'GET' || request.method === 'HEAD') {
    let stats
    try { stats = statSync(CUSTOM_WALL_FILE) } catch {
      response.writeHead(404, { 'cache-control': 'no-store' }); response.end(); return
    }
    const meta = readCustomMeta()
    const type = safeWallType(meta && meta.type)
    const stream = (start, end) => {
      const out = createReadStream(CUSTOM_WALL_FILE, { start, end })
      out.on('error', () => { try { response.destroy() } catch { /* ignore */ } })
      out.pipe(response)
    }
    const range = request.headers.range
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (match && (match[1] !== '' || match[2] !== '')) {
        let start = match[1] === '' ? null : Number(match[1])
        let end = match[2] === '' ? null : Number(match[2])
        if (start === null) { start = Math.max(0, stats.size - end); end = stats.size - 1 }
        else if (end === null || end >= stats.size) end = stats.size - 1
        if (start <= end && start < stats.size) {
          response.writeHead(206, {
            'content-type': type,
            'content-length': String(end - start + 1),
            'content-range': `bytes ${start}-${end}/${stats.size}`,
            'accept-ranges': 'bytes',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
          })
          if (request.method === 'HEAD') { response.end(); return }
          stream(start, end); return
        }
        response.writeHead(416, { 'content-range': `bytes */${stats.size}` }); response.end(); return
      }
    }
    response.writeHead(200, {
      'content-type': type,
      'content-length': String(stats.size),
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    if (request.method === 'HEAD') { response.end(); return }
    stream(0, stats.size - 1)
    return
  }
  if (request.method === 'DELETE') {
    try { unlinkSync(CUSTOM_WALL_FILE) } catch { /* missing is fine */ }
    try { unlinkSync(CUSTOM_WALL_META) } catch { /* missing is fine */ }
    response.writeHead(204); response.end(); return
  }
  if (request.method === 'POST') {
    const rawType = String(request.headers['content-type'] || '').toLowerCase()
    if (rawType !== '' && !rawType.startsWith('image/') && !rawType.startsWith('video/')
      && rawType !== 'application/octet-stream') {
      response.writeHead(415); response.end(); return
    }
    const chunks = []
    let size = 0
    let tooLarge = false
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > CUSTOM_WALL_MAX) { tooLarge = true; request.destroy(); return }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (tooLarge) return
      try {
        mkdirSync(DATA_ROOT, { recursive: true })
        const tmp = CUSTOM_WALL_FILE + '.tmp'
        writeFileSync(tmp, Buffer.concat(chunks))
        renameSync(tmp, CUSTOM_WALL_FILE)
        writeFileSync(CUSTOM_WALL_META, JSON.stringify({ type: safeWallType(request.headers['content-type']) }))
        response.writeHead(204); response.end()
      } catch {
        try { response.writeHead(500); response.end() } catch { /* ignore */ }
      }
    })
    request.on('error', () => { try { response.writeHead(500); response.end() } catch { /* ignore */ } })
    return
  }
  response.writeHead(405, { allow: 'GET, HEAD, POST, DELETE' }); response.end()
}

export default {
  name: 'dsh-sf-theme',

  apply(root) {
    // Registered synchronously: the desktop shell collects its injection table
    // once, early, and a row added after that collection never lands.
    root.on('webserver/index-inject', (table) => {
      if (!Array.isArray(table)) return
      for (const row of table) {
        if (row === null || typeof row !== 'object') continue
        if (row.kind === 'script' && typeof row.text === 'string' && row.text.includes(THEME_SCRIPT)) return
      }
      table.push({ kind: 'style', text: CRITICAL_CSS })
      // Theme + splash rows. theme.js injects its own <link> to theme.css so the
      // stylesheet is cacheable and hot-reloadable on client edit.
      table.push({ kind: 'script', placement: 'body', text: THEME_LOADER_ROW })
      table.push({ kind: 'html', placement: 'body', html: splashRow() })
      table.push({ kind: 'script', placement: 'body', text: SPLASH_MARK_ROW })
      table.push({ kind: 'script', placement: 'body', text: SPLASH_LOADER_ROW })
    })

    root.inject(['webServer'], (ctx) => {
      const disposers = []
      /* One boolean, one file, one event stream: that is the whole sleep channel.
         The page mirrors it in localStorage so a reload paints asleep on the
         first frame instead of waiting for the fetch. */
      let sleepOn = readSleepFile()
      const sleepStreams = new Set()
      const sleepSnapshot = () => JSON.stringify({ on: sleepOn })
      const pushSleep = () => {
        const payload = `data: ${sleepSnapshot()}\n\n`
        for (const stream of sleepStreams) {
          try { stream.write(payload) } catch { /* a dead stream is dropped by its close handler */ }
        }
      }
      const setSleep = (next) => {
        sleepOn = next
        writeSleepFile(next)
        pushSleep()
        return sleepOn
      }

      /** GET: current state; POST: {"on":bool} or {"toggle":true}; /sleep/events: SSE. */
      const handleSleep = (request, response, pathname) => {
        if (!sameOriginOnly(request)) {
          response.writeHead(403); response.end(); return
        }
        if (pathname === `${ROUTE_PREFIX}/sleep/events`) {
          if (request.method !== 'GET') {
            response.writeHead(405, { allow: 'GET' }); response.end(); return
          }
          response.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-store',
            'connection': 'keep-alive',
            'x-accel-buffering': 'no',
          })
          response.write(`retry: 5000\n\ndata: ${sleepSnapshot()}\n\n`)
          sleepStreams.add(response)
          request.on('close', () => { sleepStreams.delete(response) })
          return
        }
        if (request.method === 'GET' || request.method === 'HEAD') {
          const body = sleepSnapshot()
          response.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'content-length': String(Buffer.byteLength(body)),
            'cache-control': 'no-store',
          })
          response.end(request.method === 'HEAD' ? undefined : body)
          return
        }
        if (request.method !== 'POST') {
          response.writeHead(405, { allow: 'GET, HEAD, POST' }); response.end(); return
        }
        const chunks = []
        let size = 0
        let tooLarge = false
        request.on('data', (chunk) => {
          size += chunk.length
          if (size > 4096) { tooLarge = true; request.destroy(); return }
          chunks.push(chunk)
        })
        request.on('end', () => {
          if (tooLarge) return
          let parsed = null
          try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { parsed = null }
          let next = null
          if (parsed !== null && typeof parsed === 'object' && typeof parsed.on === 'boolean') next = parsed.on
          else if (parsed !== null && typeof parsed === 'object' && parsed.toggle === true) next = !sleepOn
          if (next === null) {
            response.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
            response.end('{"error":"expected {\\"on\\":true|false} or {\\"toggle\\":true}"}')
            return
          }
          setSleep(next)
          const body = sleepSnapshot()
          response.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'content-length': String(Buffer.byteLength(body)),
            'cache-control': 'no-store',
          })
          response.end(body)
        })
        request.on('error', () => { try { response.writeHead(500); response.end() } catch { /* ignore */ } })
      }

      disposers.push(ctx.webServer.register({
        kind: 'prefix',
        path: ROUTE_PREFIX,
        handler: (request, response) => {
          const pathname = new URL(request.url ?? '/', 'http://dsh.invalid').pathname
          if (pathname === `${ROUTE_PREFIX}/sleep` || pathname === `${ROUTE_PREFIX}/sleep/events`) {
            handleSleep(request, response, pathname)
            return
          }
          if (pathname === `${ROUTE_PREFIX}/custom-wall`) {
            if (!sameOriginOnly(request)) {
              response.writeHead(403); response.end(); return
            }
            handleCustomWall(request, response)
            return
          }
          if (request.method !== 'GET' && request.method !== 'HEAD') {
            response.writeHead(405, { allow: 'GET, HEAD' }); response.end(); return
          }
          if (!sameOriginOnly(request)) {
            response.writeHead(403); response.end(); return
          }
          const relative = resolveRelative(pathname.slice(ROUTE_PREFIX.length))
          if (relative === null) {
            response.writeHead(404); response.end(); return
          }
          let entry
          try { entry = readClientFile(relative) } catch {
            response.writeHead(404, { 'cache-control': 'no-store' }); response.end(); return
          }
          response.writeHead(200, {
            'content-type': CONTENT_TYPES[extname(relative).toLowerCase()] ?? 'application/octet-stream',
            'content-length': String(entry.body.byteLength),
            'cache-control': 'no-cache',
          })
          response.end(request.method === 'HEAD' ? undefined : entry.body)
        },
      }))
      ctx.effect(() => () => {
        for (const stream of sleepStreams) {
          try { stream.end() } catch { /* a stream that already closed is not a failure */ }
        }
        sleepStreams.clear()
        for (const dispose of disposers) {
          try { dispose() } catch { /* a route that already went away is not a failure */ }
        }
      })
    })
  },
}
