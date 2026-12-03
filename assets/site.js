/* site.js: theme toggle (and the browser's theme-color) + the avatar's slow amoeba outline. No dependencies, no build step.
 * The diffusion effect itself is a separate component (assets/dz/); this file only listens to the
 * bubbling dz:start / dz:settle / dz:fallback events it dispatches on .dz-avatar. */
(function () {
  'use strict';

  var root = document.documentElement;

  function media(query) {
    return window.matchMedia ? window.matchMedia(query) : null;
  }
  function onChange(mq, fn) {
    if (!mq) return;
    if (mq.addEventListener) mq.addEventListener('change', fn);
    else if (mq.addListener) mq.addListener(fn);
  }

  /* ---------- Theme: 'light' | 'dark', stored only after an explicit click ---------- */
  var darkMq = media('(prefers-color-scheme: dark)');
  var toggle = document.getElementById('theme-toggle');

  function currentTheme() {
    var t = root.getAttribute('data-theme');
    if (t === 'light' || t === 'dark') return t;
    return darkMq && darkMq.matches ? 'dark' : 'light';
  }
  function syncToggle() {
    if (toggle) toggle.setAttribute('aria-pressed', currentTheme() === 'dark' ? 'true' : 'false');
  }
  // The browser UI colour (<meta name="theme-color">) follows a stored choice too. Without one, the
  // media attributes on the two tags already follow the OS. The value is the page's own --bg.
  var themeMetas = document.querySelectorAll('meta[name="theme-color"]');
  function syncThemeColor() {
    if (!root.hasAttribute('data-theme')) return;
    var bg = window.getComputedStyle(root).getPropertyValue('--bg').trim();
    if (!/^#[0-9a-f]{6}$/i.test(bg)) return;
    for (var i = 0; i < themeMetas.length; i++) themeMetas[i].setAttribute('content', bg);
  }
  if (toggle) {
    toggle.addEventListener('click', function () {
      var next = currentTheme() === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('theme', next); } catch (e) { /* storage unavailable: choice lasts for this page view */ }
      syncToggle();
      syncThemeColor();
    });
  }
  onChange(darkMq, syncToggle);
  syncToggle();
  syncThemeColor();

  /* ---------- Avatar outline: slow SMIL morph of the #amoeba clipPath ----------
   * One 32 s pass on load and again after each run settles, ending on the base outline, so nothing
   * repaints at rest. Never with prefers-reduced-motion (switching the preference live is handled). A pass
   * holds still while a diffusion run is on screen (dz:start until dz:settle), while the avatar is off
   * screen and while the tab is hidden. */
  var defs = document.querySelector('svg.dz-defs');
  var morph = document.getElementById('amoeba-morph');
  var avatar = document.querySelector('.dz-avatar');
  if (!defs || !morph || !avatar ||
      typeof morph.beginElement !== 'function' || typeof defs.pauseAnimations !== 'function') return;

  var reduceMq = media('(prefers-reduced-motion: reduce)');
  var begun = false;     // a pass may be in progress
  var sampling = false;  // a diffusion run is in progress
  var onScreen = true;

  function reduced() { return !!(reduceMq && reduceMq.matches); }
  function update() {
    if (reduced()) {
      if (begun) { morph.endElement(); begun = false; }  // back to the static base outline
      return;
    }
    if (sampling || !onScreen || document.hidden) defs.pauseAnimations();
    else defs.unpauseAnimations();
  }
  function pass() {      // start a pass; ignored while one is in progress (restart="whenNotActive")
    if (!reduced()) { morph.beginElement(); begun = true; }
    update();
  }

  avatar.addEventListener('dz:start', function () { sampling = true; update(); });
  avatar.addEventListener('dz:settle', function () { sampling = false; pass(); });
  avatar.addEventListener('dz:fallback', function () { sampling = false; update(); });
  onChange(reduceMq, update);
  document.addEventListener('visibilitychange', update);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      onScreen = entries[entries.length - 1].isIntersecting;
      update();
    }).observe(avatar);
  }
  pass();
})();

