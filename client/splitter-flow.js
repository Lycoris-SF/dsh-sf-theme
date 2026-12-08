/**
 * dsh-sf-theme — transcript width-handle flow (decoration only).
 *
 * The host renders each transcript width handle as
 *   <div class="widthHandle" data-side="left|right" data-width-handle="left|right">
 * with a 10px col-resize hit strip. This file only:
 *
 *   1. drives the sweep positions directly from requestAnimationFrame:
 *      it writes --sf-flow-y / --sf-flow-x (background-position percentages)
 *      onto the CURRENT nodes every frame. There is no CSS animation, no
 *      per-node class state and no cleanup timer, so a resize or a re-render
 *      cannot freeze a line halfway: the next frame simply paints the node
 *      that exists at the right phase.
 *   2. feeds the pointer Y into the host's own --dsh-width-handle-pointer-y on
 *      hover (delegated, so handles created later work too);
 *   3. for builds without `data-width-handle`, marks strips with [data-sf-h]
 *      once (attribute scan, plus one geometry scan at boot / after a click).
 *
 * It never changes a handle's size, position, z-index or pointer behaviour.
 */
(function () {
  'use strict'
  if (window.__dshSfHandleFlow) return
  window.__dshSfHandleFlow = { version: '7' }

  var MARK = 'data-sf-h'
  var HOST = '[data-width-handle]'
  var SEL = '[data-width-handle], [data-sf-h]'
  var VAR = '--dsh-width-handle-pointer-y'
  var START = 130   /* band parked above/left of the line */
  var END = -30     /* band parked below/right of the line */
  var flow = { cycleStart: 0, raf: 0, wasOff: false }

  function now() { return (window.performance && performance.now) ? performance.now() : Date.now() }
  function handles() { return document.querySelectorAll(SEL) }
  function headerEls() { return document.querySelectorAll("[data-slot='conversation.header'] header, header[data-window-drag]") }

  function mode() {
    try {
      var m = document.documentElement.getAttribute('data-sf-flow-mode')
      if (m === 'hidden' || m === 'off' || m === 'all' || m === 'seq') return m
    } catch (e) {}
    return 'seq'
  }

  function cfg() {
    var cs
    try { cs = window.getComputedStyle(document.documentElement) } catch (e) { return { dur: 4000, gap: 0 } }
    var d = parseFloat(cs.getPropertyValue('--sf-flow-dur'))
    var g = parseFloat(cs.getPropertyValue('--sf-flow-gap'))
    if (!isFinite(d) || d <= 0) d = 4
    if (!isFinite(g) || g < 0) g = 0
    return { dur: Math.max(500, Math.round(d * 1000)), gap: Math.round(g * 1000) }
  }

  function orderedHandles() {
    var list = []
    var all = handles()
    for (var i = 0; i < all.length; i += 1) list.push(all[i])
    list.sort(function (a, b) {
      return a.getBoundingClientRect().left - b.getBoundingClientRect().left
    })
    return list
  }

  function parkAll() {
    var hs = handles()
    for (var i = 0; i < hs.length; i += 1) hs[i].style.setProperty('--sf-flow-y', START + '%')
    var hd = headerEls()
    for (var j = 0; j < hd.length; j += 1) hd[j].style.setProperty('--sf-flow-x', START + '%')
  }

  /* ---- per-frame paint ------------------------------------------------- */
  function asleep() {
    return document.documentElement.getAttribute('data-sf-sleep') === 'on'
  }

  function tick() {
    /* Sleep mode stops the loop instead of parking it every frame: no lines to
       draw, so no reason to hold 60 rAF callbacks awake. */
    if (asleep()) { parkAll(); flow.raf = 0; return }
    flow.raf = window.requestAnimationFrame(tick)
    var m = mode()
    if (m === 'off' || m === 'hidden') { parkAll(); flow.wasOff = true; return }
    if (flow.wasOff) { flow.wasOff = false; flow.cycleStart = now() }

    var c = cfg()
    var list = orderedHandles()
    var headerAt = Math.min(2, list.length)
    var stagger = m === 'seq' ? Math.round(c.dur * 0.45) : 0

    /* entries in visual order: v0, v1, header, v2 … each with its plan index */
    var entries = []
    for (var i = 0; i <= list.length; i += 1) {
      if (i === headerAt) entries.push({ hdr: true, idx: i })
      if (i < list.length) entries.push({ el: list[i], rev: i % 2 === 1, idx: i < headerAt ? i : i + 1 })
    }

    var t = now() - flow.cycleStart
    var lastEnd = 0
    for (var e = 0; e < entries.length; e += 1) {
      var en = entries[e]
      var start = en.idx * stagger
      var end = start + c.dur
      if (end > lastEnd) lastEnd = end
      var p
      if (t <= start) p = START
      else if (t >= end) p = END
      else {
        var k = (t - start) / c.dur
        p = en.rev ? (END + (START - END) * k) : (START - (START - END) * k)
      }
      var v = p.toFixed(2) + '%'
      if (en.hdr) {
        var hd = headerEls()
        for (var h = 0; h < hd.length; h += 1) hd[h].style.setProperty('--sf-flow-x', v)
      } else {
        en.el.style.setProperty('--sf-flow-y', v)
      }
    }

    if (t > lastEnd + c.gap) flow.cycleStart = now()
  }

  function restartFlow() { flow.cycleStart = now() }

  /* ---- marking (fallback for builds without data-width-handle) -------- */
  function looksLikeStrip(el) {
    if (!el || el.nodeType !== 1) return false
    var r = el.getBoundingClientRect()
    if (r.width > 14 || r.height < 120) return false
    if (el.hasAttribute('data-width-handle') || el.hasAttribute('data-side')) return true
    try {
      var cs = getComputedStyle(el)
      return !!cs && cs.cursor === 'col-resize'
    } catch (e) { return false }
  }

  function mark(el) {
    if (el.hasAttribute(MARK)) return
    el.setAttribute(MARK, '1')
  }

  function scanAttrs() {
    try {
      var list = document.querySelectorAll('[data-side],[class*="widthHandle"],[class*="idthHandl"]')
      for (var i = 0; i < list.length; i += 1) {
        if (looksLikeStrip(list[i])) mark(list[i])
      }
    } catch (e) { /* keep whatever was marked */ }
  }

  function scanGeometry() {
    try {
      var all = document.querySelectorAll('div')
      var cap = Math.min(all.length, 4000)
      for (var k = 0; k < cap; k += 1) {
        var el = all[k]
        if (el.hasAttribute(MARK) || el.hasAttribute('data-width-handle') || el.hasAttribute('data-side')) continue
        if (looksLikeStrip(el)) mark(el)
      }
    } catch (e) { /* keep whatever was marked */ }
  }

  /* ---- hover glow ------------------------------------------------------ */
  document.addEventListener('pointermove', function (ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest(SEL) : null
    if (!el) return
    var r = el.getBoundingClientRect()
    if (!r.height) return
    var y = ev.clientY - r.top
    if (!(y >= 0) || y > r.height) return
    el.style.setProperty(VAR, y.toFixed(1) + 'px')
  }, { passive: true })
  document.addEventListener('pointerout', function (ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest(SEL) : null
    if (!el) return
    var to = ev.relatedTarget
    if (to && el.contains(to)) return
    el.style.removeProperty(VAR)
  }, { passive: true })

  function boot() {
    hostPathScan()
    try {
      var mo = new MutationObserver(function () { if (!window.__dshSfHandleFlow.host) scanAttrs() })
      mo.observe(document.body, { childList: true, subtree: true })
      window.__dshSfHandleFlow.observer = mo
    } catch (e) { /* the interval below still covers new handles */ }
    try {
      document.addEventListener('click', function () {
        hostPathScan()
        scanAttrs()
        if (!window.__dshSfHandleFlow.host) scanGeometry()
      }, true)
    } catch (e) {}
    try { document.addEventListener('sf-flow-update', restartFlow) } catch (e) {}
    try { document.addEventListener('sf-flow-mode', restartFlow) } catch (e) {}
    try {
      document.addEventListener('sf-sleep-change', function (ev) {
        var on = ev && ev.detail && ev.detail.on
        if (on) {
          if (flow.raf) { window.cancelAnimationFrame(flow.raf); flow.raf = 0 }
          parkAll()
          return
        }
        flow.wasOff = true
        flow.cycleStart = now()
        if (!flow.raf) tick()
      })
    } catch (e) {}
    window.setInterval(hostPathScan, 1500)
    flow.cycleStart = now()
    tick()
  }

  function hostPathScan() {
    window.__dshSfHandleFlow.host = document.querySelectorAll(HOST).length > 0
    if (!window.__dshSfHandleFlow.host) scanAttrs()
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot)
  else boot()
})()
