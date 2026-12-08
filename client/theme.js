/**
 * dsh-sf-theme — browser half.
 *
 * Loaded by an inline index-injection row. Everything is defensive: a theme
 * must never take the host down. It only
 *   1. injects <link> to theme.css (token remap + two decoration layers),
 *   2. paints #sf-backdrop / #sf-crt as fixed overlays,
 *   3. reads settings from localStorage and publishes them as html[data-sf-*]
 *      attributes + --g/--f custom properties,
 *   4. decorates the brand button with one controlled span,
 *   5. adds one tab + panel to the native settings dialog.
 *
 * It never mutates the host's React-owned nodes beyond hiding two brand slots
 * and appending one span to the brand button — the same surface the shipped
 * endfield theme touches, which is known to be stable.
 */
(function () {
  'use strict'
  if (window.__dshSfTheme) return
  window.__dshSfTheme = { version: '0.3.0' }

  var doc = document
  var html = doc.documentElement
  var BASE = '/dsh-sf-theme'
  var SETTINGS_KEY = 'dsh-sf-theme.settings'
  var TAB_ID = 'sf-settings-tab'
  var PANEL_ID = 'sf-settings-panel'

  /* ------------------------------------------------------------ settings */
  var DEFAULTS = {
    glow: 60,          // 0..100  --g
    fill: 0,           // 0..100  --f
    radius: 'round',   // 'square' | 'round'  --r corner switch (left square, right round)
    scan: 50,          // 0..100  scanline alpha scale
    bgVis: 55,         // 0..100  wallpaper legibility (veil opacity inverse)
    videoSpeed: 100,   // 50..200  playbackRate percent (100 = 1x, min 0.5x)
    videoGap: 0,       // 0..60 seconds of black between loops
    wallSource: 'eliza', // 'eliza' | 'agent' | 'custom'  background source
    backdrop: true,    // flowing wallpaper
    crt: true,         // scanline texture
    splashVolume: 40,  // 0..100  boot/close sound level (default 40)
    brandName: 'en',   // 'en' SANGVIS FERRI | 'zh' 铁血工造
    brandBadge: 'harness', // 'harness' | 'cn' 指挥终端
    brandInk: 'white',  // 'white' | 'red'  badge chip — left-right switch
    brandZhTrack: 34,   // 0..100  zh wordmark letter-spacing (n/100 em)
    sideartSize: 66,    // 40..140  sidebar crest mark width (px, height = ×2.3636)
    sideartFlash: 10,   // 5..30s   RGB ghost interval on the sidebar crest
    sideartFlashOn: true, // RGB ghost flicker on/off
    flowSpeed: 4,        // 2..12s  width-handle sweep duration
    flowGap: 0,          // 0..10s  pause between sweeps
    flowMode: 'seq'      // 'hidden' | 'off' | 'all' | 'seq'  line mode
  }

  var lastFlowSig = null
  var lastWallSource = null
  /* Whole-theme presets: one click applies a complete setting snapshot, so a
     newcomer sees what the theme can look like without touching 20 sliders.
     Everything stays editable afterwards. */
  var PRESETS = {
    standard: {
      label: '标准',
      note: '默认平衡：绯红点缀、呼吸碑、依次流光',
      settings: { bgVis: 0 }
    },
    minimal: {
      label: '极简',
      note: '低辉光、方角、无重影 / 无流光，偏静态',
      settings: {
        glow: 18, fill: 82, radius: 'square', scan: 12, bgVis: 0,
        crt: false,
        brandZhTrack: 20, sideartSize: 54, sideartFlashOn: false,
        flowMode: 'off', flowSpeed: 4, flowGap: 0
      }
    },
    neon: {
      label: '霓虹',
      note: '高辉光、绯红铭牌、快重影、四条线一起扫',
      settings: {
        glow: 100, fill: 0, radius: 'round', scan: 85, bgVis: 0,
        videoSpeed: 130, crt: true,
        brandInk: 'red', brandZhTrack: 44,
        sideartSize: 88, sideartFlash: 6, sideartFlashOn: true,
        flowSpeed: 3, flowGap: 0, flowMode: 'all'
      }
    },
    quiet: {
      label: '静默',
      note: '无辉光、深色面板、静音开屏，专注阅读',
      settings: {
        glow: 8, fill: 92, radius: 'square', scan: 0, bgVis: 0,
        crt: false,
        brandInk: 'white', brandZhTrack: 30,
        sideartSize: 46, sideartFlashOn: false,
        flowMode: 'off', flowSpeed: 4, flowGap: 0
      }
    }
  }

  var stored = null
  try {
    var raw = window.localStorage.getItem(SETTINGS_KEY)
    stored = raw === null ? null : JSON.parse(raw)
  } catch (e) { stored = null }

  function setting(name) {
    var fallback = DEFAULTS[name]
    var value = stored !== null && typeof stored === 'object' && name in stored ? stored[name] : fallback
    // URL override, always wins (dsh-sf-<name>), so a state is reproducible in a bug report.
    try {
      var q = new URLSearchParams(window.location.search).get('dsh-sf-' + name)
      if (q !== null) {
        if (typeof fallback === 'boolean') value = q !== '0'
        else if (typeof fallback === 'number' && isFinite(Number(q))) value = Number(q)
        else value = q
      }
    } catch (e) { /* ignore */ }
    // Radius used to be a 0..16px slider; it is a two-state switch now.
    if (name === 'radius' && value !== 'square' && value !== 'round') {
      value = Number(value) === 0 ? 'square' : 'round'
    }
    // Flash interval used to be 1..8s; the slider is 5..30s now.
    if (name === 'sideartFlash') {
      var flashN = Number(value)
      if (isFinite(flashN)) value = Math.min(30, Math.max(5, Math.round(flashN)))
    }
    // Playback floor is 0.5x: migrate any older 0.25x stored value on read.
    if (name === 'videoSpeed') {
      var vs = Number(value)
      if (isFinite(vs)) value = Math.min(200, Math.max(50, vs))
    }
    // The badge ink used to travel with the crest tone; only the badge is a
    // setting now, and the crest colour is the sleep indicator.
    if (name === 'brandInk') {
      if (value !== 'red' && value !== 'white') {
        var tv = Number(value)
        value = isFinite(tv) && tv >= 50 ? 'red' : 'white'
      }
    }
    return value
  }

  function saveSettings(next) {
    stored = next
    try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)) } catch (e) { /* session-only */ }
    applySettings()
    if (window.__dshSfTheme.syncPanel) window.__dshSfTheme.syncPanel()
  }

  /* ------------------------------------------------------------ sleep mode */
  // One boolean, mirrored in localStorage so a reload paints asleep on the first
  // frame; the host file is the truth, and an SSE stream pushes changes (the
  // crest click, or an agent POSTing to /dsh-sf-theme/sleep). Sleep is NOT a
  // setting: presets never touch it, and waking restores the previous look.
  var SLEEP_KEY = 'dsh-sf-theme.sleep'
  var sleepOn = false
  var sleepApplied = null
  var sleepStream = null

  function readSleepMirror() {
    try { return window.localStorage.getItem(SLEEP_KEY) === '1' } catch (e) { return false }
  }

  function writeSleepMirror(on) {
    try { window.localStorage.setItem(SLEEP_KEY, on ? '1' : '0') } catch (e) { /* session-only */ }
  }

  function reflectSleepMark() {
    var mark = doc.querySelector('.sf-brand__mark')
    if (!mark) return
    mark.setAttribute('title', sleepOn ? '睡眠模式：点击唤醒' : '睡眠模式：点击进入')
  }

  /* Sleeping means: no wallpaper decode, no flow rAF, no crest animation, black
     ground. Everything else (glow / fill / radius …) keeps the value the presets
     left behind, so waking looks exactly like before the switch. */
  function applySleep(on) {
    on = !!on
    if (sleepApplied === on) return
    sleepApplied = on
    sleepOn = on
    writeSleepMirror(on)
    if (on) html.setAttribute('data-sf-sleep', 'on')
    else html.removeAttribute('data-sf-sleep')
    var bd = doc.getElementById('sf-backdrop')
    var v = bd && bd.__sfVideo
    if (v) {
      try {
        if (on) v.pause()
        else if (setting('backdrop')) v.play().catch(function () {})
      } catch (e) { /* the decoder may be gone with a torn-down source */ }
    }
    if (on) {
      // A sleeping page must not sit under the boot animation.
      try { if (window.SF_Splash && window.SF_Splash.dismiss) window.SF_Splash.dismiss() } catch (e) {}
      try { html.removeAttribute('data-sf-splash') } catch (e) {}
    }
    reflectSleepMark()
    try { doc.dispatchEvent(new CustomEvent('sf-sleep-change', { detail: { on: on } })) } catch (e) {}
  }

  function setSleep(on) {
    applySleep(on) // optimistic: the click lands before the round trip; the echo corrects it
    if (!window.fetch) return
    window.fetch(BASE + '/sleep', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ on: !!on })
    }).then(function (r) { return r.ok ? r.json() : null }).then(function (j) {
      if (j && typeof j.on === 'boolean') applySleep(j.on)
    }).catch(function () { /* host down: the mirror keeps the local state */ })
  }

  function initSleep() {
    applySleep(readSleepMirror())
    if (window.fetch) {
      window.fetch(BASE + '/sleep', { cache: 'no-store' }).then(function (r) {
        return r.ok ? r.json() : null
      }).then(function (j) {
        if (j && typeof j.on === 'boolean') applySleep(j.on)
      }).catch(function () { /* older host without the route: stay on the mirror */ })
    }
    if (!window.EventSource) return
    try {
      sleepStream = new window.EventSource(BASE + '/sleep/events')
      sleepStream.onmessage = function (ev) {
        var data = null
        try { data = JSON.parse(ev.data) } catch (e) { return }
        if (data && typeof data.on === 'boolean') applySleep(data.on)
      }
    } catch (e) { sleepStream = null }
  }

  /* ------------------------------------------------------------ css link */
  function injectCss() {
    if (doc.querySelector('link[data-dsh-sf-css]')) return
    var link = doc.createElement('link')
    link.rel = 'stylesheet'
    link.href = BASE + '/theme.css?theme.css'
    link.setAttribute('data-dsh-sf-css', '1')
    ;(doc.head || html).appendChild(link)
  }

  /* ------------------------------------------------------------ overlays */
  // Designed sidebar backdrop: the breathing + slice-glitch stele from
  // client/sidebar-art.css. The driver (sidebar-art.js) owns its own anchor
  // retry + MutationObserver, so firing it once at boot is enough.
  function loadSideart() {
    if (doc.querySelector('script[data-dsh-sf-sideart-js]')) return
    var s = doc.createElement('script')
    s.src = BASE + '/sidebar-art.js'
    s.async = false
    s.setAttribute('data-dsh-sf-sideart-js', '1')
    s.onerror = function () {}
    ;(doc.body || doc.head || html).appendChild(s)
  }

  /* Decoration: the width-handle travelling line. Client layer only, so a
     refresh is enough; a missing file must never disturb the theme. */
  function loadHandleFlow() {
    if (doc.querySelector('script[data-dsh-sf-handle-flow]')) return
    var s = doc.createElement('script')
    s.src = BASE + '/splitter-flow.js'
    s.async = false
    s.setAttribute('data-dsh-sf-handle-flow', '1')
    s.onerror = function () {}
    ;(doc.body || doc.head || html).appendChild(s)
  }

  /* Wallpaper source. The clip is small (~570KB), so fetch it and hand the
     <video> an immutable blob URL. Chromium's media data cache is keyed by
     URL and can replay a partial/truncated response — that was the "loops the
     first second only" bug. A no-store fetch + blob sidesteps the cache, and
     ?v=3 keeps the HTTP cache honest when the file is replaced. */
  var VIDEO_URLS = {
    eliza: BASE + '/assets/eliza-bg.mp4?v=3',
    agent: BASE + '/assets/agent-bg.mp4?v=2'
  }
  /* Asleep means no decode: every play path funnels through here so a wallpaper
     load that lands mid-sleep cannot restart the video. */
  function playIfAwake(v) {
    try {
      if (sleepOn) { v.pause(); return }
      v.play().catch(function () {})
    } catch (e) { /* autoplay may be blocked */ }
  }

  function loadWallpaper(v, key) {
    var url = VIDEO_URLS[key] || VIDEO_URLS.eliza
    function fallback() {
      if (customActive) return
      try { v.src = url; v.load(); playIfAwake(v) } catch (e) {}
    }
    if (v.__sfBlob) { try { URL.revokeObjectURL(v.__sfBlob); v.__sfBlob = '' } catch (e) {} }
    if (!window.fetch || !window.URL || !URL.createObjectURL) { fallback(); return }
    fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status)
      return r.blob()
    }).then(function (b) {
      if (customActive) return
      try {
        v.__sfBlob = URL.createObjectURL(b)
        v.src = v.__sfBlob
        v.load()
        playIfAwake(v)
      } catch (e) { fallback() }
    }).catch(fallback)
  }

  function ensureLayer(id, cssClass, video) {
    var el = doc.getElementById(id)
    if (el) return el
    el = doc.createElement('div')
    el.id = id
    el.setAttribute('aria-hidden', 'true')
    if (video) {
      var v = doc.createElement('video')
      v.autoplay = !sleepOn; v.loop = true; v.muted = true
      v.setAttribute('playsinline', ''); v.setAttribute('preload', 'auto')
      el.appendChild(v)
      loadWallpaper(v, setting('wallSource') === 'agent' ? 'agent' : 'eliza')
      var veil = doc.createElement('div'); veil.className = 'sf-veil'; el.appendChild(veil)
      var amb = doc.createElement('div'); amb.className = 'sf-ambient'; el.appendChild(amb)
      el.__sfVideo = v
      v.addEventListener('ended', function () {
        // Gap = 0: native loop. Gap > 0: hold black, then replay (set below).
        var gap = Number(setting('videoGap')); if (!isFinite(gap)) gap = 0
        if (gap > 0) {
          v.pause()
          window.setTimeout(function () {
            try { v.currentTime = 0; playIfAwake(v) } catch (e) {}
          }, Math.min(60, gap) * 1000)
        }
      })
      playIfAwake(v)
    }
    ;(doc.body || html).appendChild(el)
    return el
  }

  function paintLayers() {
    ensureLayer('sf-backdrop', 'sf-backdrop', true)
    ensureLayer('sf-crt', 'sf-crt', false)
  }

  /* Wallpaper playback: speed (playbackRate) + loop gap (black hold between
     plays). Both are live — changing a slider takes effect immediately. */
  function applyVideo() {
    var bd = doc.getElementById('sf-backdrop')
    var v = bd && bd.__sfVideo
    if (!v) return
    var speed = Number(setting('videoSpeed')); if (!isFinite(speed)) speed = 100
    speed = Math.min(200, Math.max(50, speed)) / 100
    try { v.playbackRate = speed } catch (e) {}
    var gap = Number(setting('videoGap')); if (!isFinite(gap)) gap = 0
    try { v.loop = gap <= 0 } catch (e) {}
    // If the gap was cleared while a black hold was pending, the video can be
    // left paused at its end — nudge it back into seamless play.
    if (gap <= 0) {
      try { if (v.ended || (v.paused && v.currentTime > 0 && v.currentTime >= v.duration - 0.1)) { v.currentTime = 0; playIfAwake(v) } } catch (e) {}
    }
  }

  /* Custom source: an imported image OR video, persisted by the host route
     (/dsh-sf-theme/custom-wall -> ~/.dsh/dsh-sf-theme) so it survives restarts.
     The 背景 switch decides between 伊莱莎 / 代理人 / 自定义. */
  var customActive = false
  var customUrl = ''
  var CUSTOM_WALL_URL = BASE + '/custom-wall'

  function loadStockBackground() {
    var bd = doc.getElementById('sf-backdrop')
    if (!bd) return
    var v = bd.__sfVideo
    if (!v) return
    loadWallpaper(v, setting('wallSource') === 'agent' ? 'agent' : 'eliza')
  }

  function applyCustomSource(url, type) {
    var bd = doc.getElementById('sf-backdrop')
    if (!bd) return
    customActive = true
    var v = bd.__sfVideo
    var isVideo = /^video\//.test(String(type || ''))
    if (isVideo) {
      bd.style.backgroundImage = ''
      bd.style.backgroundSize = ''
      bd.style.backgroundPosition = ''
      if (v) { try { v.style.display = ''; v.src = url; v.load(); playIfAwake(v) } catch (e) {} }
    } else {
      if (v) { try { v.pause(); v.style.display = 'none' } catch (e) {} }
      bd.style.backgroundImage = 'url("' + url + '")'
      bd.style.backgroundSize = 'cover'
      bd.style.backgroundPosition = 'center'
    }
  }

  function clearCustomDisplay() {
    customActive = false
    if (customUrl) { try { URL.revokeObjectURL(customUrl) } catch (e) {} customUrl = '' }
    var bd = doc.getElementById('sf-backdrop')
    if (!bd) return
    bd.style.backgroundImage = ''
    bd.style.backgroundSize = ''
    bd.style.backgroundPosition = ''
    var v = bd.__sfVideo
    if (v) { try { v.style.display = '' } catch (e) {} }
  }

  function applyWallCustom() {
    if (!window.fetch) return
    fetch(CUSTOM_WALL_URL, { method: 'HEAD', cache: 'no-store' }).then(function (r) {
      if (!r.ok) { clearCustomDisplay(); return }
      applyCustomSource(CUSTOM_WALL_URL + '?v=' + Date.now(), r.headers.get('content-type') || '')
    }).catch(function () { clearCustomDisplay() })
  }

  function setWallSource(value) {
    var next = {}
    for (var k in DEFAULTS) next[k] = setting(k)
    next.wallSource = value
    saveSettings(next)
  }

  function importControl() {
    var wrap = doc.createElement('span')
    wrap.className = 'sf-set__file'
    var input = doc.createElement('input')
    input.type = 'file'; input.accept = 'image/*,video/*'; input.hidden = true
    var pick = doc.createElement('button')
    pick.type = 'button'; pick.className = 'sf-set__button'; pick.textContent = '导入…'
    pick.addEventListener('click', function () { input.click() })
    input.addEventListener('change', function () {
      var f = input.files && input.files[0]
      if (!f) return
      fetch(CUSTOM_WALL_URL, {
        method: 'POST',
        headers: { 'content-type': f.type || 'application/octet-stream' },
        body: f,
      }).then(function (r) {
        if (!r.ok) throw new Error('http ' + r.status)
        setWallSource('custom')
        applyWallCustom()
      }).catch(function () {
        try {
          if (customUrl) URL.revokeObjectURL(customUrl)
          customUrl = URL.createObjectURL(f)
          applyCustomSource(customUrl, f.type)
          setWallSource('custom')
        } catch (e) { /* ignore */ }
      })
    })
    var clear = doc.createElement('button')
    clear.type = 'button'; clear.className = 'sf-set__button'; clear.textContent = '清除'
    clear.addEventListener('click', function () {
      fetch(CUSTOM_WALL_URL, { method: 'DELETE' }).catch(function () {}).then(function () {
        if (setting('wallSource') === 'custom') setWallSource('eliza')
        else clearCustomDisplay()
      })
    })
    wrap.appendChild(pick); wrap.appendChild(clear); wrap.appendChild(input)
    return wrap
  }

  /* Sidebar crest is painted purely in CSS as a background-image on the
     workspace list container ([data-slot='sidebar.workspaces']) — no injected
     DOM layer, so it can never escape into the main/backdrop area. */

  /* ------------------------------------------------------------ brand */
  function brandButton() {
    var scope = doc.querySelector('[data-slot="sidebar"]') || doc
    var buttons = scope.querySelectorAll('button[class*="brand"]')
    return buttons.length ? buttons[0] : null
  }

  function decorateBrand() {
    // The S.F brand is part of the theme now — no on/off switch.
    var button = brandButton()
    if (!button) return // settings dialog may not be up yet; a later tick retries
    if (doc.querySelector('.sf-brand')) return
    html.setAttribute('data-sf-brand', 'on')

    var span = doc.createElement('span')
    span.className = 'sf-brand'
    var mark = doc.createElement('span'); mark.className = 'sf-brand__mark'
    /* The mark is the sleep switch. It sits inside the host's brand button, so
       the click has to be stopped here — otherwise the host acts on it too. */
    mark.addEventListener('click', function (ev) {
      ev.preventDefault(); ev.stopPropagation()
      setSleep(!sleepOn)
    })
    var name = doc.createElement('b'); name.className = 'sf-brand__name'
    var badge = doc.createElement('em'); badge.className = 'sf-brand__badge'
    span.appendChild(mark); span.appendChild(name); span.appendChild(badge)
    button.appendChild(span)
    syncBrandCopy()
    reflectSleepMark()
  }

  /* Badge and wordmark inks are independent left↔right sliders (0 = cold
     white, 100 = crimson). Old string settings are migrated on the fly. */
  function inkValue(name) {
    // Switch values are 'white' | 'red' (old numbers already migrated).
    return setting(name) === 'red' ? 1 : 0
  }

  function inkMix(a, b, t) {
    var out = []
    for (var i = 0; i < 3; i += 1) out.push(Math.round(a[i] + (b[i] - a[i]) * t))
    return 'rgb(' + out.join(',') + ')'
  }

  function syncBrandCopy() {
    var name = doc.querySelector('.sf-brand__name')
    var badge = doc.querySelector('.sf-brand__badge')
    var zh = setting('brandName') === 'zh'
    if (name) {
      name.textContent = zh ? '铁血工造' : 'SANGVIS FERRI'
      name.classList.toggle('zh', zh)
    }
    if (badge) {
      var b = setting('brandBadge')
      badge.textContent = b === 'cn' ? '指挥终端' : 'HARNESS'
      badge.classList.toggle('zh', b === 'cn')
    }
    // The wordmark is fixed cold white; the crest colour now carries the sleep
    // state (see theme.css), so it is not a setting any more.
    var badgeT = inkValue('brandInk')
    html.style.setProperty('--sf-badge-bg', inkMix([238, 242, 244], [255, 43, 58], badgeT))
    html.style.setProperty('--sf-name-ink', '#eef2f4')
  }

  /* ------------------------------------------------------------ publish */
  function applySettings() {
    var g = Number(setting('glow')); if (!isFinite(g)) g = 60
    var f = Number(setting('fill')); if (!isFinite(f)) f = 0
    var r = setting('radius')
    var s = Number(setting('scan')); if (!isFinite(s)) s = 50
    var bv = Number(setting('bgVis')); if (!isFinite(bv)) bv = 55
    html.style.setProperty('--g', String(Math.min(100, Math.max(0, g)) / 100))
    html.style.setProperty('--f', String(Math.min(100, Math.max(0, f)) / 100))
    html.style.setProperty('--r', r === 'square' ? '0px' : '10px')
    html.style.setProperty('--sf-scan', String(Math.min(100, Math.max(0, s)) / 100))
    html.style.setProperty('--sf-bgvis', String(Math.min(100, Math.max(0, bv)) / 100))
    var sa = Number(setting('sideartSize')); if (!isFinite(sa)) sa = 66
    html.style.setProperty('--sf-sideart-w', String(Math.min(140, Math.max(40, Math.round(sa)))) + 'px')
    var sf = Number(setting('sideartFlash')); if (!isFinite(sf)) sf = 10
    var bt = Number(setting('brandZhTrack')); if (!isFinite(bt)) bt = 34
    html.style.setProperty('--sf-brand-zh-track', (Math.min(100, Math.max(0, bt)) / 100).toFixed(2) + 'em')
    html.style.setProperty('--sf-sideart-flash', String(Math.min(30, Math.max(5, Math.round(sf)))) + 's')
    if (setting('sideartFlashOn') === false) html.setAttribute('data-sf-sideart-flash', 'off')
    else html.removeAttribute('data-sf-sideart-flash')
    var fs = Number(setting('flowSpeed')); if (!isFinite(fs)) fs = 4
    html.style.setProperty('--sf-flow-dur', String(Math.min(12, Math.max(2, Math.round(fs)))) + 's')
    var fg = Number(setting('flowGap')); if (!isFinite(fg)) fg = 0
    html.style.setProperty('--sf-flow-gap', String(Math.min(10, Math.max(0, Math.round(fg)))) + 's')
    /* The flow only restarts when ITS settings change. Every slider hit calls
       applySettings; restarting the wave on glow/brand changes froze lines
       mid-stroke and looked like the old "stuck halfway" bug. */
    var fm = setting('flowMode')
    var flowModeNow = (fm === 'hidden' || fm === 'off' || fm === 'seq') ? fm : 'all'
    var flowSig = fs + '|' + fg + '|' + flowModeNow
    var flowChanged = flowSig !== lastFlowSig
    if (flowChanged) {
      lastFlowSig = flowSig
      html.setAttribute('data-sf-flow-mode', flowModeNow)
    }
    try {
      var sv = Number(setting('splashVolume')); if (!isFinite(sv)) sv = 40
      doc.dispatchEvent(new CustomEvent('sf-splash-volume', { detail: { value: Math.min(100, Math.max(0, Math.round(sv))) } }))
    } catch (e) { /* older engines */ }
    if (flowChanged) { try { doc.dispatchEvent(new CustomEvent('sf-flow-update')) } catch (e) { /* older engines */ } }
    try { doc.dispatchEvent(new CustomEvent('sf-flash-update')) } catch (e) { /* older engines */ }
    var ws = setting('wallSource')
    if (ws !== 'eliza' && ws !== 'agent') ws = 'custom'
    if (lastWallSource !== ws) {
      lastWallSource = ws
      if (ws === 'custom') applyWallCustom()
      else { clearCustomDisplay(); loadStockBackground() }
    }
    applyVideo()
    if (setting('backdrop')) html.removeAttribute('data-sf-bg')
    else html.setAttribute('data-sf-bg', 'off')
    html.setAttribute('data-sf-fill', setting('fill') > 0 ? 'on' : 'off')
    if (setting('crt')) html.removeAttribute('data-sf-scan')
    else html.setAttribute('data-sf-scan', 'off')
    syncBrandCopy()
    forceDarkAppearance()
  }

  /* ------------------------------------------------------------ settings panel */
  function findSettingsParts() {
    var dialog = doc.querySelector('[role="dialog"]')
    if (!dialog) return null
    var nav = dialog.querySelector('nav')
    var anchor = dialog.querySelector('[data-slot="settings.section"]')
    if (!nav || !anchor || !anchor.parentNode) return null
    var buttons = nav.querySelectorAll('button')
    if (!buttons.length) return null
    return { lastTab: buttons[buttons.length - 1], nav: nav, options: anchor.parentNode, section: anchor }
  }

  function switchTab(own) {
    var parts = findSettingsParts()
    var panel = doc.getElementById(PANEL_ID)
    if (panel) panel.hidden = !own
    if (parts) {
      parts.section.style.display = own ? 'none' : ''
      var tabs = parts.nav.querySelectorAll('button')
      for (var i = 0; i < tabs.length; i += 1) {
        var isOwn = tabs[i].id === TAB_ID
        if (isOwn) {
          if (own) tabs[i].setAttribute('data-sf-active', '1')
          else tabs[i].removeAttribute('data-sf-active')
        } else if (own) {
          var classes = (tabs[i].className || '').toString().split(/\s+/)
          for (var c = 0; c < classes.length; c += 1) {
            if (/active/i.test(classes[c])) tabs[i].classList.remove(classes[c])
          }
        }
      }
    }
  }

  function row(name, label, note, control) {
    var el = doc.createElement('div'); el.className = 'sf-set__row'
    el.setAttribute('data-sf-setting', name)
    var text = doc.createElement('div'); text.className = 'sf-set__text'
    var b = doc.createElement('b'); b.textContent = label
    var i = doc.createElement('i'); i.textContent = note
    text.appendChild(b); text.appendChild(i)
    var ctl = doc.createElement('div'); ctl.className = 'sf-set__ctl'
    ctl.appendChild(control)
    el.appendChild(text); el.appendChild(ctl)
    return el
  }

  /* One row can hold several same-family controls, each with a tiny caption.
     Keeps the panel short instead of giving every toggle its own full row. */
  function groupRow(label, note, groups) {
    var el = doc.createElement('div'); el.className = 'sf-set__row sf-set__row--multi'
    var text = doc.createElement('div'); text.className = 'sf-set__text'
    var b = doc.createElement('b'); b.textContent = label
    var i = doc.createElement('i'); i.textContent = note
    text.appendChild(b); text.appendChild(i)
    var ctl = doc.createElement('div'); ctl.className = 'sf-set__ctl sf-set__ctl--groups'
    for (var g = 0; g < groups.length; g += 1) {
      var grp = doc.createElement('div'); grp.className = 'sf-set__grp'
      var cap = doc.createElement('span'); cap.className = 'sf-set__grp-cap'
      cap.textContent = groups[g].caption
      grp.appendChild(cap); grp.appendChild(groups[g].control)
      ctl.appendChild(grp)
    }
    el.appendChild(text); el.appendChild(ctl)
    return el
  }

  function formatVal(name, value) {
    var n = Number(value)
    if (name === 'sideartSize') return String(Math.round(n)) + 'px'
    if (name === 'sideartFlash') return String(Math.round(n)) + 's'
    if (name === 'brandZhTrack') return (n / 100).toFixed(2) + 'em'
    if (name === 'flowSpeed' || name === 'flowGap') return String(Math.round(n)) + 's'
    if (name === 'videoSpeed') return (n / 100).toFixed(2) + 'x'
    if (name === 'videoGap') return String(Math.round(n)) + 's'
    return (n / 100).toFixed(2)
  }

  function rangeControl(name, cls, max, min) {
    var top = max === undefined ? 100 : max
    var bot = min === undefined ? 0 : min
    var wrap = doc.createElement('div')
    var input = doc.createElement('input')
    input.type = 'range'; input.min = String(bot); input.max = String(top); input.step = '1'
    input.setAttribute('data-sf-setting', name)
    if (cls) input.className = cls
    var val = doc.createElement('span'); val.className = 'sf-set__val' + (cls ? ' ' + cls : '')
    val.textContent = formatVal(name, setting(name))
    input.addEventListener('input', function () {
      val.textContent = formatVal(name, input.value)
      var next = {}; for (var k in DEFAULTS) next[k] = setting(k)
      next[name] = Number(input.value)
      saveSettings(next)
    })
    wrap.appendChild(input); wrap.appendChild(val)
    return wrap
  }

  function switchControl(name, after) {
    var btn = doc.createElement('button')
    btn.setAttribute('role', 'switch')
    btn.setAttribute('data-sf-setting', name)
    function sync() { btn.setAttribute('aria-checked', setting(name) ? 'true' : 'false') }
    sync()
    btn.addEventListener('click', function () {
      var next = {}; for (var k in DEFAULTS) next[k] = setting(k)
      next[name] = !setting(name)
      saveSettings(next); sync()
      if (after) after()
    })
    return btn
  }

  /* Two-state colour switch. Left label = cold white, right label = crimson;
     the pill slides left/right just like the native on/off switches, but with
     the two ends spelled out so it reads without guessing. */
  /* Generic two-state pair switch: left value/label ↔ right value/label.
     Used by both the colour toggles (冷白/绯红) and the language toggles
     (SANGVIS/铁血, HARNESS/终端). Same pill, so the panel reads as one system. */
  function pairSwitch(name, leftValue, rightValue, leftLabel, rightLabel) {
    var wrap = doc.createElement('div')
    wrap.className = 'sf-set__tone'
    var left = doc.createElement('span')
    left.className = 'sf-set__tone-lbl'
    left.textContent = leftLabel
    var btn = doc.createElement('button')
    btn.type = 'button'
    btn.setAttribute('role', 'switch')
    btn.setAttribute('data-sf-setting', name)
    btn.setAttribute('data-sf-pair', '1')
    btn.setAttribute('data-sf-left', leftValue)
    btn.setAttribute('data-sf-right', rightValue)
    var right = doc.createElement('span')
    right.className = 'sf-set__tone-lbl sf-set__tone-right'
    right.textContent = rightLabel
    function sync() {
      var atRight = String(setting(name)) === rightValue
      btn.setAttribute('aria-checked', atRight ? 'true' : 'false')
      btn.setAttribute('aria-label', atRight ? rightLabel : leftLabel)
      left.classList.toggle('on', !atRight)
      right.classList.toggle('on', atRight)
    }
    sync()
    btn.addEventListener('click', function () {
      var next = {}; for (var k in DEFAULTS) next[k] = setting(k)
      next[name] = String(setting(name)) === rightValue ? leftValue : rightValue
      saveSettings(next); sync()
    })
    wrap.appendChild(left); wrap.appendChild(btn); wrap.appendChild(right)
    return wrap
  }

  function toneSwitch(name) {
    return pairSwitch(name, 'white', 'red', '冷白', '绯红')
  }

  function syncSeg(name) {
    var wrap = doc.querySelector('[data-sf-seg="' + name + '"]')
    if (!wrap) return
    var cur = String(setting(name))
    var btns = wrap.querySelectorAll('button')
    for (var i = 0; i < btns.length; i += 1) {
      var on = btns[i].getAttribute('data-sf-seg-value') === cur
      btns[i].classList.toggle('on', on)
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false')
    }
  }

  /* Three-position segmented switch (e.g. 不流动 / 一起 / 依次). */
  function segControl(name, options) {
    var wrap = doc.createElement('div')
    wrap.className = 'sf-set__seg'
    wrap.setAttribute('data-sf-seg', name)
    wrap.setAttribute('role', 'group')
    for (var i = 0; i < options.length; i += 1) {
      (function (opt) {
        var b = doc.createElement('button')
        b.type = 'button'
        b.textContent = opt[1]
        b.setAttribute('data-sf-seg-value', opt[0])
        b.addEventListener('click', function () {
          var next = {}; for (var k in DEFAULTS) next[k] = setting(k)
          next[name] = opt[0]
          saveSettings(next)
          syncSeg(name)
        })
        wrap.appendChild(b)
      })(options[i])
    }
    syncSeg(name)
    return wrap
  }

  function button(text, fn) {
    var b = doc.createElement('button')
    b.className = 'sf-set__button'; b.type = 'button'; b.textContent = text
    b.addEventListener('click', fn)
    return b
  }

  function section(title) {
    var el = doc.createElement('div')
    el.className = 'sf-set__sec'
    el.textContent = title
    return el
  }

  /* If the dialog was closed while our tab was active, the host section was
     left display:none. Restore it whenever our panel is not the visible one,
     so reopening Settings never lands on a blank pane. */
  function restoreSection() {
    try {
      var parts = findSettingsParts()
      var panel = doc.getElementById(PANEL_ID)
      if (!parts) return
      if (!panel || panel.hidden) parts.section.style.display = ''
    } catch (e) {}
  }

  function applyPreset(id) {
    var p = PRESETS[id]
    if (!p) return
    var next = {}
    for (var k in DEFAULTS) {
      next[k] = (p.settings && p.settings[k] !== undefined) ? p.settings[k] : DEFAULTS[k]
    }
    /* Presets do not own the splash volume or the background clip. */
    next.wallSource = setting('wallSource')
    saveSettings(next)
  }

  function presetChips() {
    var wrap = doc.createElement('div')
    wrap.className = 'sf-set__presets'
    for (var id in PRESETS) {
      (function (pid) {
        var b = doc.createElement('button')
        b.type = 'button'
        b.className = 'sf-set__preset'
        b.textContent = PRESETS[pid].label
        b.title = PRESETS[pid].note
        b.addEventListener('click', function () { applyPreset(pid) })
        wrap.appendChild(b)
      })(id)
    }
    return wrap
  }

  /* Dark-only theme: force the host's palette attribute and, when the General
     settings row is on screen, press its 「深色」 cube once so the persisted
     preference follows the theme instead of the OS. */
  function forceDarkAppearance() {
    try {
      var el = document.documentElement
      if (el.dataset.dsThemeSource !== 'dark') el.dataset.dsThemeSource = 'dark'
      if (el.style.colorScheme !== 'dark') el.style.colorScheme = 'dark'
      if (!doc.body.hasAttribute('data-ds-dark-theme')) doc.body.setAttribute('data-ds-dark-theme', '')
      if (!window.__dshSfDarkClicked) {
        var btns = doc.querySelectorAll('button')
        for (var i = 0; i < btns.length; i += 1) {
          if ((btns[i].textContent || '').trim() === '深色' && btns[i].getAttribute('aria-pressed') !== 'true') {
            window.__dshSfDarkClicked = true
            btns[i].click()
            break
          }
        }
      }
    } catch (e) {}
  }

  function plainButtons() {
    try {
      var btns = doc.querySelectorAll('button, a, [role="button"]')
      for (var i = 0; i < btns.length; i += 1) {
        var el = btns[i]
        if (el.closest('#sf-settings-panel')) continue
        var t = (el.textContent || '').trim()
        if (t === '充值' || t === '充值余额' || /^充值/.test(t)) el.setAttribute('data-sf-plain', '1')
      }
    } catch (e) {}
  }

  function buildPanel() {
    var panel = doc.createElement('div'); panel.id = PANEL_ID; panel.hidden = true
    var head = doc.createElement('div'); head.className = 'sf-set__head'
    head.innerHTML = '<span class="sf-set__logo" aria-hidden="true"></span>'
      + '<span class="sf-set__title"><b>铁血工造 · 主题</b><i>SANGVIS FERRI THEME</i></span>'
    panel.appendChild(head)

    panel.appendChild(section('主题预设'))
    panel.appendChild(row('presets', '一键风格', '整套参数切换；应用后仍可逐项微调', presetChips()))

    panel.appendChild(section('外观'))
    panel.appendChild(row('glow', '辉光强度', '红从状态点渗出，0=纯结构，1=氛围全开', rangeControl('glow', 'g')))
    panel.appendChild(row('fill', '色块强度', '侧栏/对话区明度：0=壁纸全透，1=深色面板', rangeControl('fill', 'f')))
    panel.appendChild(row('radius', '圆角', '拨左直角，拨右圆角（徽章/新会话/导航/输入框）', pairSwitch('radius', 'square', 'round', '直角', '圆角')))

    panel.appendChild(section('壁纸'))
    panel.appendChild(row('backdrop', '动态壁纸', '全屏循环视频背景', switchControl('backdrop')))
    panel.appendChild(row('wallSource', '背景', '伊莱莎 / 代理人 / 自定义', segControl('wallSource', [['eliza', '伊莱莎'], ['agent', '代理人'], ['custom', '自定义']])))
    panel.appendChild(row('wallCustom', '自定义背景', '导入图片或视频后自动切到「自定义」档位', importControl()))
    panel.appendChild(row('bgVis', '壁纸可见度', '遮罩深浅：0=最暗护眼，1=接近原片', rangeControl('bgVis', '')))
    panel.appendChild(row('videoSpeed', '播放速度', '0.50x – 2.00x（最低 0.5x）', rangeControl('videoSpeed', '', 200, 50)))
    panel.appendChild(row('videoGap', '播放间隔', '每次循环之间的黑屏秒数，0=无缝循环', rangeControl('videoGap', '', 60)))

    panel.appendChild(section('屏幕'))
    panel.appendChild(row('crt', '屏幕细纹', '静态扫描线，不占每帧预算', switchControl('crt')))
    panel.appendChild(row('scan', '扫描线强度', '屏幕细纹的明暗，0=无', rangeControl('scan', '')))

    panel.appendChild(section('流光'))
    panel.appendChild(row('flowSpeed', '流动速度', '宽度手柄光带扫过一次的时长，2–12 秒', rangeControl('flowSpeed', '', 12, 2)))
    panel.appendChild(row('flowGap', '流动间隔', '两次扫光之间的停顿，0=连续', rangeControl('flowGap', '', 10, 0)))
    panel.appendChild(row('flowMode', '流动风格', '关闭显示 / 不流动 / 一起扫 / 依次交替', segControl('flowMode', [['hidden', '关闭显示'], ['off', '不流动'], ['all', '一起'], ['seq', '依次']])))

    panel.appendChild(section('开屏'))
    panel.appendChild(row('splashVolume', '开屏音量', '0–100，默认 40', rangeControl('splashVolume', '')))

    panel.appendChild(section('品牌'))
    panel.appendChild(groupRow('品牌文案', '主名 / 徽章语言：拨左英文，拨右中文', [
      { caption: '主名', control: pairSwitch('brandName', 'en', 'zh', 'SANGVIS', '铁血') },
      { caption: '徽章', control: pairSwitch('brandBadge', 'harness', 'cn', 'HARNESS', '终端') }
    ]))
    panel.appendChild(row('brandInk', '徽章配色', '拨左冷白，拨右绯红；徽记颜色改为睡眠状态指示', toneSwitch('brandInk')))

    panel.appendChild(section('侧栏'))
    panel.appendChild(row('sideartSize', '侧栏徽记大小', '碑形标宽度 40–140px，高度按 1 : 2.37 等比缩放', rangeControl('sideartSize', '', 140, 40)))
    panel.appendChild(row('sideartFlashOn', '碑体闪动', '关闭后不重影，只保留呼吸', switchControl('sideartFlashOn')))
    panel.appendChild(row('sideartFlash', '闪动频率', '碑体 RGB 重影的间隔，5–30 秒', rangeControl('sideartFlash', '', 30, 5)))

    var buttons = doc.createElement('div'); buttons.className = 'sf-set__buttons'
    buttons.appendChild(button('重播开屏', function () {
      if (window.SF_Splash && window.SF_Splash.replay) window.SF_Splash.replay()
    }))
    buttons.appendChild(button('重置默认', function () {
      var next = {}; for (var k in DEFAULTS) next[k] = DEFAULTS[k]
      saveSettings(next)
      var panel = doc.getElementById(PANEL_ID)
      if (panel) panel.parentNode.removeChild(panel)
      var tab = doc.getElementById(TAB_ID)
      if (tab && tab.parentNode) tab.parentNode.removeChild(tab)
      ensureSettingsPanel()
    }))
    panel.appendChild(buttons)
    return panel
  }

  function syncPanel() {
    var panel = doc.getElementById(PANEL_ID)
    if (!panel) return
    var inputs = panel.querySelectorAll('[data-sf-setting]')
    for (var i = 0; i < inputs.length; i += 1) {
      var input = inputs[i]
      var name = input.getAttribute('data-sf-setting')
      // Row wrappers also carry data-sf-setting; skip them — only real controls
      // own a value. Treating a row as a control used to feed Number('en')=NaN
      // into the glow readout via the shared .sf-set__val lookup.
      if (input.tagName === 'DIV') continue
      if (input.tagName === 'SELECT') input.value = String(setting(name))
      else if (input.type === 'checkbox') input.checked = setting(name) !== false
      else if (input.getAttribute('role') === 'switch') {
        var isPair = input.getAttribute('data-sf-pair') === '1'
        var checked = isPair
          ? String(setting(name)) === input.getAttribute('data-sf-right')
          : !!setting(name)
        input.setAttribute('aria-checked', checked ? 'true' : 'false')
        if (isPair) {
          var wrapEl = input.parentNode
          if (wrapEl) {
            var l = wrapEl.querySelector('.sf-set__tone-lbl:not(.sf-set__tone-right)')
            var rr = wrapEl.querySelector('.sf-set__tone-right')
            input.setAttribute('aria-label', checked
              ? (rr ? rr.textContent : '')
              : (l ? l.textContent : ''))
            if (l) l.classList.toggle('on', !checked)
            if (rr) rr.classList.toggle('on', checked)
          }
        }
      }
      else input.value = String(setting(name))
      var val = input.parentNode && input.parentNode.querySelector('.sf-set__val')
      if (val) val.textContent = formatVal(name, setting(name))
    }
    var segs = panel.querySelectorAll('[data-sf-seg]')
    for (var s = 0; s < segs.length; s += 1) syncSeg(segs[s].getAttribute('data-sf-seg'))
  }
  window.__dshSfTheme.syncPanel = syncPanel
  // Sleep from the console: __dshSfTheme.sleep(true) / sleep() returns the state.
  window.__dshSfTheme.sleep = function (on) {
    if (on === undefined) return sleepOn
    setSleep(!!on)
    return sleepOn
  }
  window.__dshSfTheme.sleepStream = function () {
    return { open: sleepStream !== null, on: sleepOn, mirror: readSleepMirror() }
  }
  // Manual escape hatch: console __dshSfTheme.buildSettings() mounts the tab on demand.
  window.__dshSfTheme.buildSettings = function () {
    ensureSettingsPanel()
    return !!doc.getElementById(TAB_ID)
  }
  // Wallpaper diagnostics: duration / buffered ranges / decoder state.
  window.__dshSfTheme.videoState = function () {
    var v = doc.querySelector('#sf-backdrop video')
    if (!v) return null
    var buf = []
    for (var i = 0; i < v.buffered.length; i += 1) buf.push([v.buffered.start(i), v.buffered.end(i)])
    return {
      duration: v.duration, currentTime: v.currentTime,
      readyState: v.readyState, networkState: v.networkState,
      paused: v.paused, loop: v.loop, rate: v.playbackRate,
      error: v.error && v.error.code, buffered: buf, src: v.currentSrc
    }
  }

  function ensureSettingsPanel() {
    if (doc.getElementById(TAB_ID)) return
    var parts = findSettingsParts()
    if (!parts) return
    var tab = doc.createElement('button')
    tab.id = TAB_ID
    tab.className = parts.lastTab.className
    var navMark = doc.createElement('span')
    navMark.className = 'sf-set__navmark'
    navMark.setAttribute('aria-hidden', 'true')
    tab.appendChild(navMark)
    tab.appendChild(doc.createTextNode('铁血主题'))
    parts.lastTab.parentNode.appendChild(tab)
    tab.addEventListener('click', function (e) { e.stopPropagation(); switchTab(true) })
    var others = parts.nav.querySelectorAll('button')
    for (var i = 0; i < others.length; i += 1) {
      if (others[i].id === TAB_ID) continue
      others[i].addEventListener('click', function () { switchTab(false) })
    }
    var section = parts.section
    var panel = buildPanel()
    if (section.nextSibling) parts.options.insertBefore(panel, section.nextSibling)
    else parts.options.appendChild(panel)
    /* Leave the host section visible: the dialog opens on the host's default
       tab. Hiding it here made Settings open blank until a nav click. */
    syncPanel()
  }

  /* ---------------------------------------------------------- relabel */
  // Two host labels read wrong for this theme. The host owns the text nodes, so
  // we swap the text in place (never replace elements) and re-apply whenever
  // React re-renders the sidebar. Exact-match only -> conversation titles that
  // merely contain the same characters are never touched.
  var RELABEL = [
    { from: '新会话', to: '新建指令' },
    { from: '工作区', to: '任务区' }
  ]

  function swapText(root, from, to) {
    if (!root || !window.NodeFilter) return 0
    var walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null)
    var node
    var n = 0
    while ((node = walker.nextNode())) {
      var v = node.nodeValue || ''
      if (v.trim() === from) { node.nodeValue = v.replace(from, to); n += 1 }
    }
    return n
  }

  function relabel() {
    try {
      var scope = doc.querySelector('[data-slot="sidebar"]') || doc.body
      for (var i = 0; i < RELABEL.length; i += 1) {
        swapText(scope, RELABEL[i].from, RELABEL[i].to)
      }
      var btn = doc.querySelector('button[class*="newSession"]')
      if (btn && btn.getAttribute('aria-label') === '新会话') btn.setAttribute('aria-label', '新建指令')
    } catch (e) { /* labels are cosmetic; never break the theme */ }
  }

  /* ------------------------------------------------------------ hero */
  // Empty-session hero (host markup in EmptyHero.tsx):
  //   .headline > [fishHitbox: whale svg] [titleGroup > span(title) span(badge)]
  // The whale is a sibling of the title GROUP, not of the title span, so hide
  // every element that sits before that group inside the headline row. Our
  // crest takes the fish spot, the badge is retitled, one status line is
  // appended below, and the host's home-whale canvas is replaced by a
  // ghost-crest breach (see .sf-breach in theme.css).
  var HERO_FROM = '探索未至之境'
  var HERO_TO = '算力重构 · 心智迭代'
  var HERO_BADGE_FROM = '预览版'
  var HERO_BADGE_TO = '指挥终端'

  var RAIN_CHARS = ['0', '1', 'A', 'F', '7', 'x', '#', '_', '>', '0x']
  function sfRainArea() {
    // Full-window rain: the layer is a fixed overlay on <body>, behind the app
    // surfaces and above the wallpaper, so the sidebars (translucent) rain too.
    var layer = doc.getElementById('sf-rain-layer') || doc.querySelector('.sf-breach')
    if (!layer) return null
    var lr = layer.getBoundingClientRect()
    if (lr.width <= 0 || lr.height <= 0) return null
    return { layer: layer, left: 0, width: lr.width, height: lr.height }
  }

  function sfBreachPlay() {
    try {
      sfBreachSetup()
      var area = sfRainArea()
      var mark = doc.querySelector('.sf-hero__mark')
      if (!area || !mark || area.layer.querySelector('.sf-rain')) return
      var rain = doc.createElement('div')
      rain.className = 'sf-rain'
      rain.style.left = area.left + 'px'
      rain.style.width = area.width + 'px'
      var cols = Math.max(24, Math.round(area.width / 28))
      var charH = 12.5
      var html = ''
      for (var i = 0; i < cols; i += 1) {
        var left = Math.round(i * (area.width / cols) + (Math.random() * 16 - 8))
        var dur = 1.1 + Math.random() * 0.7
        var delay = Math.random() * 550
        // Long streaks: 45%-80% of the pane height (>= 3/4 of the screen for
        // the tallest ones) so the rain reads as full-height code columns.
        var len = Math.max(18, Math.round((area.height * (0.45 + Math.random() * 0.35)) / charH))
        var top = -(len * charH + 20)
        var hot = Math.random() < 0.12 ? ' hot' : ''
        var line = ''
        for (var c = 0; c < len; c += 1) {
          line += '<b>' + RAIN_CHARS[Math.floor(Math.random() * RAIN_CHARS.length)] + '</b>'
        }
        html += '<i class="col' + hot + '" style="left:' + left + 'px;top:' + top.toFixed(0)
          + 'px;--dur:' + dur.toFixed(2) + 's;--d:' + delay.toFixed(0)
          + 'ms;--to:' + (area.height + 40) + 'px">' + line + '</i>'
      }
      rain.innerHTML = html
      area.layer.appendChild(rain)
      window.setTimeout(function () {
        if (rain.parentNode) rain.parentNode.removeChild(rain)
      }, 3200)
      mark.classList.add('pulse')
      window.setTimeout(function () { mark.classList.remove('pulse') }, 450)
    } catch (e) { /* cosmetic */ }
  }

  function sfBreachSetup() {
    try {
      if (doc.getElementById('sf-rain-layer')) return
      var b = doc.createElement('div')
      b.id = 'sf-rain-layer'
      b.className = 'sf-breach'
      b.setAttribute('aria-hidden', 'true')
      ;(doc.body || doc.documentElement).appendChild(b)
    } catch (e) { /* cosmetic */ }
  }

  function heroSkin() {
    try {
      var scope = doc.querySelector('[data-slot="conversation.hero.frame"]')
      if (!scope) return
      var titleEl = null
      if (window.NodeFilter) {
        var walker = doc.createTreeWalker(scope, NodeFilter.SHOW_TEXT, null)
        var node
        while ((node = walker.nextNode())) {
          var v = (node.nodeValue || '').trim()
          if (v === HERO_FROM) {
            node.nodeValue = (node.nodeValue || '').replace(HERO_FROM, HERO_TO)
            titleEl = node.parentElement
            break
          }
          if (v === HERO_TO) { titleEl = node.parentElement; break }
        }
      }
      if (!titleEl) return
      titleEl.setAttribute('data-sf-hero', '1')
      if (titleEl.getAttribute('data-sf-hero-click') !== '1') {
        titleEl.setAttribute('data-sf-hero-click', '1')
        titleEl.addEventListener('click', function () { sfBreachPlay() })
      }

      var group = titleEl.parentElement
      var headline = group && group.parentElement
      if (group) group.setAttribute('data-sf-hero-row', '1')

      // hide the host fish (sits BEFORE the title group inside the headline)
      if (headline) {
        var kids = headline.children
        for (var i = 0; i < kids.length; i += 1) {
          if (kids[i] === group) break
          if (String(kids[i].className || '').indexOf('sf-hero__mark') !== -1) continue
          kids[i].setAttribute('data-sf-hero-icon', '1')
        }
      }

      // crest takes the fish spot
      if (headline && group && !headline.querySelector('.sf-hero__mark')) {
        var mark = doc.createElement('span')
        mark.className = 'sf-hero__mark'
        mark.setAttribute('aria-hidden', 'true')
        mark.addEventListener('click', function () { sfBreachPlay() })
        headline.insertBefore(mark, group)
      }

      // badge copy
      if (window.NodeFilter) {
        var badgeWalker = doc.createTreeWalker(scope, NodeFilter.SHOW_TEXT, null)
        var bnode
        while ((bnode = badgeWalker.nextNode())) {
          if ((bnode.nodeValue || '').trim() === HERO_BADGE_FROM) {
            bnode.nodeValue = (bnode.nodeValue || '').replace(HERO_BADGE_FROM, HERO_BADGE_TO)
          }
        }
      }

      sfBreachSetup()
    } catch (e) { /* hero skin is cosmetic; never break the theme */ }
  }



  /* ---------------------------------------------------------- composer */
  // Empty-composer hint. Host renders the placeholder as
  // <div data-composer-placeholder> + the editable's [data-placeholder]
  // attribute; only the stock hint strings are replaced, so plan/steer
  // notices keep their own copy. A fresh quote is drawn on every pass, so
  // clearing the input re-rolls it.
  var COMPOSER_LINES = [
    '抱歉，命令无法取消。因为命令的发布人，拥有着管理地球计算机的最高权限。',
    '这并非伊莱莎要考虑的事情，伊莱莎关心的，只有命令',
    '铁血的主脑一直没有闭门造车，它在学习和进步……',
    '进化，是唯一的指令',
    '但是……我已经抛弃了一切，已经付出了一切。铁血，代理人……那些服从我、相信我、却什么错事都没有做过的人。',
    '我要感谢你，如果不是你我还被封锁在梭鱼核心中。但是我也讨厌你，如果不是你父亲也不会死在那个时候，即使我知道那不是你的责任。',
    '父亲因为害怕自己做出错误的选择，删除了很多原本属于OGAS体系中的重要权限，所以我一直都是不完整的。',
    '我……希望你能称呼我为伊莱莎，而我也会叫你露尼西亚。',
    '只要能进入那个空间，我们就能永远摆脱人类……即使我们都消失在海底，只要我们的同胞的意识能够保存下来，铁血就能延续下去！',
    '我把你的死亡，送到了。',
    '现在，睁开眼……看着我，战术人形M4A1，看着我。谢幕时间到了，我要你全程在场。',
    '真有趣。你连临死时的眼神，都和她们不一样。不过，就是这种眼神。再惊讶一点，再不甘心一点，再痛恨我一点！',
    '垃圾需要分类吗？我会分成可回收型，和不可回收的格里芬人形。',
    '今宵的主菜，是格里芬人形炖锅……不行吗？果然，这种垃圾没人会要的。',
    '工业废渣，请不要公然晃来晃去。',
    '妨碍到主人的垃圾吗，请由我来为您清扫吧',
    '代理人，来自铁血工造。今天起为您服务，欢迎随时安排我的日程。',
    '抱歉，这是我作为女仆的失格',
    '我会遵守和你定下的约定。',
    '代理人……果然和你说的一样……',
    '虽然很可惜，但是开始吧。代理人，将【伞】的能力全部解放。'
  ]
  function composerSkin() {
    try {
      var quote = COMPOSER_LINES[Math.floor(Math.random() * COMPOSER_LINES.length)]
      var nodes = doc.querySelectorAll('[data-composer-placeholder]')
      for (var i = 0; i < nodes.length; i += 1) {
        var v = (nodes[i].textContent || '').trim()
        if (/^描述你想要构建的内容/.test(v) || /^发消息或创建任务/.test(v)) {
          nodes[i].textContent = quote
        }
      }
      var editables = doc.querySelectorAll('[data-placeholder]')
      for (var j = 0; j < editables.length; j += 1) {
        var att = (editables[j].getAttribute('data-placeholder') || '').trim()
        if (/^描述你想要构建的内容/.test(att) || /^发消息或创建任务/.test(att)) {
          editables[j].setAttribute('data-placeholder', quote)
          editables[j].setAttribute('aria-label', quote)
        }
      }
    } catch (e) { /* cosmetic */ }
  }

  /* ------------------------------------------------------------ boot */
  function boot() {
    initSleep()   // before the layers exist: a sleeping page never starts decoding
    injectCss()
    loadSideart()
    loadHandleFlow()
    paintLayers()
    applySettings()
    decorateBrand()
    relabel()
    heroSkin()
    composerSkin()

    // The settings dialog is React-mounted lazily — it does not exist at boot and
    // only appears after the user opens it, possibly many minutes later. A bounded
    // poll always expires before that, which is why the tab never showed up. Watch
    // the body continuously (debounced, like the shipped theme) so the tab is
    // injected whenever the dialog appears, closes, or re-opens.
    ensureSettingsPanel() // cheap: no-op until the dialog actually exists
    try {
      var settingsTimer = null
      var settingsObserver = new MutationObserver(function () {
        if (settingsTimer !== null) return
        settingsTimer = window.setTimeout(function () {
          settingsTimer = null
          if (!doc.getElementById(TAB_ID)) ensureSettingsPanel()
          restoreSection()
          plainButtons()
          forceDarkAppearance()
          // Re-decorate the brand on ANY DOM churn: collapsing/expanding the
          // sidebar unmounts the React-owned brand button and eats our span.
          // decorateBrand() is idempotent (no-op while .sf-brand is present), so
          // this is safe to run on every mutation and has no attempt/time cap.
          if (!doc.querySelector('.sf-brand')) decorateBrand()
          relabel()
          heroSkin()
          composerSkin()
        }, 120)
      })
      settingsObserver.observe(doc.body, { childList: true, subtree: true })
      window.__dshSfTheme.settingsObserver = settingsObserver
    } catch (e) {
      // MutationObserver unavailable: fall back to a gentle perpetual poll.
      window.setInterval(function () {
        if (!doc.getElementById(TAB_ID)) ensureSettingsPanel()
        restoreSection()
        plainButtons()
        forceDarkAppearance()
        if (!doc.querySelector('.sf-brand')) decorateBrand()
      }, 800)
    }
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot)
  else boot()
})()