/* Figure variant, for comparing the two designs under the photo: ?fig=landscape (default: the
 * component's 3-D energy landscape) or ?fig=map (the 2-D trajectory map below). The query value is
 * only compared against the literal 'map'. This runs before the component script (script order), so
 * in map mode the landscape placeholder is removed before the component looks for it, and the
 * component is asked to keep sampling on its own (it only loops by default when it has a landscape). */
(function () {
  var fig = 'landscape';
  try { if (new URLSearchParams(window.location.search).get('fig') === 'map') fig = 'map'; } catch (e) { /* default */ }
  document.documentElement.setAttribute('data-fig', fig);
  if (fig !== 'map') return;
  var land = document.querySelector('.dz-controls > .dz-landscape');
  if (land && land.parentNode) land.parentNode.removeChild(land);
  var avatar = document.querySelector('.dz-avatar');
  if (avatar) avatar.setAttribute('data-loop', 'true');
})();

/* Auto-loop for the diffusion avatar (page-level): after each run settles, hold ~2.5 s, then sample
 * again on its own, so the photos keep cycling. Pauses while the avatar is off screen, the tab is
 * hidden, or the visitor prefers reduced motion; any interaction with the figure (slider, sample
 * button, keyboard) defers the next automatic run by ~8 s. Does nothing if the component loops by
 * itself (version 4 or later). */
(function () {
  var avatar = document.querySelector('.dz-avatar');
  if (!avatar) return;
  // site.js runs before the component script, so look the API up when it is needed.
  function api() {
    var a = window.DiffusionAvatar;
    return a && parseInt(String(a.version), 10) < 4 ? a : null;   // v4+ loops by itself
  }
  var reduceMq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var HOLD = 2500, AFTER_USER = 8000;
  var timer = 0, onScreen = true, lastUser = 0, ready = false;
  function canRun() {
    return ready && onScreen && document.visibilityState === 'visible' && !(reduceMq && reduceMq.matches);
  }
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(tick, ms); }
  function tick() {
    if (!canRun()) return;                       // resumed by the visibility / intersection handlers
    var wait = lastUser + AFTER_USER - Date.now();
    if (wait > 0) { schedule(wait); return; }
    var a = api();
    if (a) a.sample(avatar);
  }
  function resume() { if (canRun()) schedule(HOLD); else clearTimeout(timer); }
  avatar.addEventListener('dz:start', function () { clearTimeout(timer); });
  avatar.addEventListener('dz:settle', function () { ready = true; schedule(HOLD); });
  avatar.addEventListener('dz:fallback', function () { ready = false; clearTimeout(timer); });
  var fig = avatar.closest('.dz-figure') || avatar.parentNode;
  ['pointerdown', 'keydown', 'input'].forEach(function (type) {
    fig.addEventListener(type, function () { lastUser = Date.now(); }, true);
  });
  document.addEventListener('visibilitychange', resume);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      onScreen = entries[entries.length - 1].isIntersecting;
      resume();
    }).observe(avatar);
  }
})();

/* Trajectory map under the photo (owner-requested): the two photos in the top corners, Gaussian
 * noise x_T at the bottom centre, a faint fan of possible paths, and one fresh noisy sampling path
 * per run from the noise to whichever photo the avatar is generating; the dot rides it in sync
 * with the avatar's timestep. The component's controls (play glyph, hairline slider, 't = N') sit in a
 * quiet row under it, and dragging along the path also scrubs t. Driven only by the avatar's
 * dz:start / dz:step / dz:settle events (detail: image index, t); removed if the avatar falls back. */
