/* ==========================================================================
   dsh-sf-theme · 侧栏背景标驱动
   --------------------------------------------------------------------------
   只干三件事：
     1. 把 sidebar-art.css 挂进来（href 从本脚本自己的 src 推导，不写死路由）
     2. 从 [data-slot='sidebar.workspaces'] 往上找到「最外层仍然窄于窗口的列」，
        给它打 data-sf-sideart-anchor，再把 .sf-sideart 塞成第一子节点
     3. React 重渲染把它冲掉时补回去

   为什么不能只认 [class*="sidebarCol"] / 直接挂 [data-slot="sidebar"]：
     · 类名带哈希，不同构建不一定含 sidebarCol；
     · [data-slot='sidebar'] 是应用外壳（整窗），挂上去 absolute:inset:0 的标
       会以整窗为包含块 → 标出现在主区背景底部，而不是侧栏里（2026-11-22 的
       线上问题就是它）。
   ========================================================================== */
(function () {
  'use strict';

  var ATTR = 'data-sf-sideart';
  var ANCHOR = 'data-sf-sideart-anchor';
  var html = document.documentElement;
  if (html.getAttribute(ATTR) === 'on') return;
  html.setAttribute(ATTR, 'on');

  var self = document.currentScript;
  var base = '/dsh-sf-theme/';
  if (self && self.src) base = self.src.replace(/[?#].*$/, '').replace(/[^\/]*$/, '');

  var state = 'init';
  function mark(value) {
    state = value;
    html.setAttribute('data-sf-sideart-state', value);
  }

  /* ---- 样式表 --------------------------------------------------------- */
  try {
    if (!document.querySelector('link[data-dsh-sf-sideart]')) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = base + 'sidebar-art.css';
      link.setAttribute('data-dsh-sf-sideart', '1');
      (document.head || html).appendChild(link);
    }
  } catch (error) {
    mark('css-error');
  }

  /* ---- 侧栏锚点 -------------------------------------------------------
     目标：把图层放进「主题填充色（--f 色块）画在上面的那个元素」里。
     theme.css 的填充规则是 `[data-slot='sidebar'] > div`，所以锚点 = 侧栏槽位
     的直接子元素里、包含 workspaces 的那一个。

     为什么不能只找「最外层窄列」：如果这个窄列只是外壳（或外壳本身也窄），
     图层就会落在填充元素的*外面*——填充层在它上面，色块拉到 1（0.97 不透明）
     时标就被盖掉了（2026-11-22 的线上问题）。放进填充元素内部，负 z-index +
     isolation 才会让它正好浮在填充背景之上、内容之下。

     另外： [data-slot='sidebar'] 是应用外壳（可能整窗、也可能只有侧栏宽），
     一律不直接挂它。 */
  function column() {
    var shell = document.querySelector('[data-slot="sidebar"]');
    var ws = document.querySelector('[data-slot="sidebar.workspaces"]');
    var vw = window.innerWidth || 1280;
    var maxW = Math.min(720, vw * 0.85);

    function sizeOk(el) {
      var r = el.getBoundingClientRect();
      return r.width > 120 && r.width <= maxW && r.height > 200;
    }

    /* 首选：包含 workspaces 的、外壳的直接子元素（= 填充元素） */
    if (shell && ws && shell !== ws) {
      var el = ws;
      while (el && el.parentElement && el.parentElement !== shell) el = el.parentElement;
      if (el && el.parentElement === shell && el !== shell && sizeOk(el)) return el;
    }

    /* 兜底：从 workspaces 往上，找最外层仍窄于外壳的祖先（排除外壳本身） */
    var fallback = ws
      || document.querySelector('[data-slot="sidebar.brand.mark"]')
      || document.querySelector('[data-slot="sidebar"] [class*="sidebarCol"]');
    var best = null;
    var cur = fallback;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (cur !== shell && sizeOk(cur)) best = cur;
      if (cur === shell) break;
      cur = cur.parentElement;
    }
    return best;
  }

  var ART = '<div class="sf-sideart__mark">'
    + '<i class="sf-sideart__halo"></i>'
    + '<i class="sf-sideart__gh red"></i>'
    + '<i class="sf-sideart__gh cyan"></i>'
    + '<i class="sf-sideart__gh white"></i>'
    + '<i class="sf-sideart__mk"></i>'
    + '</div>';

  function ensure() {
    try {
      var col = column();
      if (!col) { mark('no-anchor'); return false; }
      var prev = document.querySelectorAll('[' + ANCHOR + ']');
      for (var p = 0; p < prev.length; p += 1) {
        if (prev[p] !== col) prev[p].removeAttribute(ANCHOR);
      }
      col.setAttribute(ANCHOR, '1');
      // 任何落在别的祖先里的旧图层都清掉，避免上一次错误锚点留下的残留
      var strays = document.querySelectorAll('.sf-sideart');
      for (var i = 0; i < strays.length; i += 1) {
        if (strays[i].parentElement !== col) strays[i].parentNode.removeChild(strays[i]);
      }
      if (col.querySelector(':scope > .sf-sideart')) { mark('ok'); return true; }
      var art = document.createElement('div');
      art.className = 'sf-sideart';
      art.setAttribute('aria-hidden', 'true');
      art.innerHTML = ART;
      col.insertBefore(art, col.firstChild);
      mark('ok');
      return true;
    } catch (error) {
      mark('error');
      return false;
    }
  }

  /* ---- 首帧：侧栏可能比脚本晚渲染，短间隔重试 -------------------------- */
  var tries = 0;
  function boot() {
    if (ensure()) return;
    tries += 1;
    if (tries < 24) setTimeout(boot, 250);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  /* ---- RGB 重影：固定 0.34s 闪动，间隔读 --sf-sideart-flash（秒） ------ */
  var flashTimer = 0
  function asleep() {
    return html.getAttribute('data-sf-sleep') === 'on'
  }
  function flashMs() {
    if (asleep()) return 0
    if (html.getAttribute('data-sf-sideart-flash') === 'off') return 0
    var raw = window.getComputedStyle(html).getPropertyValue('--sf-sideart-flash')
    var sec = parseFloat(raw)
    if (!isFinite(sec) || sec <= 0) sec = 10
    return Math.max(1000, Math.round(sec * 1000))
  }
  function flashTick() {
    var m = document.querySelector('.sf-sideart__mark')
    if (m) {
      m.classList.remove('is-flashing')
      void m.offsetWidth
      m.classList.add('is-flashing')
    }
    flashTimer = 0
    scheduleFlash()
  }
  function scheduleFlash() {
    if (flashTimer) { clearTimeout(flashTimer); flashTimer = 0 }
    var ms = flashMs()
    if (ms) flashTimer = window.setTimeout(flashTick, ms)
  }
  document.addEventListener('sf-flash-update', scheduleFlash)
  document.addEventListener('sf-sleep-change', function () {
    if (asleep()) {
      var mark = document.querySelector('.sf-sideart__mark')
      if (mark) mark.classList.remove('is-flashing')
    }
    scheduleFlash()
  })
  scheduleFlash()

  /* ---- 被 React 冲掉就补回来 ------------------------------------------ */
  var pending = 0;
  function schedule() {
    if (pending) return;
    pending = requestAnimationFrame(function () {
      pending = 0;
      ensure();
    });
  }

  function observeSidebar() {
    var slot = document.querySelector('[data-slot="sidebar"]') || document.body;
    if (!slot) return;
    try {
      new MutationObserver(schedule).observe(slot, { childList: true, subtree: true });
    } catch (error) {
      /* 观察不到也只是少了补挂，不影响首帧 */
    }
  }

  /* 槽位可能比脚本晚出现：先试一次，失败就等 boot 成功后再挂 */
  observeSidebar();
  var obsTries = 0;
  (function waitSlot() {
    if (document.querySelector('[data-slot="sidebar"]')) { observeSidebar(); return; }
    obsTries += 1;
    if (obsTries < 40) setTimeout(waitSlot, 250);
  })();

  /* ---- 便于排查：window.__sfSideart() 返回当前状态 -------------------- */
  try {
    window.__sfSideart = function () {
      var col = document.querySelector('[' + ANCHOR + ']');
      return {
        state: state,
        anchor: Boolean(col),
        anchorWidth: col ? Math.round(col.getBoundingClientRect().width) : 0,
        parentIsShell: Boolean(col && col.parentElement && col.parentElement.getAttribute('data-slot') === 'sidebar'),
        art: Boolean(document.querySelector('.sf-sideart'))
      };
    };
  } catch (error) { /* 忽略 */ }
})();
