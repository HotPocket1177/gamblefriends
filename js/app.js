/* ==========================================================================
   GambleFriends – the Prophecy Machine
   Shared engine: reels, (slightly) rigged outcomes, sound, particles,
   game picker, prophecy log and the first-visit tutorial.

   A page only has to provide elements with these ids (all optional except
   #reels and #spinBtn):
     #friendName #friendList(datalist) #slotMachine #reels #spinBtn #lever
     #timeBox #timeAmount #timeUnit #gamePicker #result #log #logClear
     #tutBtn #muteBtn #statSpins #statWins #statGames #statOdds
   and optionally  .bulbs[data-count]  containers for marquee lights.
   <body data-fx="gold|neon|chrome"> picks the particle style.
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  RIGGING – "like real slot machines, a bit, not much"
   *  Real odds of 3-in-a-row with N games would be 1/N² (≈0.7% with 12
   *  games), which is no fun. Instead we decide the outcome up-front like
   *  a real machine's RNG does:
   *    win chance  = clamp(BASE_LUCK / N, MIN, MAX) * HOUSE_EDGE
   *    e.g. 12 games ≈ 7% (~1 in 14 spins), 30+ games ≈ 2.6% (~1 in 40)
   *  and a good share of the losses are staged as near misses (two match,
   *  the third one stops *just* above/below the line after a long tease).
   * ------------------------------------------------------------------ */
  const RIG = {
    BASE_LUCK: 1.0,
    MIN: 0.03,
    MAX: 0.15,
    HOUSE_EDGE: 0.85,   // shown odds vs. real odds – the "rig"
    NEAR_MISS: 0.40     // share of losses that are staged near misses
  };

  const BASE = window.GF_ASSET_BASE || '';
  const GAMES = window.GF_GAMES || [];
  const CATS = window.GF_CATEGORIES || [];
  const BY_ID = Object.fromEntries(GAMES.map(g => [g.id, g]));

  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  const pickNot = (arr, ...not) => { const f = arr.filter(x => !not.includes(x)); return f.length ? pick(f) : pick(arr); };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const src = u => /^(https?:)?\/\//.test(u) ? u : BASE + u;
  const hue = id => { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

  const KEY = { sel: 'gf_selection', tut: 'gf_tutorial_seen', mute: 'gf_muted', log: 'gf_log', stats: 'gf_stats', target: 'gf_target' };
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };

  /* ------------------------------------------------------------------ *
   *  Selection state
   * ------------------------------------------------------------------ */
  let selected = new Set((store.get(KEY.sel, null) || window.GF_DEFAULT_SELECTION || []).filter(id => BY_ID[id]));
  if (selected.size < 3) selected = new Set(GAMES.slice(0, 12).map(g => g.id));
  /* the target game – the one the player wants the friend to hop on.
     It is always on the reels, whatever is ticked in the picker. */
  let target = BY_ID[store.get(KEY.target, null)] ? store.get(KEY.target, null) : null;
  const pool = () => { const s = new Set(selected); if (target) s.add(target); return [...s]; };
  const saveSel = () => store.set(KEY.sel, [...selected]);
  const targetName = () => target ? BY_ID[target].name : null;

  /* image with fallback chain -> text tile */
  function attachImage(holder, g, imgClass) {
    const list = g.img || [];
    if (!list.length) { holder.classList.add('is-text'); holder.style.setProperty('--hue', hue(g.id)); return null; }
    const im = new Image();
    if (imgClass) im.className = imgClass;
    im.alt = g.name; im.draggable = false; im.decoding = 'async';
    let i = 0;
    im.onerror = () => {
      i++;
      if (i < list.length) im.src = src(list[i]);
      else { im.remove(); holder.classList.add('is-text'); holder.style.setProperty('--hue', hue(g.id)); }
    };
    im.src = src(list[0]);
    return im;
  }
  function makeCell(id) {
    const g = BY_ID[id];
    const c = el('div', 'cell' + (g.logo ? ' is-logo' : ''));
    c.dataset.id = id; c.title = g.name;
    const im = attachImage(c, g);
    if (im) c.appendChild(im);
    c.appendChild(el('span', 'cell-name', g.name));
    return c;
  }
  const preloaded = new Set();
  function preload(ids) {
    ids.forEach(id => { if (preloaded.has(id)) return; preloaded.add(id); const g = BY_ID[id]; if (g.img && g.img[0]) { const i = new Image(); i.src = src(g.img[0]); } });
  }

  /* ------------------------------------------------------------------ *
   *  Sound (WebAudio synth – no files needed)
   * ------------------------------------------------------------------ */
  const sfx = {
    ctx: null, master: null, muted: store.get(KEY.mute, false), lastTick: 0,
    init() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain(); this.master.gain.value = this.muted ? 0 : .7;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    },
    setMuted(m) { this.muted = m; store.set(KEY.mute, m); if (this.master) this.master.gain.value = m ? 0 : .7; },
    tone(f, dur, type = 'sine', vol = .2, when = 0, slideTo = null) {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime + when, o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + .01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + .05);
    },
    noise(dur, vol = .2, when = 0, freq = 1200) {
      if (!this.ctx || this.muted) return;
      const t = this.ctx.currentTime + when, n = Math.floor(this.ctx.sampleRate * dur);
      const b = this.ctx.createBuffer(1, n, this.ctx.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
      const s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
      f.type = 'lowpass'; f.frequency.value = freq; g.gain.value = vol;
      s.buffer = b; s.connect(f); f.connect(g); g.connect(this.master); s.start(t);
    },
    tick() { const now = performance.now(); if (now - this.lastTick < 45) return; this.lastTick = now; this.tone(2400, .018, 'square', .025); },
    lever() { this.noise(.35, .18, 0, 1800); this.tone(180, .3, 'sawtooth', .06, 0, 60); },
    stop(i) { this.noise(.09, .35, 0, 700); this.tone(110 - i * 8, .14, 'sine', .35); },
    tease(dur) { this.tone(196, dur, 'sawtooth', .035, 0, 784); this.tone(98, dur, 'triangle', .06, 0, 392); },
    win() {
      [523, 659, 784, 1047, 784, 1047, 1319, 1568].forEach((f, i) => this.tone(f, .2, 'square', .07, i * .085));
      [1047, 1319, 1568].forEach(f => this.tone(f, 1.1, 'triangle', .09, .72));
      for (let i = 0; i < 26; i++) this.tone(2000 + Math.random() * 2400, .08, 'sine', .05, .3 + i * .06);
    },
    lose() { this.tone(392, .22, 'triangle', .14); this.tone(330, .22, 'triangle', .14, .22); this.tone(262, .55, 'triangle', .14, .44, 220); },
    nope() { this.tone(160, .18, 'square', .08); this.tone(120, .25, 'square', .08, .12); }
  };
  /* phones: a little buzz (Android; iPhones ignore it). Muting sound also mutes this. */
  const buzz = p => { if (!sfx.muted && navigator.vibrate) { try { navigator.vibrate(p); } catch (e) { /* not allowed */ } } };

  /* ------------------------------------------------------------------ *
   *  Particles
   * ------------------------------------------------------------------ */
  const fx = {
    cv: null, cx: null, parts: [], running: false,
    ensure() {
      if (this.cv) return;
      this.cv = el('canvas'); this.cv.id = 'gf-fx'; document.body.appendChild(this.cv);
      this.cx = this.cv.getContext('2d');
      const rs = () => { const d = Math.min(window.devicePixelRatio || 1, 2); this.cv.width = innerWidth * d; this.cv.height = innerHeight * d; this.cx.setTransform(d, 0, 0, d, 0, 0); };
      rs(); addEventListener('resize', rs);
    },
    burst(x, y, n, style) {
      this.ensure();
      if (innerWidth < 700) n = Math.round(n * .55);   // phones: fewer particles, smoother frames
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (Math.random() - .5) * Math.PI * 1.25, sp = 380 + Math.random() * 720;
        const kind = style === 'neon' ? 'spark' : style === 'chrome' ? (Math.random() < .55 ? 'confetti' : 'coin') : (Math.random() < .85 ? 'coin' : 'star');
        this.parts.push({
          kind, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 2.2 + Math.random() * 1.6,
          rot: Math.random() * 6.28, vr: (Math.random() - .5) * 14, size: kind === 'coin' ? 9 + Math.random() * 7 : 4 + Math.random() * 5,
          color: style === 'neon' ? pick(['#ff2bd6', '#22e8ff', '#fff36b', '#9d5cff']) : pick(['#e63946', '#f1faee', '#2ec4b6', '#ffbe0b', '#3a86ff']),
          px: x, py: y
        });
      }
      if (!this.running) { this.running = true; this.last = performance.now(); requestAnimationFrame(t => this.frame(t)); }
    },
    frame(t) {
      const dt = Math.min(.033, (t - this.last) / 1000); this.last = t;
      const c = this.cx; c.clearRect(0, 0, innerWidth, innerHeight);
      this.parts = this.parts.filter(p => (p.life += dt) < p.max && p.y < innerHeight + 60);
      for (const p of this.parts) {
        p.px = p.x; p.py = p.y;
        p.vy += (p.kind === 'confetti' ? 520 : p.kind === 'spark' ? 600 : 1300) * dt;
        if (p.kind === 'confetti') { p.vx *= .985; p.vy *= .985; }
        p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
        const fade = clamp((p.max - p.life) / .5, 0, 1);
        c.save(); c.globalAlpha = fade;
        if (p.kind === 'coin') {
          c.translate(p.x, p.y);
          const w = Math.abs(Math.cos(p.rot)) * p.size + 1.5;
          const gr = c.createLinearGradient(-w, -p.size, w, p.size);
          gr.addColorStop(0, '#fff6c2'); gr.addColorStop(.35, '#ffd23f'); gr.addColorStop(.7, '#d18f00'); gr.addColorStop(1, '#8a5a00');
          c.fillStyle = gr; c.beginPath(); c.ellipse(0, 0, w, p.size, 0, 0, 6.283); c.fill();
          c.strokeStyle = 'rgba(120,70,0,.7)'; c.lineWidth = 1.2; c.stroke();
          if (w > 5) { c.fillStyle = 'rgba(255,255,255,.55)'; c.beginPath(); c.ellipse(-w * .3, -p.size * .35, w * .25, p.size * .2, 0, 0, 6.283); c.fill(); }
        } else if (p.kind === 'star') {
          c.translate(p.x, p.y); c.rotate(p.rot); c.fillStyle = '#fff8d0';
          c.beginPath(); for (let i = 0; i < 8; i++) { const r = i % 2 ? p.size * .35 : p.size * 1.4; c.lineTo(Math.cos(i * .785) * r, Math.sin(i * .785) * r); } c.fill();
        } else if (p.kind === 'confetti') {
          c.translate(p.x, p.y); c.rotate(p.rot); c.scale(1, Math.cos(p.rot * 1.7));
          c.fillStyle = p.color; c.fillRect(-p.size, -p.size * .45, p.size * 2, p.size * .9);
        } else {
          c.globalCompositeOperation = 'lighter'; c.strokeStyle = p.color; c.lineWidth = 2.5; c.shadowBlur = 12; c.shadowColor = p.color;
          c.beginPath(); c.moveTo(p.px - p.vx * .03, p.py - p.vy * .03); c.lineTo(p.x, p.y); c.stroke();
        }
        c.restore();
      }
      if (this.parts.length) requestAnimationFrame(t2 => this.frame(t2)); else { this.running = false; c.clearRect(0, 0, innerWidth, innerHeight); }
    },
    flash(color) { const f = el('div', 'gf-flash'); f.style.background = color; document.body.appendChild(f); setTimeout(() => f.remove(), 800); }
  };

  /* ------------------------------------------------------------------ *
   *  Reels
   * ------------------------------------------------------------------ */
  const machine = $('#slotMachine') || $('#reels');
  const reelsEl = $('#reels');
  const reels = [0, 1, 2].map(() => {
    const r = el('div', 'reel'), s = el('div', 'strip');
    r.appendChild(s); reelsEl.appendChild(r);
    return { el: r, strip: s };
  });

  function layout(reel, ids, centerIdx) {
    reel.strip.textContent = '';
    ids.forEach(id => reel.strip.appendChild(makeCell(id)));
    reel.strip.style.transform = `translate3d(0,${yFor(reel, centerIdx)}px,0)`;
  }
  function yFor(reel, idx) {
    const H = reel.strip.firstElementChild.offsetHeight, RH = reel.el.clientHeight;
    return -idx * H + (RH - H) / 2;
  }
  function threeAround(center, pl) { return [pickNot(pl, center), center, pickNot(pl, center)]; }

  function initReels() {
    const pl = pool();
    reels.forEach(r => { r.cur = threeAround(pick(pl), pl); layout(r, r.cur, 1); });
  }
  addEventListener('resize', () => { if (!spinning) reels.forEach(r => layout(r, r.cur, 1)); });

  const easeOutBack = (u, c1) => { const c3 = c1 + 1; return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2); };

  /* Spins one reel so that `target` (above, centre, below) lands on the line.
     Symbols travel downwards like on a real machine. */
  function spinReel(reel, stops, T, onStop) {
    return new Promise(resolve => {
      const pl = pool();
      const H = reel.strip.firstElementChild.offsetHeight;
      const tk = .14, ta = .32, td = .7, c1 = 1.25, kick = H * .22;
      const tc = Math.max(.1, T - tk - ta - td);
      const denom = ta / 2 + tc + td / (c1 + 3);
      const nFill = Math.max(6, Math.round((24 * H * denom) / H) - 3);
      const fill = []; let last = stops[2];
      for (let i = 0; i < nFill; i++) {
        // the target game flashes past more often than it should – pure psychology, like real reels
        const id = (target && last !== target && Math.random() < .2) ? target : pickNot(pl, last, reel.cur[0]);
        fill.push(id); last = id;
      }
      const ids = [...stops, ...fill, ...reel.cur];
      layout(reel, ids, ids.length - 2);
      const y0 = yFor(reel, ids.length - 2);
      const D = (ids.length - 3) * H, vmax = D / denom;
      const Sa = vmax * ta / 2, Sc = vmax * tc, Dd = vmax * td / (c1 + 3);
      const t0 = performance.now(); let lastPos = 0, lastCell = 0, lastT = t0;
      const step = now => {
        const t = (now - t0) / 1000; let pos;
        if (t < tk) pos = -kick * Math.sin(Math.PI * t / tk);
        else {
          const u = t - tk;
          if (u < ta) pos = vmax * u * u / (2 * ta);
          else if (u < ta + tc) pos = Sa + vmax * (u - ta);
          else pos = Sa + Sc + Dd * easeOutBack(Math.min(1, (u - ta - tc) / td), c1);
        }
        const dt = Math.max(.001, (now - lastT) / 1000), v = Math.abs(pos - lastPos) / dt;
        lastPos = pos; lastT = now;
        reel.strip.style.transform = `translate3d(0,${y0 + pos}px,0)`;
        const blur = clamp(v / H * .16, 0, 5);
        reel.strip.style.filter = blur > .4 ? `blur(${blur.toFixed(1)}px) brightness(${(1 + blur * .04).toFixed(2)})` : '';
        const cellN = Math.floor(pos / H); if (cellN !== lastCell) { lastCell = cellN; sfx.tick(); }
        if (t < tk + ta + tc + td) requestAnimationFrame(step);
        else {
          reel.strip.style.filter = '';
          reel.cur = stops.slice();
          layout(reel, reel.cur, 1);
          reel.strip.children[1].classList.add('is-center');
          onStop && onStop();
          resolve();
        }
      };
      requestAnimationFrame(step);
    });
  }

  /* ------------------------------------------------------------------ *
   *  Outcome (decided before the reels move – like a real machine)
   * ------------------------------------------------------------------ */
  const winChance = n => clamp(RIG.BASE_LUCK / n, RIG.MIN, RIG.MAX) * RIG.HOUSE_EDGE;
  const shownOdds = n => clamp(RIG.BASE_LUCK / n, RIG.MIN, RIG.MAX);   // what the page advertises
  /* Only three of the TARGET game make the prophecy true. Triples of any
     other game never happen (that would look like a win that isn't one). */
  function decide(pl, g) {
    if (Math.random() < winChance(pl.length)) {
      return { win: true, targets: [threeAround(g, pl), threeAround(g, pl), threeAround(g, pl)], game: g };
    }
    if (Math.random() < RIG.NEAR_MISS) {
      const h = pickNot(pl, g);
      const third = Math.random() < .5 ? [g, h, pickNot(pl, g, h)] : [pickNot(pl, g, h), h, g];
      return { win: false, near: true, targets: [threeAround(g, pl), threeAround(g, pl), third], game: g };
    }
    let a = pick(pl), b = pick(pl), c = pick(pl);
    if (a === b && b === c) c = pickNot(pl, a);
    const near = a === g && b === g;
    // sprinkle the target just above/below the line now and then – "so close"
    const around = id => { const t = threeAround(id, pl); if (id !== g && Math.random() < .3) t[Math.random() < .5 ? 0 : 2] = g; return t; };
    return { win: false, near, targets: [around(a), around(b), around(c)], game: g };
  }

  /* ------------------------------------------------------------------ *
   *  Spin
   * ------------------------------------------------------------------ */
  const friendIn = $('#friendName'), amountIn = $('#timeAmount'), unitIn = $('#timeUnit');
  const resultEl = $('#result'), spinBtn = $('#spinBtn'), lever = $('#lever');
  let spinning = false;

  function bad(input, msg) {
    sfx.init(); sfx.nope(); buzz([30, 40, 30]);
    if (input) { input.classList.remove('gf-bad'); void input.offsetWidth; input.classList.add('gf-bad'); input.focus(); setTimeout(() => input.classList.remove('gf-bad'), 900); }
    showResult('error', 'Hold on.', msg);
  }
  function showResult(kind, title, text, extra) {
    if (!resultEl) return;
    resultEl.className = 'result result-' + kind;
    resultEl.innerHTML = '';
    resultEl.appendChild(el('div', 'result-title', title));
    if (text) resultEl.appendChild(el('div', 'result-text', text));
    if (extra) resultEl.appendChild(el('div', 'result-extra', extra));
    resultEl.classList.remove('pop'); void resultEl.offsetWidth; resultEl.classList.add('pop');
  }

  const LOSE_LINES = ['The machine says no. {who} stays offline.', 'Not today. {game} remains un-hopped.', 'The spirits are unconvinced.', 'Nothing. Spin again?', 'The reels have spoken: {who} has "something to do".'];
  const NEAR_LINES = ['SO close. {who} almost hopped on {game}.', 'One reel away from destiny…', 'Almost! The third reel chickened out.'];

  async function spin() {
    if (spinning) return;
    sfx.init();
    const friend = (friendIn && friendIn.value || '').trim();
    const amount = amountIn ? parseFloat(amountIn.value) : 1;
    const unit = unitIn ? unitIn.value : 'days';
    if (friendIn && !friend) return bad(friendIn, "Type your friend's name first.");
    if (!target) return bad($('#targetGame') || $('#targetBox'), `Which game should ${friend || 'they'} hop on? Pick the target game.`);
    if (amountIn && !(amount > 0)) return bad(amountIn, `How long until ${friend || 'they'} hops on ${targetName()}? Enter a number.`);
    const pl = pool();
    if (pl.length < 3) return bad(null, 'Pick at least 3 games for the reels.');

    spinning = true;
    machine.classList.remove('win', 'lose', 'near', 'anticipate');
    machine.classList.add('spinning');
    reels.forEach(r => r.el.classList.remove('stopped', 'tease'));
    spinBtn && (spinBtn.disabled = true);
    if (lever) { lever.classList.remove('pulled'); void lever.offsetWidth; lever.classList.add('pulled'); }
    sfx.lever();
    showResult('spinning', 'Spinning…', `Will ${friend || 'they'} hop on ${targetName()} within ${amount} ${unit}?`);

    const out = decide(pl, target);
    document.dispatchEvent(new CustomEvent('gf:spin', { detail: { friend, game: target } }));
    const tease = out.targets[0][1] === target && out.targets[1][1] === target;
    const durs = [1.45, 2.05, tease ? 4.4 : 2.65];
    await wait(160);
    await Promise.all(reels.map((r, i) => wait(i * 70).then(() => spinReel(r, out.targets[i], durs[i], () => {
      r.el.classList.add('stopped');
      sfx.stop(i); buzz(i === 2 ? 25 : 12);
      machine.classList.remove('thunk'); void machine.offsetWidth; machine.classList.add('thunk');
      if (i === 1 && tease) { machine.classList.add('anticipate'); reels[2].el.classList.add('tease'); sfx.tease(durs[2] - durs[1] - .1); }
    }))));
    machine.classList.remove('spinning', 'anticipate');
    reels[2].el.classList.remove('tease');
    finish(out, friend, amount, unit);
    spinning = false;
    spinBtn && (spinBtn.disabled = false);
  }

  function finish(out, friend, amount, unit) {
    const stats = store.get(KEY.stats, { spins: 0, wins: 0 });
    stats.spins++;
    const entry = { t: Date.now(), friend, amount, unit, win: out.win, near: !!out.near, game: out.game };
    const who = friend || 'Your friend', gname = BY_ID[out.game].name;
    if (out.win) {
      stats.wins++;
      const g = BY_ID[out.game];
      const ms = { minutes: 6e4, hours: 36e5, days: 864e5, weeks: 6048e5 }[unit] || 864e5;
      const deadline = new Date(Date.now() + amount * ms);
      entry.game = out.game; entry.deadline = deadline.getTime();
      machine.classList.add('win', 'shake');
      setTimeout(() => machine.classList.remove('shake'), 600);
      sfx.win(); buzz([70, 50, 70, 50, 220]);
      const r = reelsEl.getBoundingClientRect(), style = document.body.dataset.fx || 'gold';
      fx.flash(style === 'neon' ? 'radial-gradient(circle, rgba(255,43,214,.55), transparent 70%)' : 'radial-gradient(circle, rgba(255,230,120,.6), transparent 70%)');
      [0, 260, 520, 900].forEach((d, i) => setTimeout(() => fx.burst(r.left + r.width * (i % 2 ? .25 : .75) * (i === 0 ? 2 / 3 : 1), r.top + r.height / 2, i ? 60 : 110, style), d));
      showResult('win', 'PROPHECY CONFIRMED', `${who} WILL hop on ${g.name} within ${amount} ${unit}.`,
        'Deadline: ' + deadline.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' · Reward: bragging rights');
    } else {
      machine.classList.add('lose');
      if (out.near) { machine.classList.add('near'); showResult('near', 'NEAR MISS', pick(NEAR_LINES).replace('{who}', who).replace('{game}', gname)); }
      else showResult('lose', 'No prophecy', pick(LOSE_LINES).replace('{who}', who).replace('{game}', gname));
      sfx.lose();
    }
    store.set(KEY.stats, stats);
    const log = store.get(KEY.log, []); log.unshift(entry); store.set(KEY.log, log.slice(0, 100));
    renderLog(); renderStats();
    document.dispatchEvent(new CustomEvent('gf:result', { detail: entry }));
  }

  if (spinBtn) spinBtn.addEventListener('click', spin);
  if (lever) lever.addEventListener('click', spin);
  document.addEventListener('keydown', e => {
    if (tut.open) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (e.code === 'Space' && !['input', 'textarea', 'select', 'button'].includes(tag)) { e.preventDefault(); spin(); }
    if (e.key === 'Enter' && (e.target === friendIn || e.target === amountIn)) { e.preventDefault(); spin(); }
  });

  /* ------------------------------------------------------------------ *
   *  Log + stats
   * ------------------------------------------------------------------ */
  function fmtDate(t) { return new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function renderLog() {
    const body = $('#log'); const log = store.get(KEY.log, []);
    const dl = $('#friendList');
    if (dl) { dl.textContent = ''; [...new Set(log.map(e => e.friend).filter(Boolean))].slice(0, 30).forEach(f => { const o = el('option'); o.value = f; dl.appendChild(o); }); }
    if (!body) return;
    body.textContent = '';
    if (!log.length) { const tr = el('tr'), td = el('td', 'log-empty', 'No prophecies yet. Pull the lever!'); td.colSpan = 5; tr.appendChild(td); body.appendChild(tr); return; }
    log.slice(0, 30).forEach(e => {
      const tr = el('tr', e.win ? 'log-win' : e.near ? 'log-near' : 'log-lose');
      tr.appendChild(el('td', null, fmtDate(e.t)));
      tr.appendChild(el('td', null, e.friend || '—'));
      tr.appendChild(el('td', null, e.game && BY_ID[e.game] ? BY_ID[e.game].name : '—'));
      tr.appendChild(el('td', null, `${e.amount} ${e.unit}`));
      tr.appendChild(el('td', null, e.win ? `✔ PROPHECY! (by ${fmtDate(e.deadline)})` : e.near ? '✘ near miss' : '✘ no'));
      body.appendChild(tr);
    });
  }
  const lc = $('#logClear');
  if (lc) lc.addEventListener('click', e => { e.preventDefault(); if (confirm('Clear the prophecy log and stats?')) { store.set(KEY.log, []); store.set(KEY.stats, { spins: 0, wins: 0 }); renderLog(); renderStats(); } });

  function renderStats() {
    const s = store.get(KEY.stats, { spins: 0, wins: 0 }), set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
    set('#statSpins', s.spins); set('#statWins', s.wins); set('#statGames', selected.size);
    const n = pool().length;
    set('#statGames', n);
    set('#statOdds', n >= 3 ? (shownOdds(n) * 100).toFixed(1) + '%' : '—');
  }

  /* ------------------------------------------------------------------ *
   *  Target game UI hooks (all optional – a page uses whichever it wants)
   *    <select id="targetGame">              filled with every game, grouped
   *    [data-gf="target-name"]               shows the target's name (data-empty = placeholder)
   *    [data-gf="target-img"]                shows the target as a reel tile
   *    [data-gf="friend-name"]               mirrors the friend name input
   *    [data-gf="open-gallery"]              click -> pick the target from a gallery
   *    [data-gf="random-target"]             click -> random target from the reels
   *    #gamePicker[data-target-pick]         adds a 🎯 button to each game row
   * ------------------------------------------------------------------ */
  function setTarget(id) {
    if (!BY_ID[id] || spinning) return;
    target = id; store.set(KEY.target, id);
    renderTarget(); pickerSync(); renderStats();
    document.dispatchEvent(new CustomEvent('gf:target', { detail: { id, game: BY_ID[id] } }));
  }
  function renderTarget() {
    const sel = $('#targetGame'); if (sel) sel.value = target || '';
    document.querySelectorAll('[data-gf="target-name"]').forEach(e => { e.textContent = target ? BY_ID[target].name : (e.dataset.empty || '???'); e.classList.toggle('is-empty', !target); });
    document.querySelectorAll('[data-gf="target-img"]').forEach(e => {
      e.textContent = ''; e.classList.toggle('is-empty', !target);
      if (target) { const c = makeCell(target); c.classList.add('target-cell'); e.appendChild(c); }
      else e.appendChild(el('div', 'target-empty', e.dataset.empty || '?'));
    });
  }
  (function initTargetUI() {
    const sel = $('#targetGame');
    if (sel) {
      const o0 = el('option', null, sel.dataset.placeholder || '— pick a game —'); o0.value = ''; sel.appendChild(o0);
      CATS.forEach(cat => {
        const og = el('optgroup'); og.label = cat.name;
        GAMES.filter(g => g.cat === cat.id).forEach(g => { const o = el('option', null, g.name); o.value = g.id; og.appendChild(o); });
        sel.appendChild(og);
      });
      sel.addEventListener('change', () => { if (sel.value) setTarget(sel.value); });
    }
    const mirror = () => document.querySelectorAll('[data-gf="friend-name"]').forEach(e => { const v = friendIn && friendIn.value.trim(); e.textContent = v || e.dataset.empty || 'your friend'; e.classList.toggle('is-empty', !v); });
    if (friendIn) friendIn.addEventListener('input', mirror);
    mirror();
    document.querySelectorAll('[data-gf="open-gallery"]').forEach(b => b.addEventListener('click', e => { e.preventDefault(); openGallery(); }));
    document.querySelectorAll('[data-gf="random-target"]').forEach(b => b.addEventListener('click', e => { e.preventDefault(); setTarget(pick(pool().length ? pool() : GAMES.map(g => g.id))); }));
  })();

  /* gallery popup for picking the target */
  let gal = null;
  function openGallery() {
    if (spinning) return;
    if (!gal) {
      const ov = el('div', 'gf-gallery-overlay'), box = el('div', 'gf-gallery');
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
      const head = el('div', 'gf-gallery-title'); head.appendChild(el('span', null, 'Choose the game they must hop on'));
      const x = el('button', 'gf-gallery-close', '×'); x.type = 'button'; x.title = 'Close'; head.appendChild(x);
      const bar = el('div', 'gf-gallery-bar');
      const q = el('input', 'gf-gallery-search'); q.type = 'search'; q.placeholder = 'Search 150+ games…';
      const rnd = el('button', 'gf-gallery-random', '🎲 Random'); rnd.type = 'button';
      bar.append(q, rnd);
      const grid = el('div', 'gf-gallery-grid');
      CATS.forEach(cat => {
        const gs = GAMES.filter(g => g.cat === cat.id); if (!gs.length) return;
        const h = el('div', 'gf-gallery-cat', cat.name); grid.appendChild(h);
        gs.forEach(g => {
          const b = el('button', 'gf-gal-item'); b.type = 'button'; b.dataset.id = g.id; b.dataset.name = g.name.toLowerCase(); b.dataset.cat = cat.id;
          b.appendChild(makeCell(g.id)); b.appendChild(el('span', 'gf-gal-name', g.name));
          b.addEventListener('click', () => { setTarget(g.id); close(); });
          grid.appendChild(b);
        });
      });
      box.append(head, bar, grid); ov.appendChild(box);
      const close = () => { ov.remove(); document.removeEventListener('keydown', esc); };
      const esc = e => { if (e.key === 'Escape') close(); };
      ov.addEventListener('click', e => { if (e.target === ov) close(); });
      x.addEventListener('click', close);
      rnd.addEventListener('click', () => { setTarget(pick(GAMES).id); close(); });
      q.addEventListener('input', () => {
        const s = q.value.trim().toLowerCase();
        grid.querySelectorAll('.gf-gal-item').forEach(b => b.hidden = !!s && !b.dataset.name.includes(s));
        grid.querySelectorAll('.gf-gallery-cat').forEach(h => { let n = h.nextElementSibling, any = false; while (n && !n.classList.contains('gf-gallery-cat')) { if (!n.hidden) any = true; n = n.nextElementSibling; } h.hidden = !any; });
      });
      gal = { ov, q, grid, esc };
    }
    document.body.appendChild(gal.ov);
    document.addEventListener('keydown', gal.esc);
    gal.grid.querySelectorAll('.gf-gal-item').forEach(b => b.classList.toggle('is-target', b.dataset.id === target));
    gal.q.value = ''; gal.q.dispatchEvent(new Event('input'));
    setTimeout(() => gal.q.focus(), 30);
  }

  /* ------------------------------------------------------------------ *
   *  Game picker
   * ------------------------------------------------------------------ */
  let pickerSync = () => {};
  function renderPicker() {
    const root = $('#gamePicker'); if (!root) return;
    root.textContent = '';
    const bar = el('div', 'gp-toolbar');
    const search = el('input', 'gp-search'); search.type = 'search'; search.placeholder = 'Search games…';
    const mk = (txt, fn) => { const b = el('button', 'gp-btn', txt); b.type = 'button'; b.addEventListener('click', fn); return b; };
    const count = el('span', 'gp-count');
    bar.append(search,
      mk('Select all', () => { GAMES.forEach(g => selected.add(g.id)); sync(); }),
      mk('Select none', () => { selected.clear(); sync(); }),
      mk('Defaults', () => { selected = new Set(window.GF_DEFAULT_SELECTION); sync(); }),
      count);
    root.appendChild(bar);
    const boxes = new Map(), heads = [];
    CATS.forEach(cat => {
      const games = GAMES.filter(g => g.cat === cat.id); if (!games.length) return;
      const sec = el('div', 'gp-cat'), head = el('div', 'gp-cat-head');
      const h = el('span', 'gp-cat-name', cat.name), n = el('span', 'gp-cat-n');
      const all = el('a', 'gp-link', 'all'), none = el('a', 'gp-link', 'none'); all.href = none.href = '#';
      all.addEventListener('click', e => { e.preventDefault(); games.forEach(g => selected.add(g.id)); sync(); });
      none.addEventListener('click', e => { e.preventDefault(); games.forEach(g => selected.delete(g.id)); sync(); });
      head.append(h, n, all, none); sec.appendChild(head);
      const list = el('div', 'gp-list');
      games.forEach(g => {
        const lab = el('label', 'gp-game'), cb = el('input'); cb.type = 'checkbox'; cb.value = g.id;
        cb.addEventListener('change', () => { cb.checked ? selected.add(g.id) : selected.delete(g.id); sync(); });
        const thumb = el('span', 'gp-thumb' + (g.logo ? ' is-logo' : ''));
        const im = attachImage(thumb, g);
        if (im) { im.loading = 'lazy'; thumb.appendChild(im); }
        lab.append(cb, thumb);
        lab.appendChild(el('span', 'gp-name', g.name));
        if (root.dataset.targetPick) {
          const tb = el('button', 'gp-target', '🎯'); tb.type = 'button'; tb.title = `Make ${g.name} the target game`;
          tb.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); setTarget(g.id); });
          lab.appendChild(tb);
        }
        lab.dataset.name = g.name.toLowerCase();
        list.appendChild(lab); boxes.set(g.id, cb);
      });
      sec.appendChild(list); root.appendChild(sec);
      heads.push({ sec, n, games });
    });
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      heads.forEach(({ sec }) => {
        let any = false;
        sec.querySelectorAll('.gp-game').forEach(l => { const hit = !q || l.dataset.name.includes(q); l.classList.toggle('hidden', !hit); any = any || hit; });
        sec.classList.toggle('hidden', !any);
      });
    });
    function sync() {
      boxes.forEach((cb, id) => {
        const isT = id === target;
        cb.checked = selected.has(id) || isT; cb.disabled = isT;
        cb.parentElement.classList.toggle('on', cb.checked);
        cb.parentElement.classList.toggle('is-target', isT);
        cb.parentElement.title = isT ? 'Target game: always on the reels' : '';
      });
      const pl = pool();
      heads.forEach(({ n, games }) => { n.textContent = `(${games.filter(g => pl.includes(g.id)).length}/${games.length})`; });
      count.textContent = `${pl.length} of ${GAMES.length} on the reels` + (pl.length < 3 ? ' – pick at least 3!' : '');
      count.classList.toggle('gp-warn', pl.length < 3);
      saveSel(); renderStats(); preload(pl);
      if (!spinning && pl.length >= 3) reels.forEach(r => { if (r.cur.some(id => !pl.includes(id))) { r.cur = threeAround(pick(pl), pl); layout(r, r.cur, 1); } });
    }
    pickerSync = sync;
    sync();
  }

  /* ------------------------------------------------------------------ *
   *  Marquee bulbs
   * ------------------------------------------------------------------ */
  document.querySelectorAll('.bulbs[data-count]').forEach(b => {
    const n = +b.dataset.count; for (let i = 0; i < n; i++) { const s = el('span', 'bulb'); s.style.setProperty('--i', i); b.appendChild(s); }
  });

  /* ------------------------------------------------------------------ *
   *  Tutorial
   * ------------------------------------------------------------------ */
  const STEPS = [
    { sel: null, title: 'Welcome to the Prophecy Machine', text: 'Predict when your friend will finally hop on a game, then let the machine decide whether your prophecy comes true. This quick tour takes 20 seconds.' },
    { sel: '#friendName', title: '1. Who are we talking about?', text: "Type your friend's name here: the one who always says \"I'll hop on later\"." },
    { sel: '#targetBox', title: '2. Which game?', text: 'Pick the game you want them to hop on. That game becomes the jackpot symbol and is always on the reels.' },
    { sel: '#slotMachine', title: '3. The machine', text: 'Land 3× your chosen game and the prophecy comes TRUE: your friend will hop on it. Anything else and nothing happens. (Like every slot machine, it is a little rigged.)' },
    { sel: '#timeBox', title: '4. How long?', text: 'How long do you think it will take them to hop on? Enter a number and pick minutes, hours, days or weeks.' },
    { sel: '#gamePicker', title: '5. The other symbols', text: 'Choose which other games spin on the reels as decoys. Fewer games means better odds.' },
    { sel: '#spinBtn', title: '6. Spin!', text: 'Pull the lever or hit PLAY (or press Space). Good luck.' },
    { sel: '#tutBtn', title: 'Need this again?', text: 'Click here any time to replay the tutorial.' }
  ];
  const tut = { open: false, i: 0, ov: null };
  function tutBuild() {
    const ov = el('div', 'tut-overlay'), spot = el('div', 'tut-spot'), box = el('div', 'tut-box');
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
    const title = el('div', 'tut-title'), text = el('div', 'tut-text'), foot = el('div', 'tut-foot');
    const cnt = el('span', 'tut-count'), skip = el('button', 'tut-skip', 'Skip tutorial'), back = el('button', 'tut-back', '« Back'), next = el('button', 'tut-next', 'Next »');
    [skip, back, next].forEach(b => b.type = 'button');
    foot.append(cnt, skip, back, next); box.append(title, text, foot); ov.append(spot, box);
    skip.addEventListener('click', tutClose);
    back.addEventListener('click', () => tutGo(tut.i - 1));
    next.addEventListener('click', () => tut.i >= STEPS.length - 1 ? tutClose() : tutGo(tut.i + 1));
    Object.assign(tut, { ov, spot, box, title, text, cnt, back, next });
  }
  function tutOpen() {
    if (!tut.ov) tutBuild();
    document.body.appendChild(tut.ov); tut.open = true; tutGo(0);
    addEventListener('resize', tutPlace); addEventListener('scroll', tutPlace, true);
  }
  function tutClose() {
    tut.open = false; store.set(KEY.tut, true);
    if (tut.ov) tut.ov.remove();
    removeEventListener('resize', tutPlace); removeEventListener('scroll', tutPlace, true);
  }
  function tutGo(i) {
    tut.i = clamp(i, 0, STEPS.length - 1);
    const s = STEPS[tut.i];
    tut.title.textContent = s.title; tut.text.textContent = s.text;
    tut.cnt.textContent = `${tut.i + 1} / ${STEPS.length}`;
    tut.back.disabled = tut.i === 0;
    tut.next.textContent = tut.i === STEPS.length - 1 ? 'Done' : 'Next »';
    const t = s.sel && $(s.sel);
    if (t) t.scrollIntoView({ behavior: 'smooth', block: t.offsetHeight > innerHeight * .6 ? 'start' : 'center' });
    tutPlace(); setTimeout(tutPlace, 450);
    tut.next.focus({ preventScroll: true });
  }
  function tutPlace() {
    if (!tut.open) return;
    const s = STEPS[tut.i], t = s.sel && $(s.sel);
    tut.ov.classList.toggle('no-target', !t);
    const bw = tut.box.offsetWidth, bh = tut.box.offsetHeight;
    if (!t) { tut.box.style.left = (innerWidth - bw) / 2 + 'px'; tut.box.style.top = Math.max(12, (innerHeight - bh) / 2) + 'px'; return; }
    const r = t.getBoundingClientRect(), pad = 6;
    const top = Math.max(4, r.top - pad), bottom = Math.min(innerHeight - 4, r.bottom + pad);
    Object.assign(tut.spot.style, { left: r.left - pad + 'px', top: top + 'px', width: r.width + pad * 2 + 'px', height: Math.max(0, bottom - top) + 'px' });
    let y = bottom + 12;
    if (y + bh > innerHeight - 8) y = top - bh - 12;
    if (y < 8) y = innerHeight - bh - 12;
    tut.box.style.top = y + 'px';
    tut.box.style.left = clamp(r.left + r.width / 2 - bw / 2, 8, innerWidth - bw - 8) + 'px';
  }
  document.addEventListener('keydown', e => {
    if (!tut.open) return;
    if (e.key === 'Escape') tutClose();
    else if (e.key === 'ArrowRight') tutGo(tut.i + 1);
    else if (e.key === 'ArrowLeft') tutGo(tut.i - 1);
  });
  const tb = $('#tutBtn'); if (tb) tb.addEventListener('click', e => { e.preventDefault(); tutOpen(); });

  /* mute */
  const mb = $('#muteBtn');
  function renderMute() { if (mb) { mb.textContent = sfx.muted ? (mb.dataset.off || 'Sound: off') : (mb.dataset.on || 'Sound: on'); mb.setAttribute('aria-pressed', String(!sfx.muted)); } }
  if (mb) mb.addEventListener('click', e => { e.preventDefault(); sfx.init(); sfx.setMuted(!sfx.muted); renderMute(); });

  /* ------------------------------------------------------------------ *
   *  Boot
   * ------------------------------------------------------------------ */
  initReels();
  renderPicker();
  renderTarget();
  renderLog(); renderStats(); renderMute();
  showResult('idle', 'Ready when you are.', "Type a friend's name and a timeframe, then pull the lever.");
  if (!store.get(KEY.tut, false) && !/no-tutorial/.test(location.hash)) setTimeout(tutOpen, 500);
  // the first-time tutorial skips steps whose element isn't on this page
  STEPS.splice(0, STEPS.length, ...STEPS.filter(s => !s.sel || $(s.sel)));

  window.GambleFriends = { spin, openTutorial: tutOpen, openGallery, setTarget, RIG };
})();
