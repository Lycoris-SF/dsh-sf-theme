/* ==========================================================================
   S.F // 铁血工造 — DSH 开屏驱动
   --------------------------------------------------------------------------
   职责只有四件：挂载、放音频、跟着声音走时序、点了就关。
   时序全部由 CSS 承担（见 splash.css 的「启动时序」段），这里不写动画。

   对外接口：
     SF_Splash.dismiss()     立即关闭
     SF_Splash.replay()      重播（含音效）
     SF_Splash.audioState()  { started, muted, error }
   事件：
     document 上派发 'dsh:splash:done'，detail = { reason, elapsed }
   ========================================================================== */
(function () {
  'use strict';

  var root = document.getElementById('sfSplash');
  if (!root || root.__sfInit) return;
  root.__sfInit = true;

  /* ---------- 资源路径：优先按本脚本所在目录解析 ---------- */
  var base = '';
  var self = document.currentScript;
  if (self && self.src) base = self.src.replace(/[?#].*$/, '').replace(/[^\/]*$/, '');
  else if (self && self.dataset && self.dataset.base) base = self.dataset.base;
  function res(p) { return base + p; }

  var bootEl = document.getElementById('sfAudioBoot');
  var outEl = document.getElementById('sfAudioOut');
  var sndEl = document.getElementById('sfSnd');
  var sndLabel = document.getElementById('sfSndLabel');
  var hudEl = document.getElementById('sfHud');
  var lkEl = document.getElementById('sfLk');
  var tcEl = document.getElementById('sfTc');
  var stageEl = document.getElementById('sfStage');
  var lockupEl = document.getElementById('sfLockup');
  var dustEl = document.getElementById('sfDust');
  var tickEl = document.getElementById('sfTick');

  /* ---------- 状态 ---------- */
  var phase = 'init';          // init → live → closing → done
  var bornAt = 0;
  var muted = false;
  var started = false;
  var audioErr = null;
  var rafId = 0;
  var autoTimer = 0;
  var lkTimer = 0;
  var guardUntil = 0;          // 挂载瞬间的误触保护

  try { muted = localStorage.getItem('sf_snd') === '0'; } catch (e) {}

  /* ---------- 音频 ----------
     开机音本身只有 14s，而开屏要一直等到点击才收，所以播到"稳定底噪"那一段之后
     再接一层：同一条音轨里挑一段很平的区间（LOOP_IN → LOOP_OUT）来回交叉淡入，
     等待期间就一直是同一片底噪，而不会每隔十几秒重放一次开机音。
     两个 <audio> 交替出声，交接处各留 XFADE 秒重叠 —— 全程都是解码播放，
     不碰实时合成，所以不会重演 Electron 里那次的爆音。 */
  var BOOT_VOL = 0.9;
  /* 0..1, from the theme's 「开屏音量」 setting (default 50/100). */
  var MASTER = readMaster();

  function readMaster() {
    try {
      var raw = localStorage.getItem('dsh-sf-theme.settings');
      if (!raw) return 0.4;
      var obj = JSON.parse(raw);
      var v = Number(obj && obj.splashVolume);
      if (!isFinite(v)) return 0.4;
      return Math.min(1, Math.max(0, v / 100));
    } catch (e) { return 0.4; }
  }
  function vol() { return Math.min(1, BOOT_VOL * MASTER); }

  var LOOP_IN = 2.6;      /* 底噪已建立、音效都已收尾之后 */
  var LOOP_OUT = 10.4;    /* 尾部自然淡出开始之前 */
  var XFADE = 1.2;

  var bootUrl = res(root.dataset.audio || 'assets/sf-boot.mp3');
  bootEl.src = bootUrl;
  outEl.src = res(root.dataset.out || 'assets/sf-out.mp3');
  bootEl.volume = vol();
  outEl.volume = Math.min(1, 0.75 * MASTER);
  bootEl.addEventListener('error', function () { audioErr = 'boot:load'; });
  outEl.addEventListener('error', function () { audioErr = 'out:load'; });

  /* 第二层用同一个文件，只为交替出声；不需要出现在 DOM 里也能播，挂上便于一起销毁 */
  var bedEl = document.createElement('audio');
  bedEl.preload = 'auto';
  bedEl.src = bootUrl;
  bedEl.volume = 0;
  bedEl.setAttribute('data-sf-bed', '1');
  root.appendChild(bedEl);

  var layerA = bootEl;
  var layerB = bedEl;
  var layerOn = layerA;   /* 当前正在出声的那一层 */
  var rampTimer = 0;

  /* 开屏音量：主题设置改了立即生效（读 localStorage，同一页面）。 */
  function applyMaster() {
    MASTER = readMaster();
    try {
      outEl.volume = Math.min(1, 0.75 * MASTER);
      if (layerOn === layerB) layerB.volume = vol();
      else { layerA.volume = vol(); layerB.volume = 0; }
    } catch (e) { /* ignore */ }
  }
  document.addEventListener('sf-splash-volume', applyMaster);
  applyMaster();

  function applyMute() {
    layerA.muted = muted;
    layerB.muted = muted;
    outEl.muted = muted;
    sndEl.classList.toggle('sf-off', muted);
    sndLabel.textContent = muted ? 'SND OFF' : 'SND ON';
  }
  applyMute();

  function startAudio() {
    started = true;
    applyMute();
    try {
      bootEl.currentTime = 0;
      var p = bootEl.play();
      if (p && p.catch) p.catch(function () { audioErr = audioErr || 'boot:blocked'; });
    } catch (e) { audioErr = 'boot:play'; }
  }

  /** 交叉换层：闲置那层从 LOOP_IN 起播并淡入，正在响的那层同时淡出。 */
  function crossfadeBed() {
    if (phase !== 'live') return;
    var from = layerOn;
    var to = from === layerA ? layerB : layerA;
    try { to.currentTime = LOOP_IN; } catch (e) {}
    to.volume = 0;
    to.muted = muted;
    try {
      var p = to.play();
      if (p && p.catch) p.catch(function () {});
    } catch (e) { return; }

    clearInterval(rampTimer);
    var steps = 24, i = 0;
    rampTimer = setInterval(function () {
      i++;
      var k = i / steps;
      to.volume = Math.min(1, vol() * k);
      from.volume = Math.max(0, vol() * (1 - k));
      if (k < 1) return;
      clearInterval(rampTimer);
      rampTimer = 0;
      try { from.pause(); } catch (e) {}
      from.volume = 0;
      layerOn = to;
    }, Math.max(16, XFADE * 1000 / steps));
  }

  /** 收声：和退场动画同一个时长，两层一起淡掉再停。 */
  function stopAudio(sec) {
    clearInterval(rampTimer);
    rampTimer = 0;
    if (muted) {
      try { layerA.pause(); } catch (e) {}
      try { layerB.pause(); } catch (e) {}
      return;
    }
    var vA = layerA.volume;
    var vB = layerB.volume;
    var steps = 14, i = 0;
    var iv = setInterval(function () {
      i++;
      var k = 1 - i / steps;
      layerA.volume = Math.max(0, vA * k);
      layerB.volume = Math.max(0, vB * k);
      if (i < steps) return;
      clearInterval(iv);
      try { layerA.pause(); } catch (e) {}
      try { layerB.pause(); } catch (e) {}
    }, Math.max(16, sec * 1000 / steps));
  }

  /** 回到开机音的第一层（首次播放 / 重播）。 */
  function resetAudio() {
    clearInterval(rampTimer);
    rampTimer = 0;
    layerOn = layerA;
    layerA.volume = vol();
    layerB.volume = 0;
    try { layerB.pause(); } catch (e) {}
  }

  function playOut() {
    if (muted) return;
    try {
      outEl.currentTime = 0;
      var p = outEl.play();
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  /* ---------- 背景粒子 ---------- */
  var ctx2d = dustEl.getContext('2d');
  var CW = 0, CH = 0, parts = [];

  function resizeDust() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    CW = dustEl.clientWidth; CH = dustEl.clientHeight;
    dustEl.width = Math.max(1, CW * dpr);
    dustEl.height = Math.max(1, CH * dpr);
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function seedDust() {
    parts = [];
    var N = CW < 720 ? 30 : 70;
    for (var i = 0; i < N; i++) {
      parts.push({
        x: Math.random() * CW, y: Math.random() * CH,
        r: Math.random() * 1.4 + 0.3,
        vy: -(Math.random() * 0.22 + 0.05),
        vx: (Math.random() - 0.5) * 0.12,
        a: Math.random() * 0.45 + 0.1,
        p: Math.random() * Math.PI * 2
      });
    }
  }

  /* ---------- 帧循环：粒子 + 时间码 ---------- */
  var _t0 = 0;
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function frame(now) {
    if (!_t0) _t0 = now;
    var ms = now - _t0;

    /* 开机音播到底噪段末尾时换层，之后的等待期就靠这段循环续着 */
    if (phase === 'live' && rampTimer === 0 && layerOn.currentTime >= LOOP_OUT) crossfadeBed();

    ctx2d.clearRect(0, 0, CW, CH);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      p.y += p.vy; p.x += p.vx; p.p += 0.02;
      if (p.y < -10) { p.y = CH + 10; p.x = Math.random() * CW; }
      if (p.x < -10) p.x = CW + 10;
      if (p.x > CW + 10) p.x = -10;
      ctx2d.beginPath();
      ctx2d.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx2d.fillStyle = 'rgba(225,240,255,' + (p.a * (0.55 + 0.45 * Math.sin(p.p))).toFixed(3) + ')';
      ctx2d.fill();
    }

    var s = Math.floor(ms / 1000);
    tcEl.textContent = pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s / 60) % 60) + ':' +
      pad(s % 60) + ':' + pad(Math.floor((ms % 1000) / 1000 * 24));

    rafId = requestAnimationFrame(frame);
  }

  /* ---------- 关闭 ---------- */
  function dismiss(reason) {
    if (phase !== 'live') return;
    phase = 'closing';
    clearTimeout(autoTimer);

    root.classList.remove('sf-hot');
    root.classList.add('sf-closing');
    playOut();
    stopAudio(0.4);   /* 与退场动画（150ms 抖 + 300ms 压线）同长 */

    setTimeout(function () {
      root.classList.add('sf-cut');
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    }, 150);

    setTimeout(function () {
      phase = 'done';
      var elapsed = Date.now() - bornAt;
      try { layerA.pause(); } catch (e) {}
      try { layerB.pause(); } catch (e) {}
      off();
      if ((root.dataset.remove || '1') !== '0') {
        if (root.parentNode) root.parentNode.removeChild(root);
      } else {
        root.style.display = 'none';
      }
      document.dispatchEvent(new CustomEvent('dsh:splash:done', {
        detail: { reason: reason || 'click', elapsed: elapsed }
      }));
      var next = /[?&]next=([^&]+)/.exec(location.search);
      if (next) location.href = decodeURIComponent(next[1]);
    }, 150 + 300);
  }

  /* ---------- 交互 ---------- */
  function onDown(e) {
    if (phase !== 'live') return;
    if (Date.now() < guardUntil) return;
    if (sndEl && sndEl.contains(e.target)) return;
    dismiss('click');
  }
  function onKey(e) {
    if (phase !== 'live') return;
    if (Date.now() < guardUntil) return;
    if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
    if (e.key === 'Tab') return;
    e.preventDefault();
    dismiss('key');
  }
  function onMove(e) {
    var nx = (e.clientX / (window.innerWidth || 1)) - 0.5;
    var ny = (e.clientY / (window.innerHeight || 1)) - 0.5;
    lockupEl.style.setProperty('--sf-px', (nx * 18).toFixed(2) + 'px');
    lockupEl.style.setProperty('--sf-py', (ny * 13).toFixed(2) + 'px');
  }
  function onEnter() { root.classList.add('sf-hot'); }
  function onLeave() { root.classList.remove('sf-hot'); }
  function onResize() { resizeDust(); seedDust(); }

  function onToggleSound(e) {
    e.preventDefault();
    e.stopPropagation();
    muted = !muted;
    applyMute();
    try { localStorage.setItem('sf_snd', muted ? '0' : '1'); } catch (err) {}
    if (!muted) {
      if (!started) startAudio();
      if (layerOn.paused) {
        try { layerOn.play().catch(function () {}); } catch (e2) {}
      }
    }
  }

  function on() {
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    root.addEventListener('pointermove', onMove, false);
    root.addEventListener('pointerenter', onEnter, false);
    root.addEventListener('pointerleave', onLeave, false);
    window.addEventListener('resize', onResize, false);
  }
  function off() {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
    root.removeEventListener('pointermove', onMove, false);
    root.removeEventListener('pointerenter', onEnter, false);
    root.removeEventListener('pointerleave', onLeave, false);
    window.removeEventListener('resize', onResize, false);
  }

  /* ---------- 启动 ---------- */
  function play(reason) {
    clearTimeout(autoTimer);
    phase = 'live';
    bornAt = Date.now();
    guardUntil = bornAt + 260;      // 挂载瞬间的鼠标事件不当作"点击关闭"
    _t0 = 0;

    root.style.display = '';
    root.classList.remove('sf-closing', 'sf-cut');
    root.classList.add('sf-boot');

    resetAudio();
    startAudio();

    resizeDust(); seedDust();
    if (!rafId) rafId = requestAnimationFrame(frame);

    /* HUD 的"已锁定"在 1.45s 定格，与音效里的锁定三声同拍 */
    clearTimeout(lkTimer);
    if (lkEl) lkEl.textContent = '搜索中…';
    lkTimer = setTimeout(function () { if (lkEl) lkEl.textContent = '已锁定'; }, 1450);

    var auto = parseInt(root.dataset.auto || '0', 10);
    if (auto > 0) autoTimer = setTimeout(function () { dismiss('auto'); }, auto);
  }

  tickEl.textContent = (function () {
    var t = 'SANGVIS FERRI INDUSTRIES · 铁血工造 · TACTICAL DOLL PRODUCTION · 战术人形制造 · ';
    return t + t + t + t;
  })();

  /* 声音开关：绑一次即可（节点随 splash 一起销毁） */
  sndEl.addEventListener('pointerdown', onToggleSound, true);
  sndEl.addEventListener('click', function (e) { e.stopPropagation(); }, false);
  sndEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onToggleSound(e); }
  }, false);

  on();
  play('mount');

  window.SF_Splash = {
    dismiss: function (r) { dismiss(r || 'api'); },
    replay: function () {
      if (phase === 'live') return false;
      if (!root.parentNode) {
        try { (document.body || document.documentElement).appendChild(root); } catch (e) { return false; }
      }
      try { document.documentElement.setAttribute('data-sf-splash', 'on'); } catch (e) {}
      document.addEventListener('dsh:splash:done', function () {
        try { document.documentElement.removeAttribute('data-sf-splash'); } catch (e) {}
      }, { once: true });
      off();
      on();
      play('replay');
      return true;
    },
    audioState: function () {
      return { started: started, muted: muted, error: audioErr, phase: phase };
    }
  };
})();
