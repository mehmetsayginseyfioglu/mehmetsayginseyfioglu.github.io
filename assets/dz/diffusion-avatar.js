/*!
 * diffusion-avatar.js v4.0.0
 * A profile photo that samples itself out of Gaussian noise, with a "sample" button and a denoising slider
 * under it, and (optional, new in v4) a tiny 3-D energy landscape: a toy diffusion model whose modes are the
 * images, sampled with the exact probability-flow ODE on the same clock as the photo. Vanilla JS, no
 * dependencies. Auto-initialises every `.dz-avatar[data-src]` on DOMContentLoaded (or at once if the DOM is
 * already parsed). Full reference: this header; NOTES.md and the site's README.md (The avatar) are the guides.
 *
 * Markup (the controls and the landscape are optional; they stay hidden unless the effect works):
 *   <figure class="dz-figure">
 *     <div class="dz-avatar" data-src="images/saygin.png" data-srcs="images/saygin2.jpg"
 *          data-thumbs="images/thumbs/saygin2.jpg"><img src="images/saygin.png" alt="..."></div>
 *     <div class="dz-controls" hidden>
 *       <div class="dz-landscape" aria-hidden="true"></div>
 *       <button type="button" class="dz-play">sample</button>
 *       <input class="dz-slider" type="range" min="0" max="1000" step="1" value="1000"
 *              aria-label="Denoising progress: left = noise, right = photo" aria-valuetext="t = 0">
 *       <output class="dz-t" aria-live="off">t = 0</output>
 *     </div>
 *   </figure>
 *
 * The slider runs left to right: its value is the progress 1000 - t, so the left end is pure noise
 * (t = 1000), the right end is the photo (t = 0), and the thumb travels to the right while an image is
 * sampled. The readout and aria-valuetext say "t = N".
 *
 * Options (data-* on .dz-avatar; numbers are parsed with Number() and clamped, anything that is not a
 * finite number falls back to the default; enums fall back to the default):
 *   data-src (required)   the photo, normally the <img>'s own file
 *   data-mode             "particles" (default) | "pixels" (the v2 pixel-noise look)
 *   data-srcs             extra images: space-separated, same-origin relative paths (anything with a scheme,
 *                         a leading // or a backslash is ignored; at most 8), centre-cropped to the avatar.
 *                         With a landscape they are the toy model's other modes: each run flows into the image
 *                         whose well its trajectory ends in (the first reveal always forms data-src), and an
 *                         image is fetched only when it is a run's destination. Without a landscape: v3's
 *                         cycle (each "sample" flows into the next image; all load on the first press).
 *   data-thumbs           landscape: tiny thumbnails for data-srcs, same positions and rules ("-" = none);
 *                         without one, that image itself is fetched (on idle) for its thumbnail
 *   data-weights          landscape: mixture weights, data-src first, then data-srcs (uniform when missing
 *                         or invalid; each is kept >= 5% of the largest, so every image can appear)
 *   data-loop             "true" | "false": sample again on its own after each run (default: on when there is a
 *                         landscape and autoplay is on); never under prefers-reduced-motion
 *   data-hold             loop: ms the result stays before the next run (2800; 1000-30000)
 *   data-resume           loop: ms after the last interaction before it takes over again (8000; 2000-60000)
 *   data-duration         run length in ms (particles 2500, pixels 1875: half of v3's; 1000-20000)
 *   data-spacing          particles: CSS px between points (2; 1.5-6; at most 16000 points)
 *   data-spread           particles: std of the noise cloud, as a fraction of half the box (0.4; 0.2-0.8)
 *   data-swirl            particles: total turn of the noise over a run, degrees (50; 0-80)
 *   data-trail            particles: faint afterglow while a run animates, time constant in ms (50; 0-200; 0 = off)
 *   data-grain / data-drift / data-noise-gain   pixels: as v2 (2.25 CSS px, 0.45 rad/s, 0.85)
 *   data-seed (random, 1 to 2^32-1), data-freeze (0-1: one static frame at t = round(1000 * value)),
 *   data-autoplay ("false": no first-view reveal), data-crossorigin (anonymous | use-credentials),
 *   data-label (aria-label when the avatar itself is the button).
 * Events (bubbling CustomEvents on .dz-avatar): dz:ready {mode}, dz:start {reason: reveal | sample | auto |
 *   scrub, image}, dz:step {t}, dz:settle {after: run | scrub | reset | fallback, image}, dz:fallback {reason}.
 *   With a landscape, dz:start's image is already the run's destination.
 * API: window.DiffusionAvatar = { init, sample, replay, setT, inspect, abar, version, T }.
 *
 * Schedule: the cosine schedule of Nichol & Dhariwal (2021) over T = 1000 steps; a = sqrt(abar_t),
 * b = sqrt(1 - abar_t).
 *
 * Particles (default). The photo is a grid of points, one per `spacing` CSS px cell. Point i has a target
 * position x0_i (its cell centre, in coordinates centred on the box), a target colour c0_i (the photo
 * averaged over the cell) and FIXED noise: eps_i ~ N(0, I) in 2D and a colour noise eta_i (mostly
 * luminance, a little colour: muted). At timestep t
 *
 *     x_t = a * x0 + b * sigma * R(theta_t) * eps,     sigma = spread * half box,  theta_t = swirl * (1 - a)
 *     c_t = clip(mid + a * (c0 - mid) + b * eta)
 *
 * so every point glides along one fixed smooth path (deterministic, probability-flow / DDIM style): no
 * jitter, no flicker. Points are drawn as small squares into an ImageData buffer (transparent around
 * them). They start one device px smaller than their cell and grow to two px larger (per-point
 * thresholds rising with the draw order, so coverage grows smoothly and a small point never sits inside
 * a bigger one); near t = 0 the crisp photo fades in. A run first dissolves what was on screen into the
 * still cloud (0.2 s), then maps its clock u in [0, 1] to t through the noise level
 * b(u) = 1 - smootherstep(u): the travel and the forming of the face take most of the run instead of its
 * last tenth. While a run animates, each frame is blended over the previous one with weight
 * 1 - exp(-dt / data-trail): a faint afterglow that smooths the motion (the slider and the last frame are
 * always exact).
 *
 * Several images (data-srcs). All images share the grid, so a run only changes the target colours: the
 * cloud at t = 1000 carries no image, and fresh noise flows into whichever image is the run's.
 *
 * Pixels (data-mode="pixels", unchanged from v2). Per pixel and channel, in [-1, 1],
 * x_t = a * x0_hat(t) + g * b * eps, with a coarse-to-fine x0_hat (blur pyramid) and a noise field that
 * turns slowly (eps(phi) = cos(phi) epsA + sin(phi) epsB) only while a run animates.
 *
 * Landscape (v4, `.dz-landscape` in the controls). The toy data distribution is a 2-D Gaussian mixture with
 * one mode per image: data-src at the left, the next one at the right (more images: left to right, zig-zag), each
 * with sigma_0 = 0.32, in a domain of [-2.4, 2.4] x [-1.3, 1.3] where the prior is N(0, I). Under the VP
 * forward process the marginal stays a mixture, p_t = sum_k w_k N(a mu_k, (abar_t sigma_0^2 + 1 - abar_t) I),
 * so E[x_0 | x_t] (Tweedie) and the score are closed-form, and a run samples it exactly: x_T ~ N(0, I) (kept
 * to the visible domain), then the probability-flow ODE (DDIM, eta = 0) over 56 steps uniform in t, all
 * computed when the run starts. The well its end point lies in decides the image the photo flows into. The
 * first reveal rejection-samples x_T until it ends in data-src's mode; later runs are random, so the other
 * photos appear as often as their weights say. The surface is z = -log p_t (minus its minimum, shown as
 * 1 - exp(-E / 3)) on a 28 x 18 grid, a hairline wireframe with hidden lines removed (rows near to far
 * against a floating horizon), seen by a fixed oblique camera that sways a few degrees only while a run
 * animates. A new run first eases the surface back to the bowl (0.4 s) while the ball is swapped. As t falls the
 * one broad bowl splits into one well per image. Each image floats over its well as a small round billboard;
 * the one the ball is heading for grows and gets an accent ring as the posterior commits to it. The ball
 * (accent, soft glow, fading trail) follows the stored trajectory on the photo's t clock, so the slider
 * scrubs both. The landscape is created lazily (an idle callback after the first reveal has started), its
 * extra thumbnails load then, and it draws only when something changes.
 *
 * Auto-loop (v4): after a run settles, hold data-hold ms (a timer: no frames), then sample again, forever.
 * An automatic run never lands on the same image a 4th time in a row (x_T is then rejection-sampled into
 * another well, as for the first reveal), so every photo comes up within a few runs; presses are unconditioned.
 * Paused off screen, in a hidden tab and while the keyboard focus is in the controls; an interaction
 * (sample, the slider, a click on the photo or the landscape) takes over, and the loop resumes data-resume
 * ms after the last one. Reduced motion: no loop and no reveal; the landscape stays at t = 0 with the ball in
 * the photo's well, and "sample" cross-fades the photo and the ball to the destination of a new trajectory.
 *
 * Fallback. If the photo cannot be read back (file://, a cross-origin photo without CORS, a tainted
 * canvas, any error), the component removes what it added: the plain <img> stays and the controls stay
 * hidden. An extra image that fails is skipped (with a landscape: its mode is removed). If the landscape
 * cannot draw, it is hidden and the avatar carries on.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const win = window;
  const doc = document;
  if (win.DiffusionAvatar) return;

  /* ------------------------------------------------------------ constants -- */
  const VERSION = '4.1.0';
  const T = 1000;               // diffusion timesteps
  const COS_S = 0.008;          // cosine-schedule offset s
  const MAX_SIDE = 420;         // cap on the internal render size (device px per side)
  const MAX_DPR = 2;
  const MAX_GRID = 200;         // pixels: max noise cells per side
  const DETAIL = 60;            // pixels: px of detail resolved per unit sqrt(SNR)
  const MAX_DT = 250;           // longest frame gap (ms) honoured; longer gaps pause the run instead
  const GENTLE = 1.5;           // reduced motion: user-started runs last 1.5x longer
  const REVEAL_RATIO = 0.25;    // visible fraction that triggers the first reveal
  const HALF_PI = Math.PI / 2;
  const TAU = 2 * Math.PI;
  const LABEL = 'Sample the photo from noise';
  const SLIDER_LABEL = 'Denoising progress: left = noise, right = photo';
  const V2_SLIDER_LABEL = 'Diffusion timestep (0 = photo, 1000 = pure noise)';   // replaced (its direction changed)
  const LUT_BITS = 12;
  const LUT_N = 1 << LUT_BITS;
  const FADE_MS = 200;          // a run starts with a cross-fade from what was on screen (v3: 400)
  const MAX_EXTRA = 8;          // data-srcs entries honoured
  const MAX_POINTS = 16000;     // particles: the spacing grows for very large avatars
  const MID = 127.5;            // particles: colour the noise is centred on
  const NOISE_LUM = 0.3 * 127.5;      // colour-noise std shared by R, G, B (brightness)...
  const NOISE_CHROMA = 0.15 * 127.5;  // ...plus a little per channel: muted, never harsh
  const CRISP_HI = 0.04;        // particles: noise level b at which the crisp photo starts fading in...
  const CRISP_LO = 0.004;       // ...and where it is fully in
  const LITTLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;   // byte order of the pixel words
  // landscape: the toy model and its view
  const LX = 2.4, LY = 1.3;     // domain [-LX, LX] x [-LY, LY], in data units (the prior is N(0, I))
  const MODE_D = 1.2;           // two images: modes at (-D, 0) (data-src) and (D, 0)
  const MODE_S0 = 0.32;         // sigma_0 of every mode
  const ODE_N = 56;             // DDIM steps (eta = 0), uniform in t
  const GX = 28, GY = 18;       // surface grid (vertices)
  const ELEV = 34 * Math.PI / 180, SIN_E = Math.sin(ELEV), COS_E = Math.cos(ELEV);   // camera elevation
  const YAW0 = -8 * Math.PI / 180, YAW_AMP = 5 * Math.PI / 180, YAW_MS = 24000;      // slow sway while a run animates
  const PERSP = 0.2;            // weak perspective: the near edge 25% wider than the far one
  const HGT = 1.1;              // surface height (data units)
  const ECAP = 3;               // display height 1 - exp(-E / ECAP), E = -log p_t - min (nats)
  const THUMB_Z = 1.45;         // billboards float at THUMB_Z * HGT over their wells
  const LINE_A = [0.32, 0.28, 0.25, 0.22, 0.19, 0.16];   // line opacity by depth group, near to far (hairlines)
  const TRAIL_G = 8;            // opacity steps of the ball's trail
  const XF_MS = 900;            // reduced motion: the cross-fade of a sample
  const HANDOVER_MS = 400;      // landscape: a new run first eases the surface back to the bowl and swaps the ball
  const HOLD_MS = 2800, RESUME_MS = 8000;   // auto-loop defaults
  const MAX_STREAK = 3;         // auto-loop: at most this many runs in a row into the same image

  /* ------------------------------------------------------------- schedule -- */
  function cos2(u) { const c = Math.cos(u * Math.PI / 2); return c * c; }
  const F0 = cos2(COS_S / (1 + COS_S));

  /** abar(t) of the cosine schedule; abar(0) = 1 (clean), abar(T) = 0 (pure noise). */
  function abar(t) {
    if (!(t > 0)) return 1;
    if (t >= T) return 0;
    return Math.min(1, cos2((t / T + COS_S) / (1 + COS_S)) / F0);
  }
  function snr(t) { const a = abar(t); return a >= 1 ? Infinity : a / (1 - a); }

  /** Inverse of abar(): the (continuous) t at which abar_t = ab. */
  function tOfAbar(ab) {
    if (!(ab < 1)) return 0;
    if (!(ab > 0)) return T;
    const v = Math.min(1, Math.sqrt(ab * F0));
    return clamp(T * ((1 + COS_S) * Math.acos(v) / HALF_PI - COS_S), 0, T);
  }

  /** Pixels (v2): reverse-run timestep at progress u in [0, 1], T -> 0 with a sine ease-in-out. */
  function runT(u) { return u >= 1 ? 0 : T * (0.5 + 0.5 * Math.cos(Math.PI * u)); }

  /** Particles: the noise level falls as b(u) = 1 - smootherstep(u) (smooth at both ends), t follows. */
  function runTParticles(u) {
    if (u >= 1) return 0;
    if (!(u > 0)) return T;
    const b = 1 - u * u * u * (u * (u * 6 - 15) + 10);
    return tOfAbar(1 - b * b);
  }

  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function smooth01(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }
  /** Weight of the crisp photo at noise level b (0 above CRISP_HI, 1 below CRISP_LO). */
  function crispWeight(b) { return 1 - smooth01((b - CRISP_LO) / (CRISP_HI - CRISP_LO)); }
  const HAS_PERF = !!(win.performance && win.performance.now);   // same clock as rAF timestamps
  const perfNow = HAS_PERF ? () => win.performance.now() : () => Date.now();

  /* ---------------------------------------------- Gaussian inverse-CDF LUT -- */
  // Acklam's rational approximation of the probit function (|rel. err| < 1.2e-9).
  function probit(p) {
    const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.3577518672690, -30.66479806614716, 2.506628277459239];
    const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    const lo = 0.02425;
    let q, r;
    if (p < lo || p > 1 - lo) {
      q = Math.sqrt(-2 * Math.log(p < lo ? p : 1 - p));
      const v = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
                ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
      return p < lo ? v : -v;
    }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
           (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const GAUSS = (function () {
    const g = new Float32Array(LUT_N);
    let ss = 0;
    for (let i = 0; i < LUT_N; i++) { const v = probit((i + 0.5) / LUT_N); g[i] = v; ss += v * v; }
    const k = 1 / Math.sqrt(ss / LUT_N);           // exact unit variance
    for (let i = 0; i < LUT_N; i++) g[i] *= k;
    return g;
  })();

  function randomSeed() {
    try {
      if (win.crypto && win.crypto.getRandomValues) {
        const u = new Uint32Array(1); win.crypto.getRandomValues(u); return u[0] || 1;
      }
    } catch (e) { /* fall through */ }
    return (Math.random() * 4294967295) >>> 0 || 1;
  }

  /** Numeric data-attribute; anything that is not a finite number yields `def`. */
  function numAttr(el, name, def, lo, hi) {
    const raw = el.getAttribute(name);
    if (raw === null || raw.trim() === '') return def;
    const v = Number(raw);
    return isFinite(v) ? clamp(v, lo, hi) : def;
  }

  function tokens(raw) { return typeof raw === 'string' && raw.trim() ? raw.trim().split(/\s+/) : []; }

  /**
   * One data-srcs / data-thumbs token: a same-origin relative path. A token with a scheme ("x:"), a leading
   * "//" (or any backslash), "-", or one that does not resolve to this page's origin over http(s) gives null.
   */
  function safeUrl(p) {
    if (!p || p === '-' || /^[a-z][a-z0-9+.-]*:/i.test(p) || p.indexOf('//') === 0 || p.indexOf('\\') >= 0) return null;
    let u;
    try { u = new URL(p, doc.baseURI); } catch (e) { return null; }
    if (!/^https?:$/.test(u.protocol) || u.origin !== win.location.origin) return null;
    return u;
  }

  /** A data-weights token: a finite number >= 0, else NaN. */
  function weightOf(tok) {
    if (tok === undefined || tok === '') return NaN;
    const v = Number(tok);
    return isFinite(v) && v >= 0 ? Math.min(v, 1e6) : NaN;
  }

  function parseObjectPosition(str) {
    const out = [0.5, 0.5];
    const parts = String(str || '').trim().split(/\s+/);
    if (parts.length !== 2) return out;
    for (let i = 0; i < 2; i++) {
      const p = parts[i];
      if (/^-?[\d.]+%$/.test(p)) { const v = parseFloat(p); if (isFinite(v)) out[i] = clamp(v / 100, 0, 1); }
      else if (p === 'left' || p === 'top') out[i] = 0;
      else if (p === 'right' || p === 'bottom') out[i] = 1;
    }
    return out;
  }

  /**
   * Reduces a crop of `src` in steps of at most 2x until one more draw reaches w x h, so that big images
   * (whatever the browser's imageSmoothingQuality does) are averaged instead of aliased. Returns the
   * source to draw from; the intermediate canvases go to `scratch` (released by the caller).
   */
  function reduceFor(src, sx, sy, sw, sh, w, h, scratch) {
    while (sw > 2 * w + 1 && sh > 2 * h + 1) {
      const nw = Math.max(w, Math.round(sw / 2)), nh = Math.max(h, Math.round(sh / 2));
      const c = makeCanvas(nw, nh); scratch.push(c);
      const x = c.getContext('2d');
      x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
      x.drawImage(src, sx, sy, sw, sh, 0, 0, nw, nh);
      src = c; sx = 0; sy = 0; sw = nw; sh = nh;
    }
    return { src: src, sx: sx, sy: sy, sw: sw, sh: sh };
  }

  function makeCanvas(w, h) {
    const c = doc.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  function release(c) { if (c) { c.width = 0; c.height = 0; } }
  function opaque(data) { for (let i = 3; i < data.length; i += 4) data[i] = 255; }
  function packRGB(src, n) {
    const out = new Uint8Array(n * 3);
    for (let i = 0, j = 0, m = n * 4; i < m; i += 4, j += 3) {
      out[j] = src[i]; out[j + 1] = src[i + 1]; out[j + 2] = src[i + 2];
    }
    return out;
  }

  const mqReduce = win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function reducedMotion() { return !!(mqReduce && mqReduce.matches); }

  /* ----------------------------------------------------------- toy model -- */
  /**
   * The landscape's data distribution: one isotropic Gaussian per image (`imgs`: image indices, data-src
   * first). Two modes sit left / right; more go left to right in a zig-zag (sigma_0 shrinks if they get close).
   * `ws`: raw weights (NaN = unset; any unset one means uniform).
   */
  function makeModel(imgs, ws, nImages) {
    const K = imgs.length, mu = new Float64Array(2 * K), w = new Float64Array(K), lw = new Float64Array(K);
    let ok = K > 0, mx = 0;
    for (let k = 0; k < K; k++) { if (!(ws[k] >= 0)) ok = false; else if (ws[k] > mx) mx = ws[k]; }
    if (!(mx > 0)) ok = false;
    let tot = 0;
    for (let k = 0; k < K; k++) { w[k] = ok ? Math.max(ws[k], 0.05 * mx) : 1; tot += w[k]; }
    for (let k = 0; k < K; k++) { w[k] /= tot; lw[k] = Math.log(w[k]); }
    let s0 = MODE_S0;
    if (K === 2) { mu[0] = -MODE_D; mu[2] = MODE_D; }
    else if (K > 2) {
      // left to right, alternately nearer and farther, so every billboard keeps its own place on screen
      for (let k = 0; k < K; k++) { mu[2 * k] = 1.55 * (2 * k / (K - 1) - 1); mu[2 * k + 1] = k % 2 ? 0.45 : -0.25; }
      let dmin = Infinity;
      for (let i = 0; i < K; i++) {
        for (let j = i + 1; j < K; j++) dmin = Math.min(dmin, Math.hypot(mu[2 * i] - mu[2 * j], mu[2 * i + 1] - mu[2 * j + 1]));
      }
      s0 = Math.min(s0, 0.3 * dmin);
    }
    const mode = new Int16Array(nImages).fill(-1);
    for (let k = 0; k < K; k++) mode[imgs[k]] = k;
    return { K: K, img: imgs.slice(), mode: mode, mu: mu, w: w, lw: lw, s2: s0 * s0, L: new Float64Array(K) };
  }

  /** L[k] = log w_k - |x - a mu_k|^2 / (2 v) (log posterior up to a constant), with iv = 1 / (2 v); returns max L. */
  function logits(M, x, y, a, iv) {
    const mu = M.mu, L = M.L;
    let m = -Infinity;
    for (let k = 0; k < M.K; k++) {
      const dx = x - a * mu[2 * k], dy = y - a * mu[2 * k + 1];
      const l = M.lw[k] - (dx * dx + dy * dy) * iv;
      L[k] = l;
      if (l > m) m = l;
    }
    return m;
  }

  /** -log p_t(x, y) up to a constant (log-sum-exp), for a = sqrt(abar_t), iv = 1 / (2 v_t). */
  function energyAt(M, x, y, a, iv) {
    const m = logits(M, x, y, a, iv), L = M.L;
    let s = 0;
    for (let k = 0; k < M.K; k++) s += Math.exp(L[k] - m);
    return -(m + Math.log(s));
  }

  /**
   * Probability-flow ODE (DDIM, eta = 0) from x_T = (x, y): ODE_N steps, uniform in t. Each step uses the exact
   * posterior mean x0 = E[x_0 | x_t] = sum_k r_k (mu_k + (a s0^2 / v) (x_t - a mu_k)) and the noise it implies,
   * eps = (x_t - a x0) / b, then x_t' = a' x0 + b' eps. Returns x at t_i = T (1 - i / N), i = 0..N.
   */
  function solvePath(M, x, y) {
    const N = ODE_N, P = new Float64Array(2 * N + 2), mu = M.mu, L = M.L, K = M.K;
    P[0] = x; P[1] = y;
    for (let i = 0; i < N; i++) {
      const ab = abar(T * (1 - i / N)), a = Math.sqrt(ab), b = Math.sqrt(1 - ab);
      const v = ab * M.s2 + 1 - ab, g = a * M.s2 / v;
      const m = logits(M, x, y, a, 0.5 / v);
      let s = 0, px = 0, py = 0;
      for (let k = 0; k < K; k++) {
        const r = Math.exp(L[k] - m);
        s += r;
        px += r * (mu[2 * k] + g * (x - a * mu[2 * k]));
        py += r * (mu[2 * k + 1] + g * (y - a * mu[2 * k + 1]));
      }
      px /= s; py /= s;
      const ex = (x - a * px) / b, ey = (y - a * py) / b;
      const abn = abar(T * (1 - (i + 1) / N)), an = Math.sqrt(abn), bn = Math.sqrt(1 - abn);
      x = an * px + bn * ex; y = an * py + bn * ey;
      P[2 * i + 2] = x; P[2 * i + 3] = y;
    }
    return P;
  }

  /** The mode an end point belongs to (the posterior at t = 0). */
  function basinOf(M, x, y) {
    logits(M, x, y, 1, 0.5 / M.s2);
    let best = 0;
    for (let k = 1; k < M.K; k++) if (M.L[k] > M.L[best]) best = k;
    return best;
  }

  /** Point of a stored trajectory at continuous t (Catmull-Rom through the steps). */
  function pathAt(P, t, out) {
    const N = ODE_N, s = clamp((T - t) / T * N, 0, N);
    let i = Math.floor(s);
    if (i >= N) i = N - 1;
    const f = s - i, f2 = f * f, f3 = f2 * f;
    const i0 = i > 0 ? i - 1 : 0, i3 = i + 2 <= N ? i + 2 : N;
    for (let c = 0; c < 2; c++) {
      const p0 = P[2 * i0 + c], p1 = P[2 * i + c], p2 = P[2 * i + 2 + c], p3 = P[2 * i3 + c];
      out[c] = p1 + 0.5 * (f * (p2 - p0) + f2 * (2 * p0 - 5 * p1 + 4 * p2 - p3) + f3 * (3 * (p1 - p2) + p3 - p0));
    }
    return out;
  }

  /** Camera: yaw (cos c, sin s) about the vertical, the fixed elevation, weak perspective. Screen y points down; out[2] = depth. */
  function view(x, y, z, c, s, out) {
    const xr = x * c - y * s, yr = x * s + y * c, p = 1 / (1 + PERSP * yr / LY);
    out[0] = xr * p; out[1] = -(yr * SIN_E + z * COS_E) * p; out[2] = yr;
    return out;
  }

  /** A round thumbnail (px x px, transparent corners) of a square crop: `zoom` of the short side, `ay` its vertical anchor. */
  function circleThumb(src, px, zoom, ay, c) {
    const nw = src.naturalWidth || src.width, nh = src.naturalHeight || src.height;
    if (!(nw > 0 && nh > 0)) return null;
    const side = Math.min(nw, nh) * zoom, sx = (nw - side) / 2, sy = (nh - side) * ay;
    if (!c) c = makeCanvas(px, px);
    else { c.width = px; c.height = px; }
    const x = c.getContext('2d');
    if (!x) return null;
    const scratch = [];
    try {
      const r = reduceFor(src, sx, sy, side, side, px, px, scratch);
      x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
      x.beginPath(); x.arc(px / 2, px / 2, px / 2, 0, TAU); x.clip();
      x.drawImage(r.src, r.sx, r.sy, r.sw, r.sh, 0, 0, px, px);
    } finally {
      for (const s of scratch) release(s);
    }
    return c;
  }

  function rgbOf(s) {
    if (s[0] === '#' && s.length >= 7) return [parseInt(s.substr(1, 2), 16), parseInt(s.substr(3, 2), 16), parseInt(s.substr(5, 2), 16)];
    const m = s.match(/[\d.]+/g);
    return m && m.length >= 3 ? [+m[0], +m[1], +m[2]] : [90, 110, 160];
  }
  function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (Math.round(a * 1000) / 1000) + ')'; }

  /* ------------------------------------------------------------ instances -- */
  const byEl = new WeakMap();
  const byLand = new WeakMap();
  const live = new Set();
  let io = null, ro = null, uid = 0;

  class Avatar {
    constructor(el) {
      this.el = el;
      this.img = el.querySelector('img');
      const fig = el.closest ? el.closest('.dz-figure') : null;
      let ctl = fig ? fig.querySelector('.dz-controls') : null;
      if (!ctl) {
        const nx = el.nextElementSibling;
        if (nx && nx.classList && nx.classList.contains('dz-controls')) ctl = nx;
      }
      this.ctl = ctl;
      this.btn = ctl ? ctl.querySelector('button.dz-play') : null;
      const sl = ctl ? ctl.querySelector('input.dz-slider') : null;
      this.slider = (sl && sl.type === 'range') ? sl : null;
      this.readout = ctl ? ctl.querySelector('.dz-t') : null;
      this.src = el.getAttribute('data-src') || '';

      const mode = (el.getAttribute('data-mode') || '').trim().toLowerCase();
      this.kind = (mode === 'pixels' || mode === 'pixel') ? 'pixels' : 'particles';
      const fz = numAttr(el, 'data-freeze', NaN, 0, 1);
      this.frozen = fz === fz;
      this.freezeT = this.frozen ? Math.round(fz * T) : 0;
      this.duration = numAttr(el, 'data-duration', this.kind === 'pixels' ? 1875 : 2500, 1000, 20000);
      this.grain = numAttr(el, 'data-grain', 2.25, 1, 8);
      this.drift = numAttr(el, 'data-drift', 0.45, 0, 1.5);
      this.gain = numAttr(el, 'data-noise-gain', 0.85, 0.5, 1);
      this.spacing = numAttr(el, 'data-spacing', 2, 1.5, 6);
      this.trail = numAttr(el, 'data-trail', 50, 0, 200);      // afterglow time constant (ms), 0 = off
      this.splatCv = null; this.glow = false; this.glowOk = false; this.glowDt = 16.7;
      this.spread = numAttr(el, 'data-spread', 0.4, 0.2, 0.8);
      this.swirl = numAttr(el, 'data-swirl', 50, 0, 80) * Math.PI / 180;
      this.autoplay = el.getAttribute('data-autoplay') !== 'false';
      const seed = numAttr(el, 'data-seed', NaN, 1, 4294967295);
      // frozen frames share one default seed, so a row of them shows one trajectory (same noise, varying t)
      this.seed = ((seed === seed) ? Math.floor(seed) : this.frozen ? 0x2f6b1d3 : randomSeed()) >>> 0 || 0x9e3779b9;
      this.rng = this.seed;
      // extra images with their thumbnail and weight: data-srcs / data-thumbs / data-weights by position
      const srcT = this.frozen ? [] : tokens(el.getAttribute('data-srcs'));
      const thT = tokens(el.getAttribute('data-thumbs')), wT = tokens(el.getAttribute('data-weights'));
      this.extras = [];
      for (let i = 0; i < srcT.length && this.extras.length < MAX_EXTRA; i++) {
        const u = safeUrl(srcT[i]);
        if (u) this.extras.push({ url: u, thumb: safeUrl(thT[i]), w: weightOf(wT[i + 1]) });
      }
      this.w0 = weightOf(wT[0]);
      // v4: the landscape (a placeholder in the controls), its toy sampler and the auto-loop
      this.landEl = ctl && !this.frozen ? ctl.querySelector('.dz-landscape') : null;
      this.sampler = !!this.landEl;  // destinations come from the toy model's trajectories
      const lp = (el.getAttribute('data-loop') || '').trim().toLowerCase();
      this.loopOn = !this.frozen && (lp === 'true' || lp === 'on' ? true : lp === 'false' || lp === 'off' ? false : this.sampler && this.autoplay);
      this.hold = numAttr(el, 'data-hold', HOLD_MS, 1000, 30000);
      this.resumeMs = numAttr(el, 'data-resume', RESUME_MS, 2000, 60000);
      this.model = null;            // Gaussian mixture over the images
      this.path = null;             // current trajectory: x at t_i = T (1 - i / N)
      this.dest = 0;                // image it ends in
      this.lastDest = -1; this.streak = 0;   // the loop's run of identical destinations
      this.prev = null;             // what the landscape showed when this run started {path, t, dest, em}
      this.lxLeft = 0; this.lxDur = 0;   // landscape hand-over from `prev` (ms)
      this.xrng = (this.seed ^ 0x85ebca6b) >>> 0 || 0x6d2b79f5;   // x_T stream (the particle noise keeps v3's)
      this.xfade = false;           // reduced motion: this run is a cross-fade at t = 0
      this.land = null;             // the renderer, created lazily
      this.landState = 'off';       // off | wait | ready | failed
      this.landTimer = 0; this.landIdle = false; this.landDirty = false; this.landInView = false; this.landRz = 0;
      this.yawPhase = 0;
      this.loopTimer = 0; this.loopDue = false; this.lastUser = -1e9; this.kbFocus = false;
      this.landStats = { initMs: 0, plans: 0, tries: 0 };

      this.mode = 'init';           // init | live | failed
      this.ready = false;
      this.loading = false;
      this.source = null;
      this.images = [];             // [{url, main, state: idle | loading | ready | failed, im, cols, crisp, thumb, w}]
      this.target = 0;              // image the run flows into (and the one shown at rest)
      this.want = -1;               // image a run is waiting for (still loading), -1 = none
      this.extrasAsked = false;
      this.pending = false;         // static pure-noise placeholder shown before the first reveal (only when the photo had not decoded yet)
      this.t = 0;                   // current timestep (continuous)
      this.shownT = null;           // last integer t written to the readout / slider
      this.running = false;         // a reverse run (reveal / sample / auto) is in progress
      this.reason = '';
      this.elapsed = 0;             // run clock (ms), paused while hidden, off-screen or waiting for an image
      this.runDur = this.duration;
      this.runDrift = this.drift;
      this.still = false;           // particles under reduced motion: points keep their place, colours denoise
      this.fromSrc = null;          // what was on screen when the run started (cross-faded out)
      this.fromCv = null;
      this.fadeDur = 0; this.fadeLeft = 0;
      this.engaged = false;         // between dz:start and dz:settle
      this.revealed = !this.autoplay || this.frozen;
      this.pendingSample = false;
      this.requested = -1;            // image a click asked for (sampleTo); -1 = any
      this.interactive = false;
      this.inView = !('IntersectionObserver' in win);
      this.revealable = this.inView;
      this.raf = 0; this.last = 0;
      this.dirty = false;           // a frame must be drawn
      // pixels
      this.phi = 0; this.mixedPhi = NaN;
      this.fa = null; this.fb = null; this.eps = null;
      this.levels = null; this.levelsKey = ''; this.colMap = null; this.rowMap = null;
      // particles
      this.pts = null; this.buf32 = null; this.sigma = 0;
      this.cssW = 0; this.cssH = 0; this.W = 0; this.H = 0; this.NW = 0; this.NH = 0;
      this.frame = null;
      this.stale = true;
      this.added = {};
      this.rzTimer = 0;
      this.stats = { renders: 0, avgMs: 0, maxMs: 0, lastMs: 0, buildMs: 0, builds: 0, fields: 0 };
      this._tick = (now) => this.guard(() => this.tick(now));
      this._loop = () => this.guard(() => this.onLoop());
    }

    /* ---------------------------------------------------------- lifecycle -- */
    setup() {
      const el = this.el;
      if (!this.src) { this.fail('missing data-src'); return; }
      let url;
      try { url = new URL(this.src, doc.baseURI); } catch (e) { this.fail('invalid data-src'); return; }
      const cors = el.getAttribute('data-crossorigin');
      this.cors = cors === null ? null : (cors === 'use-credentials' ? 'use-credentials' : 'anonymous');
      // Pixels that cannot be read back: keep the plain <img> at once (no noise flash first).
      if (win.location.protocol === 'file:' || url.protocol === 'file:') { this.fail('file:// (canvas would be tainted)'); return; }
      const sameOrigin = url.origin === win.location.origin || url.protocol === 'data:' || url.protocol === 'blob:';
      if (!sameOrigin && !(this.cors && /^https?:$/.test(url.protocol))) { this.fail('cross-origin photo without data-crossorigin'); return; }
      this.url = url;
      this.crossOrigin = sameOrigin ? null : this.cors;
      const blank = () => ({ im: null, cols: null, colsKey: '', crisp: null, crispKey: '' });
      this.images.push(Object.assign(blank(), { url: url, main: true, state: 'loading', thumb: null, w: this.w0 }));
      for (const x of this.extras) this.images.push(Object.assign(blank(), { url: x.url, main: false, state: 'idle', thumb: x.thumb, w: x.w }));
      if (this.sampler) this.rebuildModel();

      const cv = doc.createElement('canvas');
      cv.width = 1; cv.height = 1;   // sized by allocate() once laid out
      cv.className = 'dz-canvas';
      cv.setAttribute('aria-hidden', 'true');
      const ctx = cv.getContext('2d', { alpha: this.kind === 'particles' });
      if (!ctx) throw new Error('2d canvas unavailable');
      el.appendChild(cv);
      this.canvas = cv; this.ctx = ctx;
      el.classList.add(this.kind === 'particles' ? 'dz-particles' : 'dz-pixels');
      if (this.img) this.img.setAttribute('draggable', 'false');

      if (this.frozen) {
        el.classList.add('dz-frozen');
      } else {
        el.addEventListener('click', (e) => this.guard(() => this.onClick(e)));
        el.addEventListener('keydown', (e) => this.guard(() => this.onKey(e)));
        const ctl = this.ctl;
        if (ctl) {
          ctl.classList.add('dz-reserve');   // keep its space (still hidden): no layout shift later
          ctl.addEventListener('focusin', (e) => this.guard(() => this.onFocus(e, true)));
          ctl.addEventListener('focusout', (e) => this.guard(() => this.onFocus(e, false)));
        }
        if (this.btn) this.btn.addEventListener('click', () => this.guard(() => this.sample()));
        const sl = this.slider;
        if (sl) {
          if (sl.min !== '0') sl.min = '0';
          if (sl.max !== String(T)) sl.max = String(T);
          if (sl.step !== '1') sl.step = '1';
          // value = progress = 1000 - t (left = noise, right = photo); keep a page's own label unless it is v2's
          const lab = sl.getAttribute('aria-label');
          if ((lab === null && !sl.hasAttribute('aria-labelledby')) || lab === V2_SLIDER_LABEL) sl.setAttribute('aria-label', SLIDER_LABEL);
          sl.addEventListener('input', () => this.guard(() => this.onSlider()));
          // grabbing the thumb during a run takes over at once (even before the value changes)
          sl.addEventListener('pointerdown', () => this.guard(() => { this.userAction(); if (this.running) this.scrubTo(Math.round(this.t)); }));
        }
        const le = this.landEl;
        if (le) {
          ctl.classList.add('dz-has-land');
          byLand.set(le, this);
          le.title = 'Click a photo to generate it';
          le.addEventListener('click', (e) => this.guard(() => {
            if (this.landState !== 'ready' || (e && e.button)) return;
            const k = this.land ? this.land.hitBillboard(e) : -1;   // the billboard under the pointer, if any
            if (k >= 0 && this.model) this.sampleTo(this.model.img[k]); else this.sample();
          }));
        }
      }
      observe(this);
      this.measure();

      if (this.frozen) {
        this.t = this.freezeT;
        this.setShown(this.t);
        if (this.t > 0) this.load();
      } else if (!reducedMotion() && this.autoplay) {
        const img = this.img;
        if (img && img.naturalWidth > 0) {
          // This script is deferred, so the photo (even a partly loaded progressive JPEG) may already be on
          // screen: never cut from it to noise. Keep it (t = 0) until the reveal starts; the run then
          // cross-fades from it (particles: inside the canvas; pixels: the canvas's 0.3 s opacity fade).
          this.t = 0;
          this.setShown(0);
        } else {
          // Photo not decoded yet: a static pure-noise placeholder, so the photo never flashes before the reveal.
          this.t = T;
          this.pending = true;
          el.classList.add('dz-pending');
          if (this.cssW) { this.allocate(); this.render(); }
        }
        this.load();
      } else {
        this.t = 0;
        this.revealed = true;
        this.setShown(0);
        this.load();                 // the slider and the sample button need the pixels
      }
    }

    load() {
      if (this.loading || this.source) return;
      this.loading = true;
      const im = new Image();
      im.decoding = 'async';
      if (this.crossOrigin) im.crossOrigin = this.crossOrigin;
      im.onload = () => this.guard(() => { this.loading = false; this.onSource(im); });
      im.onerror = () => this.guard(() => { this.loading = false; this.fail('image failed to load'); });
      im.src = this.url.href;
    }

    onSource(im) {
      if (!(im.naturalWidth > 0 && im.naturalHeight > 0)) { this.fail('image has no size'); return; }
      this.source = im;
      const main = this.images[0];
      main.im = im; main.state = 'ready';
      if (!this.measure()) return;                 // not laid out yet -> relayout() prepares
      this.prepare();
    }

    prepare() {
      try {
        this.allocate();
        this.ensure(this.images[0]);
      } catch (e) {
        this.levels = null;
        this.fail('canvas unreadable (' + String((e && e.name) || 'error') + ')');
        return;
      }
      this.mode = 'live';
      this.ready = true;
      const el = this.el;
      el.classList.add('dz-ready');
      this.syncInteractive();
      this.emit('dz:ready', { mode: this.kind });
      if (this.frozen) { this.renderFrozen(); return; }
      if (this.ctl) { this.ctl.hidden = false; this.ctl.classList.remove('dz-reserve'); }
      this.shownT = null;
      this.setShown(Math.round(this.t));
      if (this.sampler && !this.path) this.plan(0);   // what the landscape shows at rest: a trajectory into the photo
      this.scheduleLand();                            // an idle callback: after the reveal below has started
      if (this.pendingSample) { this.pendingSample = false; this.startRun('sample'); return; }
      if (this.pending) {
        if (reducedMotion()) { this.settleNow(); return; }
        this.render();
      }
      this.maybeReveal();
      if (this.revealed && !this.running) this.scheduleLoop(this.hold);   // no reveal (autoplay off): data-loop="true" still loops
    }

    /* ------------------------------------------------------------- layout -- */
    measure() {
      const cw = this.el.clientWidth, ch = this.el.clientHeight;
      if (cw < 2 || ch < 2) return false;
      this.cssW = cw; this.cssH = ch;
      if (this.kind === 'particles') {
        // one point per ~spacing CSS px; at most MAX_POINTS points
        const g = Math.max(this.spacing, Math.sqrt(cw * ch / MAX_POINTS));
        let nw = Math.max(4, Math.round(cw / g)), nh = Math.max(4, Math.round(ch / g));
        while (nw * nh > MAX_POINTS) { if (nw >= nh) nw--; else nh--; }
        this.NW = nw; this.NH = nh;
      } else {
        // noise grain ~ `grain` CSS px; the grid is capped so huge avatars stay within budget
        const g = Math.max(this.grain, Math.max(cw, ch) / MAX_GRID);
        this.NW = Math.max(4, Math.round(cw / g));
        this.NH = Math.max(4, Math.round(ch / g));
      }
      const dpr = clamp(win.devicePixelRatio || 1, 1, MAX_DPR);
      let k = Math.min(1, MAX_SIDE / (Math.max(cw, ch) * dpr));
      if (this.source) {
        const cr = this.cropOf(this.images[0]);
        k = Math.min(k, cr.sw / (cw * dpr));          // never render above the photo's resolution
      }
      this.W = Math.max(8, Math.round(cw * dpr * k));
      this.H = Math.max(8, Math.round(ch * dpr * k));
      if (this.kind === 'particles') {
        // a small photo caps the canvas: keep every cell at least 1.5 device px wide
        this.NW = Math.max(4, Math.min(this.NW, Math.floor(this.W / 1.5)));
        this.NH = Math.max(4, Math.min(this.NH, Math.floor(this.H / 1.5)));
      }
      return true;
    }

    /** Source rectangle reproducing `object-fit: cover`: the photo uses the img's object-position, extras are centred. */
    cropOf(e) {
      const nw = e.im.naturalWidth, nh = e.im.naturalHeight;
      const A = this.cssW / this.cssH;
      let sw, sh;
      if (nw / nh > A) { sh = nh; sw = nh * A; } else { sw = nw; sh = nw / A; }
      let pos = [0.5, 0.5];
      if (e.main) {
        try { if (this.img) pos = parseObjectPosition(win.getComputedStyle(this.img).objectPosition); } catch (err) { /* centre */ }
      }
      return { sx: (nw - sw) * pos[0], sy: (nh - sh) * pos[1], sw: sw, sh: sh };
    }

    onResize() {
      clearTimeout(this.rzTimer);
      this.rzTimer = setTimeout(() => this.guard(() => this.relayout()), 120);
    }

    onLandResize() {
      clearTimeout(this.landRz);
      this.landRz = setTimeout(() => this.guard(() => this.relayoutLand()), 120);
    }

    relayout() {
      if (this.mode === 'failed') return;
      const before = [this.cssW, this.cssH, this.W, this.H, this.NW, this.NH].join();
      if (!this.measure()) return;
      if (this.source && !this.ready) { this.prepare(); return; }
      if (before === [this.cssW, this.cssH, this.W, this.H, this.NW, this.NH].join()) return;
      if (!this.ready) { if (this.pending) { this.allocate(); this.render(); } return; }
      if (this.frozen) { this.allocate(); this.ensure(this.images[0]); this.renderFrozen(); return; }
      this.allocate();
      this.ensureSafe(this.target);
      if (this.target !== 0 && this.kind === 'particles') this.ensureSafe(0);
      if (this.t > 0 || this.target !== 0) { this.dirty = true; this.render(); }
    }

    relayoutLand() {
      const L = this.land;
      if (!L || this.landState !== 'ready') return;
      try { if (L.layout()) this.drawLand(); } catch (err) { this.landFail(err); }
    }

    /** (Re)allocates the canvas backing store and the frame buffer, then the mode's grid. */
    allocate() {
      const W = this.W, H = this.H, cv = this.canvas;
      if (cv.width !== W) cv.width = W;
      if (cv.height !== H) cv.height = H;
      if (!this.frame || this.frame.width !== W || this.frame.height !== H) {
        this.frame = this.ctx.createImageData(W, H);
        if (this.kind === 'pixels') opaque(this.frame.data);
        else this.buf32 = new Uint32Array(this.frame.data.buffer);
      }
      if (this.kind === 'particles') this.buildGrid();
      else this.allocatePixel();
      this.stale = true;             // resizing cleared the canvas
      this.glowOk = false;
    }

    allocatePixel() {
      const W = this.W, H = this.H, NW = this.NW, NH = this.NH;
      this.colMap = new Int32Array(W);
      for (let x = 0; x < W; x++) this.colMap[x] = Math.min(NW - 1, Math.floor((x + 0.5) * NW / W)) * 3;
      this.rowMap = new Int32Array(H);
      for (let y = 0; y < H; y++) this.rowMap[y] = Math.min(NH - 1, Math.floor((y + 0.5) * NH / H)) * NW * 3;
      const n = NW * NH * 3;
      if (!this.fa || this.fa.length !== n) {
        this.fa = new Float32Array(n); this.fb = new Float32Array(n); this.eps = new Float32Array(n);
        this.fillField(this.fa); this.fillField(this.fb);
        this.mixedPhi = NaN;          // keep phi: a resize mid-run continues smoothly in the new grid
      }
    }

    /**
     * Particles: one point per grid cell, in a fixed shuffled draw order (so overlaps never favour one side
     * of the photo). Cell edges are rounded to device px, so at t = 0 the points tile the canvas exactly.
     * The noise is kept when the point count does not change (a DPR change only moves the cells).
     */
    buildGrid() {
      const NX = this.NW, NY = this.NH, n = NX * NY, W = this.W, H = this.H;
      const key = NX + 'x' + NY + '@' + W + 'x' + H;
      if (this.pts && this.pts.key === key) return;
      const old = this.pts;
      const P = old && old.n === n ? old : {
        n: n, cell: new Int32Array(n), cx: new Int16Array(n), cy: new Int16Array(n), cw: new Uint8Array(n),
        ch: new Uint8Array(n), tx: new Float32Array(n), ty: new Float32Array(n), ex: new Float32Array(n),
        ey: new Float32Array(n), er: new Float32Array(n), eg: new Float32Array(n), eb: new Float32Array(n),
        tau: new Float32Array(n), key: '',
      };
      if (P !== old) {
        // draw order: Fisher-Yates with its own generator (seeded), independent of the noise stream
        const cell = P.cell;
        for (let i = 0; i < n; i++) cell[i] = i;
        let s = (this.seed ^ 0x5bd1e995) | 0 || 1;
        for (let i = n - 1; i > 0; i--) {
          s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
          const j = (s >>> 0) % (i + 1);
          const tmp = cell[i]; cell[i] = cell[j]; cell[j] = tmp;
        }
        this.pts = P;
        this.fillParticleNoise();
      }
      const xe = new Int32Array(NX + 1), ye = new Int32Array(NY + 1);
      for (let i = 0; i <= NX; i++) xe[i] = Math.round(i * W / NX);
      for (let j = 0; j <= NY; j++) ye[j] = Math.round(j * H / NY);
      const hw = W / 2, hh = H / 2;
      for (let i = 0; i < n; i++) {
        const c = P.cell[i], gx = c % NX, gy = (c - gx) / NX;
        const x0 = xe[gx], x1 = xe[gx + 1], y0 = ye[gy], y1 = ye[gy + 1];
        P.cx[i] = x0; P.cy[i] = y0; P.cw[i] = x1 - x0; P.ch[i] = y1 - y0;
        P.tx[i] = (x0 + x1) / 2 - hw; P.ty[i] = (y0 + y1) / 2 - hh;
      }
      P.key = key;
      this.pts = P;
      this.sigma = this.spread * 0.5 * Math.sqrt(W * H);
    }

    /** Fixed per-point noise: eps (position), eta (colour: brightness + a little hue), tau (size threshold). */
    fillParticleNoise() {
      const P = this.pts;
      if (!P) return;
      const n = P.n;
      this.fillField(P.ex); this.fillField(P.ey);
      // er/eg/eb first take three independent fields, then become brightness + colour mixes
      this.fillField(P.er); this.fillField(P.eg); this.fillField(P.eb);
      const L = P.tau;                 // borrowed as scratch for the brightness field
      this.fillField(L);
      for (let i = 0; i < n; i++) {
        const l = NOISE_LUM * L[i];
        P.er[i] = l + NOISE_CHROMA * P.er[i];
        P.eg[i] = l + NOISE_CHROMA * P.eg[i];
        P.eb[i] = l + NOISE_CHROMA * P.eb[i];
      }
      // size thresholds rise with the draw order (jittered): a point that grows early is drawn over the
      // others, so a small point never sits inside a bigger one
      let s = this.rng | 0;
      for (let i = 0; i < n; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; L[i] = (i + (s >>> 8) / 16777216) / n; }
      this.rng = s >>> 0 || 0x9e3779b9;
    }

    /** Makes `e` usable as a target: colours per point and a crisp copy (particles) or the pyramid (pixels). Throws on a tainted canvas. */
    ensure(e) {
      if (this.kind === 'pixels') {
        const key = this.W + 'x' + this.H + ':' + this.images.indexOf(e);
        if (!this.levels || this.levelsKey !== key) { this.buildPixel(e); this.levelsKey = key; }
        return;
      }
      const t0 = perfNow();
      if (e.colsKey !== this.pts.key || !e.cols) { e.cols = this.readCols(e); e.colsKey = this.pts.key; }
      const ck = this.W + 'x' + this.H;
      if (!e.crisp || e.crispKey !== ck) { e.crisp = this.drawCrisp(e, e.crisp); e.crispKey = ck; }
      this.stats.buildMs = Math.round((perfNow() - t0) * 10) / 10;
      this.stats.builds++;
    }

    /** ensure() for an extra image: on failure that image is dropped (never the whole avatar). */
    ensureSafe(i) {
      const e = this.images[i];
      if (!e || e.state !== 'ready') return false;
      if (e.main) { this.ensure(e); return true; }
      try { this.ensure(e); return true; } catch (err) { this.dropImage(e); return false; }
    }

    /** Target colour of every point: the photo averaged over its cell (smoothing steps of at most 2x). */
    readCols(e) {
      const P = this.pts, NX = this.NW, NY = this.NH, n = P.n;
      const cr = this.cropOf(e);
      const scratch = [];
      try {
        const r = reduceFor(e.im, cr.sx, cr.sy, cr.sw, cr.sh, NX, NY, scratch);
        const c = makeCanvas(NX, NY); scratch.push(c);
        const x = c.getContext('2d', { willReadFrequently: true });
        x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
        x.drawImage(r.src, r.sx, r.sy, r.sw, r.sh, 0, 0, NX, NY);
        const d = x.getImageData(0, 0, NX, NY).data;      // throws on a tainted canvas
        const cols = new Uint8Array(n * 3), cell = P.cell;
        for (let i = 0, j = 0; i < n; i++, j += 3) {
          const q = cell[i] * 4;
          cols[j] = d[q]; cols[j + 1] = d[q + 1]; cols[j + 2] = d[q + 2];
        }
        return cols;
      } finally {
        for (const c of scratch) release(c);
      }
    }

    /** The image at canvas resolution (cover crop): the last frame of a run and the cross-fade source. */
    drawCrisp(e, c) {
      const W = this.W, H = this.H;
      if (!c) c = makeCanvas(W, H);
      else { if (c.width !== W) c.width = W; if (c.height !== H) c.height = H; }
      const x = c.getContext('2d');
      x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
      x.globalCompositeOperation = 'copy';
      const cr = this.cropOf(e), scratch = [];
      try {
        const r = reduceFor(e.im, cr.sx, cr.sy, cr.sw, cr.sh, W, H, scratch);
        x.drawImage(r.src, r.sx, r.sy, r.sw, r.sh, 0, 0, W, H);
      } finally {
        for (const s of scratch) release(s);
      }
      return c;
    }

    /**
     * Pixels: x0_hat pyramid of image `e`. Level k is the image reduced by 2^k (exact 2x box steps) and
     * brought back up by successive 2x bilinear steps (~Gaussian blur). Throws on a tainted canvas.
     */
    buildPixel(e) {
      const t0 = perfNow();
      const W = this.W, H = this.H, n = W * H;
      const cr = this.cropOf(e);
      const scratch = [];
      try {
        const base = makeCanvas(W, H); scratch.push(base);
        const bx = base.getContext('2d', { willReadFrequently: true });
        bx.imageSmoothingEnabled = true; bx.imageSmoothingQuality = 'high';
        bx.drawImage(e.im, cr.sx, cr.sy, cr.sw, cr.sh, 0, 0, W, H);
        const levels = [packRGB(bx.getImageData(0, 0, W, H).data, n)];
        const nL = clamp(Math.round(Math.log2(Math.max(W, H) / 8)), 2, 6);
        const mips = [base], mw = [W], mh = [H];
        for (let k = 1; k < nL; k++) {
          const w = Math.max(1, Math.round(mw[k - 1] / 2)), h = Math.max(1, Math.round(mh[k - 1] / 2));
          const c = makeCanvas(w, h); scratch.push(c);
          const x = c.getContext('2d');
          x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'medium';
          x.globalCompositeOperation = 'copy';
          x.drawImage(mips[k - 1], 0, 0, w, h);
          mips.push(c); mw.push(w); mh.push(h);
        }
        const ups = [];
        for (let k = 1; k < nL; k++) {
          let from = mips[k];
          for (let j = k - 1; j >= 0; j--) {
            let c = ups[j];
            if (!c) {
              c = ups[j] = makeCanvas(mw[j], mh[j]); scratch.push(c);
              c.getContext('2d', j === 0 ? { willReadFrequently: true } : undefined);
            }
            const x = c.getContext('2d');
            x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'low';
            x.globalCompositeOperation = 'copy';
            x.drawImage(from, 0, 0, mw[j], mh[j]);
            from = c;
          }
          levels.push(packRGB(ups[0].getContext('2d').getImageData(0, 0, W, H).data, n));
        }
        this.levels = levels;
      } finally {
        for (const c of scratch) release(c);
      }
      this.stats.buildMs = Math.round((perfNow() - t0) * 10) / 10;
      this.stats.builds++;
    }

    /* ------------------------------------------------------------- noise -- */
    /** f <- i.i.d. N(0, 1) (xorshift32 + probit LUT, two samples per draw). */
    fillField(f) {
      const n = f.length, G = GAUSS;
      let s = this.rng | 0;
      for (let i = 0; i < n; i += 2) {
        s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
        f[i] = G[s >>> 20];
        if (i + 1 < n) f[i + 1] = G[(s >>> 8) & 4095];
      }
      this.rng = s >>> 0 || 0x9e3779b9;
      this.stats.fields++;
    }

    /** A new noise sample: particles redraw eps / eta; pixels draw fresh epsA, epsB, phi = 0. */
    newNoise() {
      if (this.kind === 'particles') { this.fillParticleNoise(); return; }
      if (!this.fa) return;
      this.fillField(this.fa); this.fillField(this.fb);
      this.phi = 0; this.mixedPhi = NaN;
    }

    /** Pixels: phi += rate * dt; each quarter turn hands over to a fresh field (eps is continuous there). */
    advancePhi(dt, rate) {
      if (!(rate > 0) || !(dt > 0) || !this.fa) return;
      this.phi += rate * dt / 1000;
      while (this.phi >= HALF_PI) {
        const old = this.fa;
        this.fa = this.fb;           // at phi = pi/2, eps == epsB == the new epsA at phi = 0
        this.fb = old;
        this.fillField(old);
        this.phi -= HALF_PI;
        this.mixedPhi = NaN;
      }
    }

    /** Pixels: eps <- cos(phi) epsA + sin(phi) epsB (only when phi moved). */
    mix() {
      if (this.mixedPhi === this.phi) return;
      const e = this.eps, A = this.fa, B = this.fb, n = e.length;
      if (this.phi === 0) e.set(A);
      else {
        const c = Math.cos(this.phi), s = Math.sin(this.phi);
        for (let i = 0; i < n; i++) e[i] = c * A[i] + s * B[i];
      }
      this.mixedPhi = this.phi;
    }

    /** Pixels: continuous pyramid level for x0_hat(t): 0 = sharp ... top = coarsest. */
    levelAt(t) {
      const top = this.levels.length - 1, s = snr(t);
      if (s === Infinity) return 0;
      if (!(s > 0)) return top;
      return clamp(Math.log2(Math.max(this.W, this.H) / (DETAIL * Math.sqrt(s))), 0, top);
    }

    /* ------------------------------------------------------------ drawing -- */
    render() {
      if (!this.frame) return;
      const t0 = perfNow();
      if (this.kind === 'particles') {
        if (!this.pts) return;
        this.renderParticles(this.t);
      } else {
        if (!this.eps) return;
        this.mix();
        this.renderPixel(this.t);
      }
      // the opening dissolve of a run: what was on screen fades out over the new frames
      if (this.fromSrc) {
        if (this.fadeLeft > 0) {
          const ctx = this.ctx;
          ctx.globalAlpha = smooth01(this.fadeLeft / this.fadeDur);
          ctx.drawImage(this.fromSrc, 0, 0, this.W, this.H);
          ctx.globalAlpha = 1;
        } else this.dropFrom();
      }
      // the canvas now holds a frame of this trajectory: the next frame of a run may glow from it
      // (an overlay in it, the fading start image or the crisp photo, just decays a little more smoothly)
      this.glowOk = this.kind === 'particles';
      const ms = perfNow() - t0, st = this.stats;
      st.lastMs = ms;
      st.avgMs = st.renders ? st.avgMs * 0.9 + ms * 0.1 : ms;
      if (ms > st.maxMs) st.maxMs = ms;
      st.renders++;
      this.stale = false;
      this.dirty = false;
      this.setShown(Math.round(this.t));
      this.drawLand();               // same t, same frame
    }

    /** Particles: splat every point (a small square) into the frame buffer, then the crisp photo near t = 0. */
    renderParticles(t) {
      const P = this.pts, n = P.n, W = this.W, H = this.H, ctx = this.ctx;
      const e = this.images[this.target];
      const ab = abar(t), a = Math.sqrt(ab), b = Math.sqrt(1 - ab);
      const crisp = e && e.crisp && e.cols ? e.crisp : null;
      const wc = crisp ? crispWeight(b) : 0;
      if (wc < 1) {
        const buf = this.buf32;
        buf.fill(0);                                  // transparent between the points
        const still = this.still;
        const th = this.swirl * (1 - a);              // a gentle turn of the noise, undone as the signal grows
        const sg = still ? 0 : this.sigma * b;
        const rc = Math.cos(th) * sg, rs = Math.sin(th) * sg;
        const am1 = still ? 0 : a - 1;                // x_t - x0 = (a - 1) x0 + b sigma R eps
        const cols = e && e.cols;
        const ca = cols ? a : 0;                      // only t = T is drawn before the photo is read
        const k0 = MID * (1 - ca);
        const lev = still ? 0 : 3 * ab - 1;           // size step per side: -1 (noise) ... +2 (photo)
        const cx = P.cx, cy = P.cy, cw = P.cw, chh = P.ch, tx = P.tx, ty = P.ty, ex = P.ex, ey = P.ey;
        const er = P.er, eg = P.eg, eb = P.eb, tau = P.tau;
        for (let i = 0, j = 0; i < n; i++, j += 3) {
          const e1 = ex[i], e2 = ey[i];
          const d = Math.floor(lev + tau[i]);
          let x0 = cx[i] + Math.round(am1 * tx[i] + rc * e1 - rs * e2);
          let y0 = cy[i] + Math.round(am1 * ty[i] + rs * e1 + rc * e2);
          const w = cw[i] + d, h = chh[i] + d;
          let x1 = x0 + (w > 0 ? w : 1), y1 = y0 + (h > 0 ? h : 1);
          if (x0 < 0) x0 = 0;
          if (y0 < 0) y0 = 0;
          if (x1 > W) x1 = W;
          if (y1 > H) y1 = H;
          if (x0 >= x1 || y0 >= y1) continue;
          let r, g, bl;
          if (cols) {
            r = k0 + ca * cols[j] + b * er[i];
            g = k0 + ca * cols[j + 1] + b * eg[i];
            bl = k0 + ca * cols[j + 2] + b * eb[i];
          } else {
            r = k0 + b * er[i]; g = k0 + b * eg[i]; bl = k0 + b * eb[i];
          }
          r = r < 0 ? 0 : r > 255 ? 255 : r | 0;
          g = g < 0 ? 0 : g > 255 ? 255 : g | 0;
          bl = bl < 0 ? 0 : bl > 255 ? 255 : bl | 0;
          const px = LITTLE ? (0xff000000 | (bl << 16) | (g << 8) | r) : ((r << 24) | (g << 16) | (bl << 8) | 0xff);
          for (let y = y0; y < y1; y++) {
            const row = y * W;
            for (let x = row + x0, end = row + x1; x < end; x++) buf[x] = px;
          }
        }
        if (this.glow && this.trail > 0 && this.glowOk) {
          // afterglow: canvas <- (1 - k) canvas + k frame (premultiplied, done by the canvas), k from the frame time
          let sc = this.splatCv;
          if (!sc) sc = this.splatCv = makeCanvas(W, H);
          else { if (sc.width !== W) sc.width = W; if (sc.height !== H) sc.height = H; }
          sc.getContext('2d').putImageData(this.frame, 0, 0);
          const k = 1 - Math.exp(-this.glowDt / this.trail);
          ctx.globalCompositeOperation = 'destination-out';
          ctx.globalAlpha = k;
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, W, H);
          ctx.globalCompositeOperation = 'lighter';
          ctx.drawImage(sc, 0, 0);
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = 1;
        } else {
          ctx.putImageData(this.frame, 0, 0);
        }
      } else {
        ctx.clearRect(0, 0, W, H);
      }
      if (wc > 0) {
        ctx.globalAlpha = wc;
        ctx.drawImage(crisp, 0, 0, W, H);
        ctx.globalAlpha = 1;
      }
    }

    renderPixel(t) {
      const W = this.W, H = this.H;
      const out = this.frame.data, eps = this.eps, cm = this.colMap, rm = this.rowMap;
      const lv = this.levels;
      const ab = abar(t), a = Math.sqrt(ab), b = Math.sqrt(1 - ab);
      const nb = 127.5 * this.gain * b;       // in 0..255 units: x = 127.5 + a (v - 127.5) + nb eps
      let p = 0, s = 0;
      if (!lv || !(a > 0)) {
        // pure noise (t = T), also the placeholder drawn before the photo is decoded
        for (let y = 0; y < H; y++) {
          const r = rm[y];
          for (let x = 0; x < W; x++, p += 4) {
            const q = r + cm[x];
            out[p] = 127.5 + nb * eps[q];
            out[p + 1] = 127.5 + nb * eps[q + 1];
            out[p + 2] = 127.5 + nb * eps[q + 2];
          }
        }
      } else {
        const top = lv.length - 1, k0 = 127.5 * (1 - a);
        const L = this.levelAt(t);
        let i0 = Math.floor(L), f = L - i0;
        if (i0 >= top) { i0 = top; f = 0; }
        if (f > 0.996) { i0 += 1; f = 0; }
        const l0 = lv[i0], l1 = lv[Math.min(top, i0 + 1)];
        if (f < 0.004) {
          for (let y = 0; y < H; y++) {
            const r = rm[y];
            for (let x = 0; x < W; x++, p += 4, s += 3) {
              const q = r + cm[x];
              out[p] = k0 + a * l0[s] + nb * eps[q];
              out[p + 1] = k0 + a * l0[s + 1] + nb * eps[q + 1];
              out[p + 2] = k0 + a * l0[s + 2] + nb * eps[q + 2];
            }
          }
        } else {
          const w0 = a * (1 - f), w1 = a * f;
          for (let y = 0; y < H; y++) {
            const r = rm[y];
            for (let x = 0; x < W; x++, p += 4, s += 3) {
              const q = r + cm[x];
              out[p] = k0 + w0 * l0[s] + w1 * l1[s] + nb * eps[q];
              out[p + 1] = k0 + w0 * l0[s + 1] + w1 * l1[s + 1] + nb * eps[q + 1];
              out[p + 2] = k0 + w0 * l0[s + 2] + w1 * l1[s + 2] + nb * eps[q + 2];
            }
          }
        }
      }
      this.ctx.putImageData(this.frame, 0, 0);
    }

    renderFrozen() {
      this.t = this.freezeT;
      this.setShown(this.t);
      if (this.t <= 0) { this.hide(); return; }
      this.rng = this.seed;
      this.newNoise();               // deterministic noise for screenshot tests
      this.render();
      this.show();
      // frozen: keep only the canvas (everything is rebuilt on resize)
      this.levels = null; this.levelsKey = '';
      this.frame = null; this.buf32 = null; this.pts = null;
      this.fa = this.fb = this.eps = null;
      for (const e of this.images) { e.cols = null; e.colsKey = ''; release(e.crisp); e.crisp = null; e.crispKey = ''; }
    }

    /** Writes the integer t to the readout and the slider (value = 1000 - t: the thumb moves right as t falls); emits dz:step. */
    setShown(v) {
      if (v === this.shownT) return;
      this.shownT = v;
      const text = 't = ' + v;
      if (this.readout) this.readout.textContent = text;
      const sl = this.slider;
      if (sl && !this.frozen) {
        const p = T - v;
        if (Number(sl.value) !== p) sl.value = String(p);
        sl.setAttribute('aria-valuetext', text);
      }
      if (this.ctl && !this.frozen) this.ctl.style.setProperty('--dz-p', String((T - v) / T));
      this.emit('dz:step', { t: v });
    }

    show() {
      if (this.stale) this.render();                          // never fade in a cleared canvas
      this.el.classList.add('dz-on');
    }
    hide() { this.el.classList.remove('dz-on'); }

    /* ---------------------------------------------------------- landscape -- */
    /** Creates the landscape on idle (after the first reveal has started): nothing of it runs before. */
    scheduleLand() {
      if (!this.landEl || this.landState !== 'off' || this.frozen || this.mode !== 'live') return;
      this.landState = 'wait';
      const go = () => this.guard(() => { this.landTimer = 0; this.initLand(); });
      this.landIdle = typeof win.requestIdleCallback === 'function';
      this.landTimer = this.landIdle ? win.requestIdleCallback(go, { timeout: 300 }) : setTimeout(go, 60);
    }

    initLand() {
      if (this.landState !== 'wait' || this.mode !== 'live') return;
      const t0 = perfNow();
      const L = new Land(this, this.landEl);
      this.land = L;
      try {
        if (!L.init()) throw new Error('2d canvas unavailable');
      } catch (err) { this.landFail(err); return; }
      this.landState = 'ready';
      this.landStats.initMs = Math.round((perfNow() - t0) * 100) / 100;
      watchTheme();
      this.landChanged();
    }

    /** The landscape has to be redrawn: within the next frame of a run, else at once. */
    landChanged() {
      if (this.landState !== 'ready') return;
      if (this.raf) this.landDirty = true;   // the next frame draws it
      else this.drawLand();
    }

    drawLand() {
      this.landDirty = false;
      const L = this.land;
      if (!L || this.landState !== 'ready') return;
      try { L.draw(); } catch (err) { this.landFail(err); }
    }

    /** The landscape could not draw: hide it, keep everything else (the sampler's maths needs no canvas). */
    landFail(err) {
      if (this.landState === 'failed') return;
      this.landState = 'failed';
      const L = this.land;
      this.land = null;
      try { if (L) L.destroy(); } catch (e) { /* ignore */ }
      try {
        if (this.landEl) { this.landEl.hidden = true; this.landEl.classList.remove('dz-land-on'); }
        if (this.ctl) this.ctl.classList.remove('dz-has-land');
      } catch (e) { /* ignore */ }
      this.landErr = String((err && err.message) || err || 'error');
    }

    /** 0..1: the landscape's hand-over from what it showed when the run started (1 = done). */
    landMix() { return this.prev && this.lxDur > 0 && this.lxLeft > 0 ? smooth01(1 - this.lxLeft / this.lxDur) : 1; }

    /** Keeps what the landscape shows, to cross over from it into the new run over `dur` ms. */
    keepPrev(dur) {
      this.prev = null; this.lxLeft = this.lxDur = 0;
      if (this.landState !== 'ready' || !this.path) return;
      this.prev = { path: this.path, t: this.t, dest: this.dest, em: this.land ? this.land.lastEm : 1 };
      this.lxDur = this.lxLeft = dur;
    }

    /** The toy model over the images that have not failed (data-src is mode 0). */
    rebuildModel() {
      const imgs = [], ws = [];
      for (let i = 0; i < this.images.length; i++) {
        if (this.images[i].state !== 'failed') { imgs.push(i); ws.push(this.images[i].w); }
      }
      this.model = makeModel(imgs, ws, this.images.length);
      if (this.path && this.model.mode[this.dest] < 0 && !this.running) this.plan(this.target);
      const L = this.land;
      if (L && this.landState === 'ready') {
        try { L.layout(); } catch (err) { this.landFail(err); return; }
        this.landChanged();
      }
    }

    /**
     * A fresh x_T and its trajectory. need >= 0: only one that ends in that image's mode (rejection sampling;
     * the first reveal asks for data-src); avoid >= 0: one that does not end in that image's. The end point's
     * basin is the run's destination.
     */
    plan(need, avoid) {
      const M = this.model;
      if (!M || !M.K) { this.path = null; this.dest = 0; return; }
      const km = need >= 0 && need < M.mode.length ? M.mode[need] : -1;
      const ka = M.K > 1 && avoid >= 0 && avoid < M.mode.length ? M.mode[avoid] : -1;
      let P = null, k = 0, n = 0;
      do {
        const s = this.drawStart();
        P = solvePath(M, s[0], s[1]);
        k = basinOf(M, P[2 * ODE_N], P[2 * ODE_N + 1]);
        n++;
      } while (((km >= 0 && k !== km) || (ka >= 0 && k === ka)) && n < 400);
      this.path = P;
      this.dest = M.img[k];
      this.landStats.plans++; this.landStats.tries = n;
    }

    /** x_T ~ N(0, I), kept to the visible part of the domain (Box-Muller on its own xorshift stream). */
    drawStart() {
      for (let n = 0; n < 64; n++) {
        const r = Math.sqrt(-2 * Math.log(this.rand())), ph = TAU * this.rand();
        const x = r * Math.cos(ph), y = r * Math.sin(ph);
        if (Math.abs(x) < LX - 0.3 && Math.abs(y) < LY - 0.2) return [x, y];
      }
      return [0, 0];
    }
    rand() {
      let s = this.xrng | 0;
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
      this.xrng = s >>> 0 || 0x6d2b79f5;
      return ((s >>> 0) + 0.5) / 4294967296;
    }

    /* ------------------------------------------------------------ sampler -- */
    /** Keeps what is on screen for the run's opening cross-fade (over `dur` ms): the canvas as it is, or the plain photo. */
    captureFrom(dur) {
      this.dropFrom();
      if (this.pending || !this.frame) return;        // the static placeholder already is the run's first frame
      let src = null;
      if (this.el.classList.contains('dz-on')) {
        let c = this.fromCv;
        if (!c) c = this.fromCv = makeCanvas(this.W, this.H);
        else { if (c.width !== this.W) c.width = this.W; if (c.height !== this.H) c.height = this.H; }
        const x = c.getContext('2d');
        x.globalCompositeOperation = 'copy';
        x.drawImage(this.canvas, 0, 0, this.W, this.H);
        src = c;
      } else if (this.kind === 'particles') {
        const m = this.images[0];
        if (m.crisp) src = m.crisp;                   // the <img> is on screen: its copy at canvas resolution
      }
      // pixels with the canvas hidden keep v2's 0.3 s CSS fade-in instead
      if (!src) return;
      this.fromSrc = src;
      this.fadeDur = this.fadeLeft = dur;
    }

    dropFrom() {
      this.fromSrc = null;
      this.fadeLeft = 0;
      if (this.fromCv) release(this.fromCv);
    }

    startRun(reason) {
      if (!this.ready || this.frozen || this.mode !== 'live') return;
      const gentle = reducedMotion();
      const xf = gentle && this.sampler && reason !== 'reveal';   // reduced motion: a cross-fade at t = 0
      const dur = xf ? XF_MS : FADE_MS * (gentle ? GENTLE : 1);
      if (this.loopTimer) { clearTimeout(this.loopTimer); this.loopTimer = 0; }
      this.loopDue = false;
      this.keepPrev(xf ? XF_MS : HANDOVER_MS);   // the landscape eases back to t = T (it then follows the run's t)
      this.captureFrom(dur);
      if (reason !== 'reveal' && !xf) this.newNoise();   // the first reveal continues the placeholder's noise
      const req = reason === 'sample' ? this.requested : -1;   // a click on a photo asks for that photo
      this.requested = -1;
      if (this.sampler) {
        // the loop never shows one image more than MAX_STREAK times in a row (plain presses stay unconditioned);
        // a requested photo is reached by rejection-sampling x_T until its trajectory ends in that photo's well
        const avoid = req < 0 && reason === 'auto' && this.streak >= MAX_STREAK ? this.lastDest : -1;
        this.plan(reason === 'reveal' ? 0 : req, avoid);
        this.streak = this.dest === this.lastDest ? this.streak + 1 : 1;
        this.lastDest = this.dest;
        this.want = this.dest;
        this.takeDest();
      }
      else if (reason === 'sample' && req >= 0) this.pickImage(req);
      else if (reason === 'sample' || reason === 'auto') this.pickNext();
      else { this.want = -1; this.target = 0; }
      this.running = true;
      this.reason = reason;
      this.revealed = true;
      this.elapsed = 0;
      this.xfade = xf;
      this.runDur = xf ? XF_MS : this.duration * (gentle ? GENTLE : 1);
      this.runDrift = gentle ? 0 : this.drift;
      this.still = gentle && this.kind === 'particles';
      this.t = xf ? 0 : T;                        // x_T: pure noise (a cross-fade stays at the clean image)
      this.render();
      this.show();
      if (this.pending) { this.pending = false; this.el.classList.remove('dz-pending'); }
      this.el.classList.add('dz-running');
      this.engage(reason);
      this.scheduleLand();
      this.kick();
    }

    /** Sampler: the run flows into its trajectory's destination, which loads now if needed (the run holds at t = T meanwhile). */
    takeDest() {
      for (let n = 0; n < 5 && this.want >= 0; n++) {
        const i = this.want, e = this.images[i];
        if (e.state === 'idle') this.loadExtra(e);
        if (e.state === 'loading') return false;
        if (e.state === 'ready' && this.ensureSafe(i)) {
          this.target = i;
          this.want = -1;
          this.trimCrisp();
          return true;
        }
        // unreadable: dropImage() took it out of the model; a fresh trajectory picks again
        this.plan(-1);
        this.want = this.dest;
      }
      if (this.want >= 0) { this.plan(0); this.want = -1; this.target = 0; }
      return true;
    }

    /** Index of the next image after i in the cycle that has not failed (data-src never fails here). */
    nextAfter(i) {
      const list = this.images, n = list.length;
      let j = i;
      for (let k = 0; k < n; k++) { j = (j + 1) % n; if (list[j].state !== 'failed') return j; }
      return 0;
    }

    /** Without a landscape: like pickNext(), but the run flows into image i. */
    pickImage(i) {
      const list = this.images, n = list.length;
      this.want = -1;
      if (n < 2 || !(i >= 0 && i < n)) { this.target = 0; return; }
      if (!this.extrasAsked) {
        this.extrasAsked = true;
        for (let j = 1; j < n; j++) this.loadExtra(list[j]);
      }
      this.want = i;
      this.takeWanted();
    }

    /** Without a landscape, "sample" takes the next image of the cycle (v3); the run holds at t = T while it loads. */
    pickNext() {
      const list = this.images, n = list.length;
      this.want = -1;
      if (n < 2) { this.target = 0; return; }
      if (!this.extrasAsked) {          // extra images load on the first press only
        this.extrasAsked = true;
        for (let i = 1; i < n; i++) this.loadExtra(list[i]);
      }
      this.want = this.nextAfter(this.target);
      this.takeWanted();
    }

    /**
     * Makes the wanted image the target once it is ready (an unreadable one is skipped for the next);
     * returns true when no image is being waited for any more.
     */
    takeWanted() {
      const n = this.images.length;
      for (let k = 0; k <= n && this.want >= 0; k++) {
        const i = this.want, e = this.images[i];
        if (e.state === 'loading' || e.state === 'idle') return false;
        if (e.state === 'ready' && this.ensureSafe(i)) {
          this.target = i;
          this.want = -1;
          this.trimCrisp();
          return true;
        }
        this.want = this.nextAfter(i);
      }
      this.want = -1;
      return true;
    }

    loadExtra(e) {
      if (e.state !== 'idle') return;
      e.state = 'loading';
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => this.guard(() => {
        if (e.state !== 'loading') return;
        if (im.naturalWidth > 0 && im.naturalHeight > 0) { e.im = im; e.state = 'ready'; } else this.dropImage(e);
        this.onExtra(e);
      });
      im.onerror = () => this.guard(() => {
        if (e.state !== 'loading') return;
        this.dropImage(e);
        this.onExtra(e);
      });
      im.src = e.url.href;
    }

    /** An extra image arrived (or failed): a run waiting for it continues; the landscape may take its thumbnail from it. */
    onExtra(e) {
      if (this.want >= 0 && this.images[this.want] === e && (this.sampler ? this.takeDest() : this.takeWanted())) this.kick();
      if (this.land && e.state === 'ready') this.land.onImage(this.images.indexOf(e));
    }

    /** An extra image that cannot be loaded or read is skipped from now on (with a landscape: its mode goes). */
    dropImage(e) {
      if (e.state === 'failed') return;
      e.state = 'failed'; e.im = null; e.cols = null; e.colsKey = '';
      release(e.crisp); e.crisp = null; e.crispKey = '';
      if (this.images[this.target] === e) this.target = 0;
      if (this.sampler) this.rebuildModel();
    }

    /** Only the photo and the current target keep a crisp copy (memory). */
    trimCrisp() {
      for (let i = 1; i < this.images.length; i++) {
        const e = this.images[i];
        if (i !== this.target && e.crisp) { release(e.crisp); e.crisp = null; e.crispKey = ''; }
      }
    }

    stopRun() {
      this.running = false;
      this.xfade = false;
      this.el.classList.remove('dz-running');
      if (this.splatCv) { release(this.splatCv); this.splatCv = null; }
    }

    engage(reason) {
      this.engaged = true;
      this.emit('dz:start', { reason: reason, image: this.want >= 0 ? this.want : this.target });
    }

    settle(after) {
      if (!this.engaged) return;
      this.engaged = false;
      this.emit('dz:settle', { after: after, image: this.target });
    }

    maybeReveal() {
      if (this.revealed || !this.ready || this.frozen) return;
      if (reducedMotion()) { this.settleNow(); return; }
      if (!this.revealable || doc.hidden) return;
      this.startRun('reveal');
    }

    /** Like sample(), but the run must end in image i (0 = data-src, then data-srcs in order). */
    sampleTo(i) {
      if (this.frozen || this.mode === 'failed') return;
      const n = this.images ? this.images.length : 1;
      this.requested = (Number.isInteger(i) && i >= 0 && i < n) ? i : -1;
      this.sample();
    }

    sample() {
      if (this.frozen || this.mode === 'failed') return;
      this.userAction();
      if (!this.ready) { this.pendingSample = true; return; }
      this.startRun('sample');
    }

    /** Slider / API: jump to timestep t at once (either direction); the noise and the trajectory stay fixed. */
    scrubTo(t) {
      if (!this.ready || this.frozen) return;
      if (this.running) this.stopRun();
      this.dropFrom();
      // an image still loading is abandoned: the slider works on the current one (and a trajectory into it)
      if (this.sampler && this.want >= 0) this.plan(this.target);
      this.want = -1;
      this.prev = null; this.lxLeft = 0;
      if (this.pending) { this.pending = false; this.el.classList.remove('dz-pending'); }
      this.revealed = true;
      this.still = reducedMotion() && this.kind === 'particles';
      this.t = t;
      this.setShown(t);
      if (t > 0) {
        if (!this.engaged) this.engage('scrub');
        this.dirty = true;
        this.show();
        this.kick();                 // one frame; nothing runs after it
        this.scheduleLoop(0);        // parked: the loop takes over data-resume ms after the last interaction
      } else {
        if (this.raf) { win.cancelAnimationFrame(this.raf); this.raf = 0; }
        this.render();               // the canvas shows the crisp image...
        if (this.target === 0) this.hide();   // ...and fades out over the <img>, or keeps an extra image
        else this.show();
        this.settle('scrub');
        this.scheduleLoop(this.hold);
      }
    }

    active() { return (this.inView || this.landInView) && !doc.hidden && this.mode === 'live'; }
    kick() {
      if (this.raf || !this.active() || !(this.running || this.dirty || this.landDirty)) return;
      this.last = HAS_PERF ? perfNow() : 0;   // pace from the moment the loop (re)starts
      this.raf = win.requestAnimationFrame(this._tick);
    }
    resume() { this.kick(); }

    tick(now) {
      this.raf = 0;
      if (!this.active()) return;            // IntersectionObserver / visibilitychange resume it
      const dt = this.last ? clamp(now - this.last, 0, MAX_DT) : 16.7;
      this.last = now;
      let more = false;

      if (this.running) {
        if (this.xfade) {
          // reduced motion: the photo, the ball and the lit thumbnail cross-fade (held while the image loads)
          if (this.want < 0) {
            this.elapsed += dt;
            this.fadeLeft = Math.max(0, this.fadeLeft - dt);
            this.lxLeft = Math.max(0, this.runDur - this.elapsed);
            if (this.elapsed >= this.runDur) { this.finish(); return; }
            this.dirty = true;
            more = true;
          }
        } else {
          // the run holds at t = T during the opening dissolve (what was on screen -> the still cloud) and
          // while the image it flows into is still loading; then the points start to flow
          if (!this.still) this.yawPhase += TAU * dt / YAW_MS;
          if (this.lxLeft > 0) { this.lxLeft = Math.max(0, this.lxLeft - dt); this.landDirty = true; }
          const fading = this.fadeLeft > 0;
          if (fading) { this.fadeLeft = Math.max(0, this.fadeLeft - dt); this.dirty = true; }
          if (this.want < 0 && !fading) {
            this.elapsed += dt;              // time-based: a late frame skips ahead
            const u = this.elapsed / this.runDur;
            if (u >= 1) { this.finish(); return; }
            this.t = this.kind === 'particles' ? runTParticles(u) : runT(u);
            if (this.kind === 'pixels') this.advancePhi(dt, this.runDrift);
            this.dirty = true;
          }
          // waiting for an image with the opening fades done: nothing changes, so no frames until it arrives
          more = this.want < 0 || this.fadeLeft > 0 || this.lxLeft > 0;
        }
      }
      if (this.dirty) {
        // afterglow only between frames of a run; the last frame before the loop idles (an image still
        // loading after the opening dissolve) is drawn exactly, so no trace of the dissolve stays on it
        this.glow = this.running && !this.xfade && (this.want < 0 || this.fadeLeft > 0);
        this.glowDt = dt > 0 ? dt : 16.7;
        this.render();               // the landscape too
        this.glow = false;
      } else if (this.landDirty) this.drawLand();
      if (this.t > 0) this.show();
      if (this.running && more) this.raf = win.requestAnimationFrame(this._tick);
    }

    finish() {
      this.stopRun();
      this.t = 0;
      this.prev = null; this.lxLeft = 0;
      this.render();                 // last canvas frame == the crisp image
      if (this.target === 0) this.hide();   // ...which fades out over the crisp <img>
      else this.show();              // an extra image stays on the canvas
      this.settle('run');
      this.scheduleLoop(this.hold);
    }

    /** Jump to the clean image without animation (reduced motion). */
    settleNow() {
      if (this.raf) { win.cancelAnimationFrame(this.raf); this.raf = 0; }
      this.stopRun();
      this.dropFrom();
      if (this.sampler && this.want >= 0) this.plan(this.target);
      this.want = -1;
      this.prev = null; this.lxLeft = 0;
      this.revealed = true; this.pending = false; this.dirty = false;
      this.t = 0;
      this.el.classList.remove('dz-pending');
      if (this.ready && this.target !== 0) { this.render(); this.show(); } else { this.hide(); this.drawLand(); }
      this.setShown(0);
      this.settle('reset');
      this.scheduleLoop(this.hold);
    }

    /* ---------------------------------------------------------- auto-loop -- */
    /** The next automatic run: `delay` ms from now, and never sooner than data-resume ms after the last interaction. */
    scheduleLoop(delay) {
      if (this.loopTimer) { clearTimeout(this.loopTimer); this.loopTimer = 0; }
      this.loopDue = false;
      if (!this.loopOn || !this.ready || this.mode !== 'live' || this.frozen || reducedMotion()) return;
      const wait = Math.max(delay, this.lastUser + this.resumeMs - perfNow(), 0);
      this.loopTimer = setTimeout(this._loop, Math.ceil(wait));
    }

    onLoop() {
      this.loopTimer = 0;
      if (!this.loopOn || !this.ready || this.running || reducedMotion()) return;
      if (this.lastUser + this.resumeMs - perfNow() > 30) { this.scheduleLoop(0); return; }
      // off screen, hidden tab, keyboard focus in the controls: wait; wake() holds once more, then runs
      if (!this.active() || this.kbFocus || !this.revealed) { this.loopDue = true; return; }
      this.startRun('auto');
    }

    wake() {
      if (!this.loopDue || !this.active() || this.kbFocus || this.running) return;
      this.scheduleLoop(this.hold);
    }

    /** An interaction (sample, slider, clicks, keyboard focus): the visitor takes over for data-resume ms. */
    userAction() {
      this.lastUser = perfNow();
      if (!this.running) this.scheduleLoop(0);
      else if (this.loopTimer) { clearTimeout(this.loopTimer); this.loopTimer = 0; }
    }

    onFocus(e, on) {
      if (on) {
        let kb = false;
        try { kb = !!(e && e.target && e.target.matches && e.target.matches(':focus-visible')); } catch (err) { kb = false; }
        this.kbFocus = kb;
        if (kb) this.userAction();
        return;
      }
      if (this.kbFocus) {
        this.kbFocus = false;
        if (!this.running) this.scheduleLoop(this.hold);
      }
    }

    /* ------------------------------------------------------------- input -- */
    onSlider() {
      if (!this.ready || this.frozen || !this.slider) return;
      const v = Number(this.slider.value);
      if (!isFinite(v)) return;
      this.userAction();
      this.scrubTo(clamp(Math.round(T - v), 0, T));   // value = progress = 1000 - t
    }

    onClick(e) {
      if (!this.interactive || (e && e.button)) return;
      this.sample();
    }

    onKey(e) {
      // only when the avatar itself is the button (no .dz-play): Enter / Space sample
      if (!this.interactive || this.btn || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        this.sample();
      }
    }

    syncInteractive() {
      const on = this.ready && !this.frozen && this.mode === 'live';
      if (on === this.interactive) return;
      this.interactive = on;
      const el = this.el, add = this.added;
      if (on) {
        el.classList.add('dz-interactive');      // click / tap samples
        if (this.btn) return;                    // keyboard and AT use the sample button
        if (!el.hasAttribute('tabindex')) { el.setAttribute('tabindex', '0'); add.tabindex = true; }
        if (!el.hasAttribute('role')) { el.setAttribute('role', 'button'); add.role = true; }
        if (!el.hasAttribute('aria-label')) {
          el.setAttribute('aria-label', el.getAttribute('data-label') || LABEL); add.label = true;
        }
        // role=button makes its children presentational: keep the photo's alt as the description
        const img = this.img;
        if (img && img.getAttribute('alt') && !el.hasAttribute('aria-describedby')) {
          if (!img.id) { img.id = 'dz-photo-' + (++uid); add.imgId = true; }
          el.setAttribute('aria-describedby', img.id); add.desc = true;
        }
      } else {
        el.classList.remove('dz-interactive');
        if (add.tabindex) el.removeAttribute('tabindex');
        if (add.role) el.removeAttribute('role');
        if (add.label) el.removeAttribute('aria-label');
        if (add.desc) el.removeAttribute('aria-describedby');
        if (add.imgId && this.img) this.img.removeAttribute('id');
        this.added = {};
      }
    }

    onMotionPreference() {
      if (this.frozen || this.mode === 'failed') return;
      if (reducedMotion()) {
        if (this.loopTimer) { clearTimeout(this.loopTimer); this.loopTimer = 0; }
        this.loopDue = false;
        if (this.running || this.pending) this.settleNow();
      } else if (!this.running) this.scheduleLoop(this.hold);
    }

    onTheme() {
      if (this.land && this.landState === 'ready' && this.land.colors()) this.landChanged();
    }

    /* ------------------------------------------------------------ helpers -- */
    emit(type, detail) {
      try { this.el.dispatchEvent(new CustomEvent(type, { detail: detail, bubbles: true })); } catch (e) { /* ignore */ }
    }

    guard(fn) {
      if (this.mode === 'failed') return;
      try { fn(); } catch (err) { this.fail(err); }
    }

    /** Give up: remove everything we added so the plain <img> remains. Never throws. */
    fail(err) {
      if (this.mode === 'failed') return;
      this.mode = 'failed';
      this.ready = false;
      this.running = false;
      try { if (this.raf) win.cancelAnimationFrame(this.raf); } catch (e) { /* ignore */ }
      this.raf = 0;
      clearTimeout(this.rzTimer);
      clearTimeout(this.landRz);
      clearTimeout(this.loopTimer); this.loopTimer = 0;
      try {
        if (this.landTimer) {
          if (this.landIdle && win.cancelIdleCallback) win.cancelIdleCallback(this.landTimer); else clearTimeout(this.landTimer);
        }
      } catch (e) { /* ignore */ }
      this.landTimer = 0;
      try { if (this.land) this.land.destroy(); } catch (e) { /* ignore */ }
      this.land = null; this.landState = 'failed';
      try { unobserve(this); } catch (e) { /* ignore */ }
      try { if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas); } catch (e) { /* ignore */ }
      try {
        this.el.classList.remove('dz-on', 'dz-pending', 'dz-frozen', 'dz-ready', 'dz-running', 'dz-particles', 'dz-pixels');
        this.el.classList.add('dz-fallback');
      } catch (e) { /* ignore */ }
      try { this.syncInteractive(); } catch (e) { /* ignore */ }
      try { if (this.ctl) { this.ctl.hidden = true; this.ctl.classList.remove('dz-reserve', 'dz-has-land'); } } catch (e) { /* ignore */ }
      try {
        if (this.readout) this.readout.textContent = 't = 0';
        if (this.slider) { this.slider.value = String(T); this.slider.setAttribute('aria-valuetext', 't = 0'); }
      } catch (e) { /* ignore */ }
      try {
        release(this.fromCv);
        for (const e of this.images) { release(e.crisp); e.crisp = null; e.cols = null; e.im = null; }
      } catch (e) { /* ignore */ }
      this.fromSrc = this.fromCv = null;
      this.levels = this.frame = this.buf32 = this.pts = this.fa = this.fb = this.eps = null;
      if (this.engaged) { this.engaged = false; this.emit('dz:settle', { after: 'fallback', image: 0 }); }
      this.emit('dz:fallback', { reason: String((err && err.message) || err || 'error') });
    }

    inspect() {
      const lv = this.levels, cv = this.canvas, P = this.pts;
      const f4 = (a) => (a ? a.length * 4 : 0);
      const by = (a) => (a ? a.byteLength : 0);
      const cvb = (c) => (c ? c.width * c.height * 4 : 0);
      let bytes = (lv ? lv.length * this.W * this.H * 3 : 0) + (this.frame ? this.frame.data.length : 0) +
        f4(this.fa) + f4(this.fb) + f4(this.eps) + (cv && cv.parentNode ? cvb(cv) : 0) + f4(this.colMap) + f4(this.rowMap) +
        cvb(this.fromCv) + cvb(this.splatCv);
      if (P) {
        bytes += by(P.cell) + by(P.cx) + by(P.cy) + by(P.cw) + by(P.ch) + by(P.tx) + by(P.ty) +
          by(P.ex) + by(P.ey) + by(P.er) + by(P.eg) + by(P.eb) + by(P.tau);
      }
      for (const e of this.images) bytes += by(e.cols) + cvb(e.crisp);
      const L = this.land, M = this.model, Pa = this.path;
      const r3 = (v) => Math.round(v * 1000) / 1000;
      let land = null;
      if (this.landEl) {
        land = {
          state: this.landState, K: M ? M.K : 0, weights: M ? Array.prototype.map.call(M.w, r3) : [],
          modes: M ? M.img.slice() : [], dest: this.dest, tries: this.landStats.tries, plans: this.landStats.plans,
          start: Pa ? [r3(Pa[0]), r3(Pa[1])] : null, end: Pa ? [r3(Pa[2 * ODE_N]), r3(Pa[2 * ODE_N + 1])] : null,
          initMs: this.landStats.initMs, mixing: this.landMix() < 1, streak: this.streak, yaw: r3(YAW0 + YAW_AMP * Math.sin(this.yawPhase)),
          error: this.landErr || '',
        };
        if (L) {
          const s = L.stats;
          land.canvas = L.cv ? [L.cv.width, L.cv.height] : null;
          land.bytes = (L.cv ? L.cv.width * L.cv.height * 4 : 0) + L.thumbs.reduce((n, th) => n + (th && th.cv ? cvb(th.cv) : 0), 0);
          land.thumbs = L.thumbs.map((th) => (th ? th.state + (th.cv ? '+cv' : '') : 'none'));
          land.renders = s.renders; land.avgMs = Math.round(s.avgMs * 100) / 100;
          land.maxMs = Math.round(s.maxMs * 100) / 100; land.lastMs = Math.round(s.lastMs * 100) / 100;
          land.colors = [L.ink, L.acc, L.ring, L.stem];
          land.emph = r3(L.lastEm);
          // billboard centres in CSS px from the canvas's top-left corner (for tests that click a photo)
          land.billboards = M ? L.bx.slice(0, M.K).map((x, k) => [r3(x / L.dpr), r3(L.by[k] / L.dpr)]) : [];
        }
      }
      return {
        version: VERSION, mode: this.mode === 'live' ? this.kind : this.mode, kind: this.kind, ready: this.ready,
        t: Math.round(this.t), tExact: this.t, progress: T - Math.round(this.t),
        running: this.running, reason: this.reason, engaged: this.engaged, pending: this.pending,
        interactive: this.interactive, frozen: this.frozen, still: this.still, xfade: this.xfade,
        phi: Math.round(this.phi * 1e4) / 1e4, drift: this.running ? this.runDrift : this.drift, gain: this.gain,
        duration: this.duration, controls: this.ctl ? !this.ctl.hidden : null,
        css: [this.cssW, this.cssH], render: [this.W, this.H], grid: [this.NW, this.NH], points: P ? P.n : 0,
        sigma: Math.round(this.sigma * 10) / 10, canvas: cv && cv.parentNode ? [cv.width, cv.height] : null,
        levels: lv ? lv.length : 0, bytes: bytes,
        images: this.images.map((e) => e.state), target: this.target, waiting: this.want, fading: this.fadeLeft > 0,
        trail: this.trail,
        avgMs: Math.round(this.stats.avgMs * 100) / 100, maxMs: Math.round(this.stats.maxMs * 100) / 100,
        lastMs: Math.round(this.stats.lastMs * 100) / 100,
        buildMs: this.stats.buildMs, builds: this.stats.builds, renders: this.stats.renders,
        fields: this.stats.fields, looping: !!this.raf,
        loop: { on: this.loopOn, armed: !!this.loopTimer, due: this.loopDue, hold: this.hold, resume: this.resumeMs, kbFocus: this.kbFocus },
        land: land,
      };
    }
  }

  /* ---------------------------------------------------------- landscape -- */
  /** The 3-D view of the toy model: a canvas in .dz-landscape, drawn by its avatar (same t) only when something changes. */
  class Land {
    constructor(av, el) {
      this.av = av; this.el = el; this.cv = null; this.ctx = null;
      this.w = 0; this.h = 0; this.dpr = 1; this.S = 0; this.ox = 0; this.oy = 0; this.boost = 1;
      this.ts = 24; this.ckey = ''; this.posY = 0.5; this.up = null; this.lo = null;
      this.ink = '#444444'; this.acc = '#3366cc'; this.rgb = [51, 102, 204]; this.ring = '#bbbbbb'; this.stem = '#888888';
      const n = GX * GY;
      this.E = new Float64Array(n); this.sx = new Float32Array(n); this.sy = new Float32Array(n);
      this.gxs = new Float64Array(GX); this.gys = new Float64Array(GY);
      for (let i = 0; i < GX; i++) this.gxs[i] = -LX + 2 * LX * i / (GX - 1);
      for (let j = 0; j < GY; j++) this.gys[j] = -LY + 2 * LY * j / (GY - 1);
      this.tx = new Float32Array(ODE_N + 2); this.ty = new Float32Array(ODE_N + 2);
      this.q = [0, 0, 0]; this.p = [0, 0]; this.p2 = [0, 0];
      this.bx = []; this.by = []; this.bd = []; this.em = []; this.ord = [];
      this.thumbs = [];             // per image: {cv, src, px, state}
      this.c = Math.cos(YAW0); this.s = Math.sin(YAW0);
      this.emin = 0; this.a = 0; this.iv = 0.5; this.tl = 0;
      this.lastEm = 1;
      this.stats = { renders: 0, avgMs: 0, maxMs: 0, lastMs: 0 };
    }

    init() {
      const cv = makeCanvas(1, 1);
      cv.className = 'dz-land';
      const ctx = cv.getContext('2d');
      if (!ctx) return false;
      this.cv = cv; this.ctx = ctx;
      this.el.appendChild(cv);
      try { if (this.av.img) this.posY = parseObjectPosition(win.getComputedStyle(this.av.img).objectPosition)[1]; } catch (e) { /* centre */ }
      this.colors();
      this.layout();
      this.loadThumbs();
      this.el.classList.add('dz-land-on');
      return true;
    }

    /** Canvas size (device px, DPR <= 2) and the camera fit; false while the placeholder has no size. */
    layout() {
      const w = this.el.clientWidth, h = this.el.clientHeight;
      if (w < 40 || h < 24) { this.S = 0; return false; }
      const W = Math.round(w * clamp(win.devicePixelRatio || 1, 1, MAX_DPR)), H = Math.round(h * W / w), cv = this.cv;
      if (cv.width !== W) cv.width = W;
      if (cv.height !== H) cv.height = H;
      const d = W / w;
      if (d !== this.dpr) for (const th of this.thumbs) if (th) th.px = 0;   // thumbnails at the new resolution
      this.w = w; this.h = h; this.dpr = d;
      this.boost = d > 1.25 ? 1.3 : 1;    // hairlines are thinner on HiDPI: a little more opaque
      if (!this.up || this.up.length !== W) { this.up = new Float32Array(W); this.lo = new Float32Array(W); }
      this.fit();
      return true;
    }

    /** Scale and offset that fit the surface (at several t) and the billboards over it into the canvas, for every yaw of the sway. */
    fit() {
      const M = this.av.model, K = M ? M.K : 0, q = this.q, E = this.E, gxs = this.gxs, gys = this.gys;
      this.ts = K <= 3 ? 24 : K <= 5 ? 20 : 16;
      if (!K) { this.S = 0; return; }
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, ty = Infinity;
      for (let u = 0; u <= 4; u++) {
        const emin = this.heights(T * u / 4);
        for (let s = -1; s <= 1; s += 2) {
          const yaw = YAW0 + s * YAW_AMP, c = Math.cos(yaw), sn = Math.sin(yaw);
          for (let j = 0, m = 0; j < GY; j++) {
            for (let i = 0; i < GX; i++, m++) {
              view(gxs[i], gys[j], HGT * (1 - Math.exp((emin - E[m]) / ECAP)), c, sn, q);
              if (q[0] < x0) x0 = q[0];
              if (q[0] > x1) x1 = q[0];
              if (q[1] < y0) y0 = q[1];
              if (q[1] > y1) y1 = q[1];
            }
          }
          if (u === 0) for (let k = 0; k < K; k++) { view(M.mu[2 * k], M.mu[2 * k + 1], THUMB_Z * HGT, c, sn, q); ty = Math.min(ty, q[1]); }
        }
      }
      const r = this.ts * 0.625 + 2, aw = this.w - 6, ah = this.h - 6;   // r: the largest billboard and its ring
      let S = Math.min(aw / (x1 - x0), ah / (y1 - y0));
      if (ty < y1) S = Math.min(S, (ah - r) / (y1 - ty));
      const top = Math.min(y0 * S, ty * S - r);
      this.S = S;
      this.ox = this.w / 2 - S * (x0 + x1) / 2;
      this.oy = 3 - top + Math.max(0, ah - (y1 * S - top)) / 2;
    }

    /** -log p_t on the grid into this.E (the frame's a, iv set); returns its minimum (the grid and the well centres). */
    heights(t) {
      const M = this.av.model, E = this.E, gxs = this.gxs, gys = this.gys, mu = M.mu;
      const ab = abar(t), a = Math.sqrt(ab), iv = 0.5 / (ab * M.s2 + 1 - ab);
      this.a = a; this.iv = iv; this.tl = t;
      let emin = Infinity;
      for (let j = 0, m = 0; j < GY; j++) {
        for (let i = 0; i < GX; i++, m++) { const e = energyAt(M, gxs[i], gys[j], a, iv); E[m] = e; if (e < emin) emin = e; }
      }
      for (let k = 0; k < M.K; k++) emin = Math.min(emin, energyAt(M, a * mu[2 * k], a * mu[2 * k + 1], a, iv));
      this.emin = emin;
      return emin;
    }

    /** Colours from the computed style of .dz-landscape (any CSS colour, normalised by the canvas); true if changed. */
    colors() {
      let cs;
      try { cs = win.getComputedStyle(this.el); } catch (e) { return false; }
      const ink = this.color(cs.color, '#444444'), acc = this.color(cs.borderTopColor, '#3366cc');
      const ring = this.color(cs.borderRightColor, '#bbbbbb'), stem = this.color(cs.borderBottomColor, '#888888');
      const key = ink + acc + ring + stem;
      if (key === this.ckey) return false;
      this.ckey = key; this.ink = ink; this.acc = acc; this.ring = ring; this.stem = stem; this.rgb = rgbOf(acc);
      return true;
    }
    color(v, def) {
      const x = this.ctx;
      x.fillStyle = '#010203';
      x.fillStyle = v || def;
      let s = String(x.fillStyle);
      if ((s === '#010203' && v !== 'rgb(1, 2, 3)') || /,\s*0\)$/.test(s)) { x.fillStyle = def; s = String(x.fillStyle); }
      return s;
    }

    slot(i) { return this.thumbs[i] || (this.thumbs[i] = { cv: null, src: null, px: 0, state: 'idle' }); }

    /** Thumbnails of the extra images: data-thumbs (tiny files), else the image itself (fetched once, now). */
    loadThumbs() {
      const av = this.av, list = av.images;
      for (let i = 1; i < list.length; i++) {
        const e = list[i];
        if (e.state === 'failed') continue;
        const th = this.slot(i);
        if (e.thumb) {
          th.state = 'loading';
          const im = new Image();
          im.decoding = 'async';
          im.onload = () => av.guard(() => {
            if (im.naturalWidth > 0) { th.src = im; th.state = 'ready'; th.px = 0; av.landChanged(); } else { th.state = 'failed'; av.loadExtra(e); }
          });
          im.onerror = () => av.guard(() => { th.state = 'failed'; av.loadExtra(e); });   // fall back to the image itself
          im.src = e.thumb.href;
        } else av.loadExtra(e);
      }
    }

    /** An image arrived: a well without a thumbnail file takes its picture from it. */
    onImage(i) {
      const th = this.slot(i);
      if (th.state !== 'ready') { th.px = 0; this.av.landChanged(); }
    }

    /** Round billboard of image i at device resolution (cached). */
    thumbCanvas(i) {
      const th = this.slot(i), px = Math.ceil(this.ts * 1.25 * this.dpr);
      if (th.cv && th.px === px) return th.cv;
      const e = this.av.images[i];
      let src = th.src, zoom = 1, ay = 0.5;
      if (!src && e && e.im) { src = e.im; zoom = 0.8; ay = e.main ? this.posY : 0.3; }
      if (!src) return null;
      th.cv = circleThumb(src, px, zoom, ay, th.cv);
      th.px = px;
      return th.cv;
    }

    /** Adds the visible parts of a segment (device px) to the path; `cont`: the path already ends at (x1, y1). Returns whether it ends open. */
    seg(x1, y1, x2, y2, cont) {
      const up = this.up, lo = this.lo, ctx = this.ctx, last = up.length - 1;
      const dx = x2 - x1, dy = y2 - y1, n = Math.max(1, Math.ceil(Math.max(dx < 0 ? -dx : dx, dy < 0 ? -dy : dy)));
      let open = false, px = x1, py = y1;
      for (let k = 0; k <= n; k++) {
        const f = k / n, x = x1 + dx * f, y = y1 + dy * f;
        let c = Math.round(x);
        c = c < 0 ? 0 : c > last ? last : c;
        const vis = y <= up[c] + 0.6 || y >= lo[c] - 0.6;
        if (vis && !open) {
          if (k === 0) { if (!cont) ctx.moveTo(x, y); } else ctx.moveTo((px + x) / 2, (py + y) / 2);
          open = true;
        } else if (!vis && open) {
          ctx.lineTo((px + x) / 2, (py + y) / 2);
          open = false;
        }
        px = x; py = y;
      }
      if (open) ctx.lineTo(x2, y2);
      return open;
    }

    /** A drawn segment joins the horizon: per column it covers, the highest and lowest y so far. */
    horizon(x1, y1, x2, y2) {
      const up = this.up, lo = this.lo, last = up.length - 1;
      if (x2 < x1) { let v = x1; x1 = x2; x2 = v; v = y1; y1 = y2; y2 = v; }
      let c0 = Math.ceil(x1), c1 = Math.floor(x2);
      if (c1 < c0) {
        const c = clamp(Math.round((x1 + x2) / 2), 0, last);
        up[c] = Math.min(up[c], y1, y2); lo[c] = Math.max(lo[c], y1, y2);
        return;
      }
      if (c0 < 0) c0 = 0;
      if (c1 > last) c1 = last;
      const k = (y2 - y1) / (x2 - x1);
      for (let c = c0; c <= c1; c++) {
        const y = y1 + k * (c - x1);
        if (y < up[c]) up[c] = y;
        if (y > lo[c]) lo[c] = y;
      }
    }

    /** Display height of (x, y) on this frame's surface. */
    zAt(x, y) { return HGT * (1 - Math.exp((this.emin - energyAt(this.av.model, x, y, this.a, this.iv)) / ECAP)); }
    /** World -> device px (out[2]: depth). */
    put(x, y, z, out) {
      view(x, y, z, this.c, this.s, out);
      const S = this.S * this.dpr;
      out[0] = this.ox * this.dpr + S * out[0];
      out[1] = this.oy * this.dpr + S * out[1];
      return out;
    }
    /** How sure the posterior at (x, y) is of mode k, from its prior weight (0) to certain (1). */
    commit(k, x, y) {
      const M = this.av.model;
      if (M.K < 2) return 1 - this.tl / T;
      const m = logits(M, x, y, this.a, this.iv);
      let s = 0;
      for (let j = 0; j < M.K; j++) s += Math.exp(M.L[j] - m);
      const r = Math.exp(M.L[k] - m) / s, w = M.w[k];
      return smooth01((r - w) / (1 - w));
    }

    draw() {
      const av = this.av, M = av.model, P = av.path, ctx = this.ctx;
      if (!M || !P || !(this.S > 0) || !ctx) return;
      const t0 = perfNow();
      const d = this.dpr, W = this.cv.width, H = this.cv.height, S = this.S * d, OX = this.ox * d, OY = this.oy * d;
      const mixv = av.landMix(), pv = mixv < 1 ? av.prev : null;
      const tl = pv ? pv.t + (av.t - pv.t) * mixv : av.t;   // a new run starts by easing the surface back to t = T
      const yaw = YAW0 + YAW_AMP * Math.sin(av.yawPhase);
      this.c = Math.cos(yaw); this.s = Math.sin(yaw);
      const c = this.c, s = this.s, K = M.K, mu = M.mu, E = this.E, gxs = this.gxs, gys = this.gys, q = this.q;

      // -log p_t on the grid (minus its minimum), shown as z = HGT (1 - exp(-E / ECAP))
      const emin = this.heights(tl), a = this.a;
      const sx = this.sx, sy = this.sy;
      for (let j = 0, m = 0; j < GY; j++) {
        for (let i = 0; i < GX; i++, m++) {
          view(gxs[i], gys[j], HGT * (1 - Math.exp((emin - E[m]) / ECAP)), c, s, q);
          sx[m] = OX + S * q[0]; sy[m] = OY + S * q[1];
        }
      }

      // the surface: rows near to far against a floating horizon (per device-px column, the highest and the
      // lowest screen y drawn so far): a farther point between them is hidden. Only the visible parts of each
      // segment go into the path, stroked as hairlines in a few depth groups (darker near, lighter far).
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, W, H);
      ctx.setLineDash([]);
      ctx.lineWidth = 1; ctx.lineJoin = 'miter'; ctx.lineCap = 'butt'; ctx.strokeStyle = this.ink;
      const up = this.up, lo = this.lo;
      up.fill(Infinity); lo.fill(-Infinity);
      let grp = -1;
      for (let j = 0; j < GY; j++) {
        const g = Math.floor(j * LINE_A.length / GY);
        if (g !== grp) {
          if (grp >= 0) ctx.stroke();
          grp = g;
          ctx.globalAlpha = Math.min(1, LINE_A[g] * this.boost);
          ctx.beginPath();
        }
        const r1 = j * GX, r0 = r1 - GX;
        let open = false;
        for (let i = 0; i < GX - 1; i++) open = this.seg(sx[r1 + i], sy[r1 + i], sx[r1 + i + 1], sy[r1 + i + 1], open);
        if (j > 0) for (let i = 0; i < GX; i++) this.seg(sx[r0 + i], sy[r0 + i], sx[r1 + i], sy[r1 + i], false);
        for (let i = 0; i < GX - 1; i++) this.horizon(sx[r1 + i], sy[r1 + i], sx[r1 + i + 1], sy[r1 + i + 1]);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;

      // the ball (on the run's own t) and how lit its destination is; during the hand-over the previous one fades
      const bp = pathAt(P, av.t, this.p), bz = this.zAt(bp[0], bp[1]);
      const kd = M.mode[av.dest], kp = pv ? M.mode[pv.dest] : -1;
      this.lastEm = kd >= 0 ? this.commit(kd, bp[0], bp[1]) : 0;
      const emD = this.lastEm * mixv;
      const em = this.em;
      for (let k = 0; k < K; k++) em[k] = (k === kd ? emD : 0) + (k === kp ? (1 - mixv) * pv.em : 0);
      const ballA = pv ? mixv : 1;

      // the destination's well glows a little
      if (kd >= 0 && emD > 0.01) {
        const gx = a * mu[2 * kd], gy = a * mu[2 * kd + 1];
        this.put(gx, gy, this.zAt(gx, gy), q);
        const R = 16 * d, g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
        g.addColorStop(0, rgba(this.rgb, 0.3 * emD));
        g.addColorStop(1, rgba(this.rgb, 0));
        ctx.setTransform(1, 0, 0, 0.42, q[0], q[1]);
        ctx.fillStyle = g;
        ctx.fillRect(-R, -R, 2 * R, 2 * R);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }

      // trail: the trajectory so far on today's surface, fading toward x_T
      const sNow = (T - av.t) / T * ODE_N, nn = Math.min(ODE_N, Math.floor(sNow)), tx = this.tx, ty = this.ty;
      let m = 0;
      if (sNow > 0.02) {
        for (let i = 0; i <= nn; i++) {
          const x = P[2 * i], y = P[2 * i + 1];
          this.put(x, y, this.zAt(x, y), q); tx[m] = q[0]; ty[m] = q[1]; m++;
        }
        if (sNow > nn) { this.put(bp[0], bp[1], bz, q); tx[m] = q[0]; ty[m] = q[1]; m++; }
      }
      if (m > 1) {
        ctx.strokeStyle = this.acc; ctx.lineWidth = 1.4 * d; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        const segs = m - 1;
        for (let g = 0; g < TRAIL_G; g++) {
          const i0 = Math.floor(segs * g / TRAIL_G), i1 = Math.floor(segs * (g + 1) / TRAIL_G);
          if (i1 <= i0) continue;
          ctx.globalAlpha = ballA * 0.8 * Math.pow((g + 1) / TRAIL_G, 1.5);
          ctx.beginPath();
          ctx.moveTo(tx[i0], ty[i0]);
          for (let i = i0 + 1; i <= i1; i++) ctx.lineTo(tx[i], ty[i]);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      // stems from each billboard down to its well, then the billboards far to near with the ball(s) among them
      const bx = this.bx, by = this.by, bd = this.bd, ord = this.ord, base = this.ts / 2 * d;
      ctx.lineWidth = d; ctx.lineCap = 'butt'; ctx.strokeStyle = this.stem;
      ctx.setLineDash([1.5 * d, 2 * d]);
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      for (let k = 0; k < K; k++) {
        const x = mu[2 * k], y = mu[2 * k + 1];
        this.put(x, y, THUMB_Z * HGT, q); bx[k] = q[0]; by[k] = q[1]; bd[k] = q[2];
        this.put(x, y, this.zAt(x, y), q);
        ctx.moveTo(bx[k], by[k] + base * (1 + 0.25 * em[k]));
        ctx.lineTo(q[0], q[1]);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ord.length = 0;
      for (let k = 0; k < K; k++) ord.push(k);
      ord.sort((i, j) => bd[j] - bd[i]);
      this.put(bp[0], bp[1], bz, q);
      const bsx = q[0], bsy = q[1], bdep = q[2];
      let done = false;
      for (let n = 0; n < K; n++) {
        const k = ord[n];
        if (!done && bd[k] < bdep) { this.balls(pv, bsx, bsy, ballA); done = true; }
        this.billboard(k, M.img[k], em[k], kd >= 0 && k !== kd ? emD : 0);
      }
      if (!done) this.balls(pv, bsx, bsy, ballA);

      const ms = perfNow() - t0, st = this.stats;
      st.lastMs = ms;
      st.avgMs = st.renders ? st.avgMs * 0.9 + ms * 0.1 : ms;
      if (ms > st.maxMs) st.maxMs = ms;
      st.renders++;
    }

    /** The ball, and during a hand-over the previous one fading where it was. */
    balls(pv, x, y, alpha) {
      if (pv && alpha < 1) {
        const o = pathAt(pv.path, pv.t, this.p2), q = this.q;
        this.put(o[0], o[1], this.zAt(o[0], o[1]), q);
        this.ball(q[0], q[1], 1 - alpha);
      }
      this.ball(x, y, alpha);
    }

    ball(x, y, alpha) {
      if (!(alpha > 0.004)) return;
      const ctx = this.ctx, d = this.dpr, R = 9 * d;
      const g = ctx.createRadialGradient(x, y, 0, x, y, R);
      g.addColorStop(0, rgba(this.rgb, 0.42 * alpha));
      g.addColorStop(1, rgba(this.rgb, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, R, 0, TAU); ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = this.acc;
      ctx.beginPath(); ctx.arc(x, y, 2.8 * d, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.beginPath(); ctx.arc(x - 0.9 * d, y - 0.9 * d, d, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
    }

    /** Index k of the billboard under a pointer event, or -1 (bx/by are canvas device px). */
    hitBillboard(e) {
      const cv = this.cv;
      if (!cv || !e || !this.bx || !this.bx.length) return -1;
      const r = cv.getBoundingClientRect();
      if (!r.width || !r.height) return -1;
      const x = (e.clientX - r.left) * (cv.width / r.width), y = (e.clientY - r.top) * (cv.height / r.height);
      const rad = (this.ts / 2 * 1.25 + 6) * this.dpr;   // the largest billboard (lit) plus a little slack
      const M = this.av.model, K = M ? Math.min(M.K, this.bx.length) : 0;
      let best = -1, bestD = Infinity;
      for (let k = 0; k < K; k++) {
        const dx = this.bx[k] - x, dy = this.by[k] - y, dd = dx * dx + dy * dy;
        if (dd <= rad * rad && dd < bestD) { bestD = dd; best = k; }
      }
      return best;
    }

    /** Image i over its well: e = how lit (destination), dim = how much a committed other destination dims it. */
    billboard(k, i, e, dim) {
      const ctx = this.ctx, d = this.dpr, x = this.bx[k], y = this.by[k];
      const r = this.ts / 2 * (1 + 0.25 * e) * d, alpha = 1 - 0.3 * dim;
      const cv = this.thumbCanvas(i);
      ctx.globalAlpha = alpha;
      if (cv) ctx.drawImage(cv, x - r, y - r, 2 * r, 2 * r);
      else { ctx.fillStyle = this.ring; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); }
      ctx.lineWidth = d;
      ctx.strokeStyle = this.ring;
      ctx.beginPath(); ctx.arc(x, y, r + 0.5 * d, 0, TAU); ctx.stroke();
      if (e > 0.01) {
        ctx.globalAlpha = alpha * e;
        ctx.lineWidth = 1.6 * d;
        ctx.strokeStyle = this.acc;
        ctx.beginPath(); ctx.arc(x, y, r + 0.8 * d, 0, TAU); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    destroy() {
      if (this.cv && this.cv.parentNode) this.cv.parentNode.removeChild(this.cv);
      release(this.cv);
      for (const th of this.thumbs) if (th && th.cv) release(th.cv);
      this.thumbs = [];
      this.el.classList.remove('dz-land-on');
      this.cv = this.ctx = null;
    }
  }

  /* ------------------------------------------------------------ observers -- */
  function onIntersect(entries) {
    for (const en of entries) {
      const a = byEl.get(en.target);
      if (a) {
        a.guard(() => {
          a.inView = en.isIntersecting;
          const rb = en.rootBounds;
          a.revealable = en.isIntersecting && (en.intersectionRatio >= REVEAL_RATIO - 1e-3 ||
            (!!rb && en.intersectionRect.height >= 0.5 * rb.height));   // avatars taller than the viewport
          if (a.active()) { a.maybeReveal(); a.resume(); a.wake(); }
        });
        continue;
      }
      const b = byLand.get(en.target);
      if (b) b.guard(() => { b.landInView = en.isIntersecting; if (b.active()) { b.resume(); b.wake(); } });
    }
  }
  function onResizeEntries(entries) {
    for (const en of entries) {
      const a = byEl.get(en.target);
      if (a) { a.onResize(); continue; }
      const b = byLand.get(en.target);
      if (b) b.onLandResize();
    }
  }
  function onWindowResize() { live.forEach((a) => { a.onResize(); a.onLandResize(); }); }

  function observe(a) {
    live.add(a);
    if (!a.frozen && 'IntersectionObserver' in win) {
      if (!io) io = new IntersectionObserver(onIntersect, { threshold: [0, REVEAL_RATIO] });
      io.observe(a.el);
      if (a.landEl) io.observe(a.landEl);
    }
    if ('ResizeObserver' in win) {
      if (!ro) ro = new ResizeObserver(onResizeEntries);
      ro.observe(a.el);
      if (a.landEl) ro.observe(a.landEl);
    }
  }
  function unobserve(a) {
    live.delete(a);
    if (io) { io.unobserve(a.el); if (a.landEl) io.unobserve(a.landEl); }
    if (ro) { ro.unobserve(a.el); if (a.landEl) ro.unobserve(a.landEl); }
  }

  let globalsBound = false;
  function bindGlobals() {
    if (globalsBound) return;
    globalsBound = true;
    doc.addEventListener('visibilitychange', () => {
      if (doc.hidden) return;                    // rAF loops stop on their own while hidden
      live.forEach((a) => a.guard(() => { a.maybeReveal(); a.resume(); a.wake(); }));
    });
    if (!('ResizeObserver' in win)) win.addEventListener('resize', onWindowResize);
    watchPixelRatio();
    if (mqReduce) {
      const onPref = () => live.forEach((a) => a.guard(() => a.onMotionPreference()));
      if (mqReduce.addEventListener) mqReduce.addEventListener('change', onPref);
      else if (mqReduce.addListener) mqReduce.addListener(onPref);
    }
  }

  /** Re-layout when devicePixelRatio changes (browser zoom, moving between screens). */
  function watchPixelRatio() {
    if (!win.matchMedia) return;
    try {
      const mq = win.matchMedia('(resolution: ' + (win.devicePixelRatio || 1) + 'dppx)');
      const onChange = () => {
        if (mq.removeEventListener) mq.removeEventListener('change', onChange);
        else if (mq.removeListener) mq.removeListener(onChange);
        onWindowResize();
        watchPixelRatio();
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    } catch (e) { /* optional */ }
  }

  /** Landscapes take their colours from the page: re-read them when the theme may have changed (class / data-theme / OS). */
  let themeBound = false, themeTimer = 0;
  function watchTheme() {
    if (themeBound) return;
    themeBound = true;
    const refresh = () => {
      clearTimeout(themeTimer);
      themeTimer = setTimeout(() => live.forEach((a) => a.guard(() => a.onTheme())), 30);
    };
    try {
      if ('MutationObserver' in win) {
        const mo = new MutationObserver(refresh), opt = { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] };
        mo.observe(doc.documentElement, opt);
        if (doc.body) mo.observe(doc.body, opt);
      }
      const mq = win.matchMedia ? win.matchMedia('(prefers-color-scheme: dark)') : null;
      if (mq) { if (mq.addEventListener) mq.addEventListener('change', refresh); else if (mq.addListener) mq.addListener(refresh); }
    } catch (e) { /* optional */ }
  }

  /* ------------------------------------------------------------------ API -- */
  function init(root) {
    try {
      if (!win.HTMLCanvasElement || !win.Uint8ClampedArray) return;
      bindGlobals();
      const scope = (root && root.querySelectorAll) ? root : doc;
      const list = Array.prototype.slice.call(scope.querySelectorAll('.dz-avatar[data-src]'));
      if (scope !== doc && scope.matches && scope.matches('.dz-avatar[data-src]')) list.unshift(scope);
      list.forEach((el) => {
        if (byEl.has(el)) return;
        let a = null;
        try { a = new Avatar(el); byEl.set(el, a); a.setup(); } catch (err) { if (a) a.fail(err); }
      });
    } catch (err) { /* never throw: the plain <img> stays */ }
  }

  /** Run reverse sampling again from t = 1000 with new noise (and, with a landscape, a new trajectory). */
  function sample(el) {
    const a = el && byEl.get(el);
    if (a) a.guard(() => a.sample());
  }

  /** Set the timestep at once, like the slider (t is parsed as a number and clamped to 0..1000). */
  /** Sample again, but end in image i (0 = data-src, then data-srcs in order); any other i samples at random. */
  function sampleTo(el, i) {
    const a = el && byEl.get(el);
    if (a) a.guard(() => a.sampleTo(Number(i)));
  }

  function setT(el, t) {
    const a = el && byEl.get(el);
    const v = Number(t);
    if (a && isFinite(v)) a.guard(() => { a.userAction(); a.scrubTo(clamp(Math.round(v), 0, T)); });
  }

  function inspect(el) {
    const a = el && byEl.get(el);
    return a ? a.inspect() : null;
  }

  win.DiffusionAvatar = Object.freeze({
    version: VERSION, T: T, init: init, sample: sample, sampleTo: sampleTo, replay: sample, setT: setT, inspect: inspect, abar: abar,
  });

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', () => init(doc), { once: true });
  else init(doc);
})();