(function () {
  var avatar = document.querySelector('.dz-avatar');
  if (!avatar || !document.createElementNS) return;
  if (document.documentElement.getAttribute('data-fig') !== 'map') return;   // ?fig=map only
  var fig = avatar.closest('.dz-figure') || avatar.parentNode;
  var controls = fig.querySelector('.dz-controls');
  var slider = fig.querySelector('.dz-slider');
  var NS = 'http://www.w3.org/2000/svg', XLINK = 'http://www.w3.org/1999/xlink';
  var THUMBS = ['images/thumbs/me1.jpg', 'images/thumbs/me2.jpg'];
  var W = 230, H = 56, R = 12;
  var TOP = [[34, 13], [196, 13]];          // photo centres (image 0 left, image 1 right)
  var ORIGIN = [115, 48];                    // x_T

  function el(name, attrs, parent) {
    var n = document.createElementNS(NS, name);
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function seeded(seed) {                    // small LCG, so the background fan never changes
    var s = seed >>> 0;
    return function () { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  }
  function gauss(r) { var u = r() || 1e-9, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  // Noisy path from the noise to a photo: wiggles shrink as it approaches the data, like a sampler.
  function pathD(x0, y0, x1, y1, r, amp) {
    var n = 34, pts = [], cx = x0 + (x1 - x0) * 0.25, cy = y0 - 8, i;
    for (i = 0; i <= n; i++) {
      var s = i / n, a = amp * Math.pow(1 - s, 1.3);
      var bx = (1 - s) * (1 - s) * x0 + 2 * (1 - s) * s * cx + s * s * x1;
      var by = (1 - s) * (1 - s) * y0 + 2 * (1 - s) * s * cy + s * s * y1;
      pts.push([bx + a * gauss(r), by + 0.35 * a * gauss(r)]);
    }
    pts[0] = [x0, y0]; pts[n] = [x1, y1];
    for (i = 1; i < n; i++) {
      pts[i] = [(pts[i - 1][0] + 2 * pts[i][0] + pts[i + 1][0]) / 4, (pts[i - 1][1] + 2 * pts[i][1] + pts[i + 1][1]) / 4];
    }
    return 'M' + pts.map(function (p) { return p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' L');
  }

  var wrap = document.createElement('div');
  wrap.className = 'traj-wrap';
  var svg = el('svg', { 'class': 'traj-map', viewBox: '0 0 ' + W + ' ' + H, 'aria-hidden': 'true', focusable: 'false' });
  var defs = el('defs', {}, svg);
  var fan = el('g', { 'class': 'fan' }, svg);
  var r0 = seeded(7), k, j;
  for (k = 0; k < 2; k++) {
    for (j = 0; j < 4; j++) el('path', { d: pathD(ORIGIN[0] + gauss(r0) * 4, ORIGIN[1], TOP[k][0], TOP[k][1] + R + 1, r0, 5) }, fan);
  }
  var actBg = el('path', { 'class': 'act-bg', d: 'M0 0' }, svg);
  var act = el('path', { 'class': 'act', d: 'M0 0' }, svg);
  var noise = el('g', { 'class': 'noise' }, svg), rn = seeded(11);
  var cols = ['#d65a5a', '#5a8fd6', '#6cbf6c', '#d6b35a', '#9a6cd6', '#5ac1c1'];
  for (j = 0; j < 24; j++) {
    el('rect', { x: (ORIGIN[0] + gauss(rn) * 4 - 0.8).toFixed(1), y: (ORIGIN[1] + gauss(rn) * 2.6 - 0.8).toFixed(1),
                 width: 1.6, height: 1.6, fill: cols[j % cols.length] }, noise);
  }
  var label = el('text', { x: ORIGIN[0] + 9, y: ORIGIN[1] + 5 }, svg);
  label.textContent = 'x';
  el('tspan', { 'baseline-shift': 'sub', 'font-size': '7' }, label).textContent = 'T';
  var rings = [];
  for (k = 0; k < 2; k++) {
    var cp = el('clipPath', { id: 'tm-clip-' + k }, defs);
    el('circle', { cx: TOP[k][0], cy: TOP[k][1], r: R }, cp);
    var im = el('image', { x: TOP[k][0] - R, y: TOP[k][1] - R, width: 2 * R, height: 2 * R,
                           'clip-path': 'url(#tm-clip-' + k + ')', preserveAspectRatio: 'xMidYMid slice' }, svg);
    im.setAttribute('href', THUMBS[k]);
    im.setAttributeNS(XLINK, 'xlink:href', THUMBS[k]);
    rings.push(el('circle', { 'class': 'ring', cx: TOP[k][0], cy: TOP[k][1], r: R + 1 }, svg));
  }
  var halo = el('circle', { 'class': 'halo', cx: ORIGIN[0], cy: ORIGIN[1], r: 5.5 }, svg);
  var dot = el('circle', { 'class': 'dot', cx: ORIGIN[0], cy: ORIGIN[1], r: 3 }, svg);
  wrap.appendChild(svg);
  if (controls) { fig.insertBefore(wrap, controls); wrap.appendChild(controls); } else fig.appendChild(wrap);

  var len = 0, target = 0, samples = [];
  function setProgress(p) {
    if (!len) return;
    p = Math.max(0, Math.min(1, p));
    act.style.strokeDasharray = len + ' ' + len;
    act.style.strokeDashoffset = String(len * (1 - p));
    var pt = act.getPointAtLength(len * p);
    dot.setAttribute('cx', pt.x.toFixed(1)); dot.setAttribute('cy', pt.y.toFixed(1));
    halo.setAttribute('cx', pt.x.toFixed(1)); halo.setAttribute('cy', pt.y.toFixed(1));
  }
  function newPath(idx) {
    target = idx === 1 ? 1 : 0;
    var d = pathD(ORIGIN[0], ORIGIN[1], TOP[target][0], TOP[target][1] + R + 1, Math.random, 6);
    act.setAttribute('d', d); actBg.setAttribute('d', d);
    len = act.getTotalLength();
    samples = [];
    for (var i = 0; i <= 60; i++) { var q = act.getPointAtLength(len * i / 60); samples.push([q.x, q.y]); }
    rings.forEach(function (rg) { rg.classList.remove('hit'); });
    setProgress(0);
  }
  function imageOf(e) { return e && e.detail && Number(e.detail.image) === 1 ? 1 : 0; }
  avatar.addEventListener('dz:ready', function () { wrap.classList.add('on'); });
  avatar.addEventListener('dz:start', function (e) { wrap.classList.add('on'); newPath(imageOf(e)); });
  avatar.addEventListener('dz:step', function (e) {
    var t = Number(e && e.detail && e.detail.t);
    if (isFinite(t)) setProgress(1 - t / 1000);
  });
  avatar.addEventListener('dz:settle', function (e) {
    var idx = imageOf(e);
    if (idx !== target || !len) newPath(idx);
    setProgress(1);
    rings[idx].classList.add('hit');
  });
  avatar.addEventListener('dz:fallback', function () {
    if (controls && wrap.parentNode) wrap.parentNode.insertBefore(controls, wrap);
    if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
  });

  // Drag along the path to scrub t: the nearest point on the current path sets the (hidden) slider.
  if (slider && svg.getScreenCTM) {
    var dragging = false;
    function toSvg(ev) {
      var m = svg.getScreenCTM();
      if (!m) return null;
      var pt = svg.createSVGPoint();
      pt.x = ev.clientX; pt.y = ev.clientY;
      return pt.matrixTransform(m.inverse());
    }
    // a press on one of the two photos asks the avatar to generate that photo
    function photoAt(p) {
      for (var k = 0; k < TOP.length; k++) {
        var dx = TOP[k][0] - p.x, dy = TOP[k][1] - p.y;
        if (dx * dx + dy * dy <= (R + 3) * (R + 3)) return k;
      }
      return -1;
    }
    function scrubTo(ev) {
      if (!samples.length) return;
      var p = toSvg(ev);
      if (!p) return;
      var best = 0, bd = Infinity;
      for (var i = 0; i < samples.length; i++) {
        var dx = samples[i][0] - p.x, dy = samples[i][1] - p.y, dd = dx * dx + dy * dy;
        if (dd < bd) { bd = dd; best = i; }
      }
      slider.value = String(Math.round(1000 * best / (samples.length - 1)));
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    }
    svg.addEventListener('pointerdown', function (ev) {
      var p = toSvg(ev), k = p ? photoAt(p) : -1, api = window.DiffusionAvatar;
      if (k >= 0 && api && typeof api.sampleTo === 'function') { api.sampleTo(avatar, k); ev.preventDefault(); return; }
      dragging = true;
      if (svg.setPointerCapture) svg.setPointerCapture(ev.pointerId);
      scrubTo(ev);
      ev.preventDefault();
    });
    svg.addEventListener('pointermove', function (ev) { if (dragging) scrubTo(ev); });
    function stop() { if (dragging) { dragging = false; slider.dispatchEvent(new Event('change', { bubbles: true })); } }
    svg.addEventListener('pointerup', stop);
    svg.addEventListener('pointercancel', stop);
  }
})();
