/* Pitch simulation + rendering. Coordinates are metres on a 105 x 68 pitch,
   you defend the goal on the LEFT (x = 0). */
(function () {
  const PITCH_W = 105, PITCH_H = 68;
  const VIEW = { x0: -4, x1: 76, y0: -3, y1: 71 };   // visible window (metres)
  const GOAL_Y = PITCH_H / 2;

  const DIFFICULTY = {
    easy:   { defenders: 4, attackers: 3, speed: 3.0 },
    normal: { defenders: 6, attackers: 5, speed: 4.5 },
    hard:   { defenders: 8, attackers: 7, speed: 6.0 }
  };

  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  class Game {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.defenders = [];
      this.attackers = [];
      this.carrier = null;
      this.cursor = null;
      this.target = null;
      this.visible = false;
      this.outcome = null;      // null | 'hit' | 'miss'
      this.time = 0;
      this.l1Chain = { last: -1e9 };
      this.flickTrail = null;   // visual feedback of last flick
      this.resize();
      window.addEventListener('resize', () => this.resize());
    }

    resize() {
      const dpr = window.devicePixelRatio || 1;
      const rect = this.canvas.getBoundingClientRect();
      this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
      this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
      const vw = VIEW.x1 - VIEW.x0, vh = VIEW.y1 - VIEW.y0;
      this.scale = Math.min(this.canvas.width / vw, this.canvas.height / vh);
      this.offX = (this.canvas.width - vw * this.scale) / 2 - VIEW.x0 * this.scale;
      this.offY = (this.canvas.height - vh * this.scale) / 2 - VIEW.y0 * this.scale;
    }

    sx(x) { return this.offX + x * this.scale; }
    sy(y) { return this.offY + y * this.scale; }

    /* ---------------- scenario generation ---------------- */

    newScene(settings) {
      const diff = DIFFICULTY[settings.difficulty] || DIFFICULTY.normal;
      this.speed = diff.speed;
      const placed = [];
      const free = (p, min) => placed.every(q => dist(p, q) >= min);
      const place = (gen, min = 4.5) => {
        for (let i = 0; i < 200; i++) { const p = gen(); if (free(p, min)) { placed.push(p); return p; } }
        const p = gen(); placed.push(p); return p;
      };

      // Ball carrier first: somewhere in front of the defence
      const carrier = place(() => ({ x: rand(32, 54), y: rand(8, 60) }));

      // Defenders: a back line (up to 4) plus midfielders, with random shape
      const defenders = [];
      const backCount = Math.min(4, diff.defenders);
      const lineX = rand(12, 22);
      for (let i = 0; i < backCount; i++) {
        const baseY = 10 + (48 / (backCount - 1 || 1)) * i + (backCount === 1 ? 24 : 0);
        defenders.push(place(() => ({ x: lineX + rand(-3, 3), y: baseY + rand(-5, 5) })));
      }
      const midCount = diff.defenders - backCount;
      for (let i = 0; i < midCount; i++) {
        const baseY = 12 + (44 / (midCount - 1 || 1)) * i + (midCount === 1 ? 22 : 0);
        defenders.push(place(() => ({ x: rand(25, 40), y: baseY + rand(-6, 6) })));
      }

      // Other attackers spread around the final third
      const attackers = [carrier];
      for (let i = 1; i < diff.attackers; i++) {
        attackers.push(place(() => ({ x: rand(16, 52), y: rand(5, 63) })));
      }

      this.defenders = defenders.map((p, i) => ({
        x: p.x, y: p.y, hx: p.x, hy: p.y, num: [2, 5, 4, 3, 6, 8, 10, 7][i] || i + 2, team: 'def'
      }));
      this.attackers = attackers.map((p, i) => ({
        x: p.x, y: p.y, num: [9, 11, 7, 10, 8, 14, 17][i] || i + 9, team: 'att',
        drift: rand(-1.5, 1.5)
      }));
      this.carrier = this.attackers[0];
      this.carrier.aimY = clamp(this.carrier.y + rand(-10, 10), 22, 46);

      // Choose target by rule
      let rule = settings.targetRule;
      if (rule === 'mixed') rule = pick(['closest', 'goalside', 'random', 'random']);
      this.rule = rule;
      this.target = this.chooseTarget(rule);

      // Cursor starts on a defender away from the target (like a bad auto-switch)
      const others = this.defenders.filter(d => d !== this.target)
        .sort((a, b) => dist(b, this.target) - dist(a, this.target));
      const far = others.slice(0, Math.max(1, Math.ceil(others.length / 2)));
      this.cursor = pick(far);

      this.l1Chain = { last: -1e9 };
      this.flickTrail = null;
      this.outcome = null;
      this.visible = true;
      this.time = 0;
    }

    chooseTarget(rule) {
      const c = this.carrier;
      if (rule === 'closest') {
        return this.defenders.slice().sort((a, b) => dist(a, c) - dist(b, c))[0];
      }
      if (rule === 'goalside') {
        // defender closest to the carrier's path to goal (40% of the way)
        const p = { x: c.x + (0 - c.x) * 0.4, y: c.y + (GOAL_Y - c.y) * 0.4 };
        return this.defenders.slice().sort((a, b) => dist(a, p) - dist(b, p))[0];
      }
      return pick(this.defenders);
    }

    hide() { this.visible = false; this.outcome = null; }

    /* ---------------- switching ---------------- */

    /* L1 / LB: first press grabs the defender closest to the ball; quick
       repeat presses cycle outward by distance (FIFA-style). */
    switchNearest(now) {
      const order = this.defenders.slice().sort((a, b) => dist(a, this.carrier) - dist(b, this.carrier));
      let next;
      const chaining = now - this.l1Chain.last < 900;
      if (!chaining) {
        next = order[0] === this.cursor ? order[1] : order[0];
      } else {
        const i = order.indexOf(this.cursor);
        next = order[(i + 1) % order.length];
      }
      this.l1Chain.last = now;
      return this.setCursor(next);
    }

    /* Right-stick flick: pick the teammate that best lines up with the
       flick direction, measured from the currently controlled player. */
    switchDirectional(dir) {
      const from = this.cursor;
      const ang = Math.atan2(dir.y, dir.x);
      this.flickTrail = { x: from.x, y: from.y, ang, t: 0 };
      let best = null, bestScore = Infinity;
      for (const cone of [35, 60]) {
        for (const d of this.defenders) {
          if (d === from) continue;
          const vx = d.x - from.x, vy = d.y - from.y;
          const dd = Math.hypot(vx, vy);
          if (dd < 0.01) continue;
          let diff = Math.abs(Math.atan2(vy, vx) - ang) * 180 / Math.PI;
          if (diff > 180) diff = 360 - diff;
          if (diff > cone) continue;
          const score = dd * (1 + diff / 25);
          if (score < bestScore) { bestScore = score; best = d; }
        }
        if (best) break;
      }
      if (!best) return false;
      return this.setCursor(best);
    }

    setCursor(d) {
      if (!d || d === this.cursor) return false;
      this.cursor = d;
      return true;
    }

    get onTarget() { return this.cursor === this.target; }

    /* ---------------- simulation ---------------- */

    update(dt, move, frozen) {
      if (!this.visible) return;
      this.time += dt;
      if (this.flickTrail) { this.flickTrail.t += dt; if (this.flickTrail.t > 0.35) this.flickTrail = null; }
      if (frozen) return;

      const v = this.speed;
      const c = this.carrier;

      // Ball carrier drives at goal
      const gx = 11, gy = c.aimY;
      const cdx = gx - c.x, cdy = gy - c.y, cm = Math.hypot(cdx, cdy);
      if (cm > 0.5) { c.x += (cdx / cm) * v * dt; c.y += (cdy / cm) * v * dt; }

      // Support runs
      for (const a of this.attackers) {
        if (a === c) continue;
        a.x = Math.max(8, a.x - v * 0.7 * dt);
        a.y = clamp(a.y + a.drift * dt, 3, PITCH_H - 3);
      }

      // AI defenders drop and shift toward the ball side
      for (const d of this.defenders) {
        if (d === this.cursor) continue;
        const tx = Math.max(6, d.hx - this.time * v * 0.45);
        const ty = d.hy + (c.y - GOAL_Y) * 0.3;
        const dx = tx - d.x, dy = ty - d.y, m = Math.hypot(dx, dy);
        const step = Math.min(m, v * 0.8 * dt);
        if (m > 0.01) { d.x += (dx / m) * step; d.y += (dy / m) * step; }
      }

      // Controlled defender follows left stick
      if (move && (move.x || move.y)) {
        const s = 7.5;
        this.cursor.x = clamp(this.cursor.x + move.x * s * dt, 0.5, PITCH_W - 0.5);
        this.cursor.y = clamp(this.cursor.y + move.y * s * dt, 0.5, PITCH_H - 0.5);
      }
    }

    /* ---------------- rendering ---------------- */

    render() {
      const ctx = this.ctx, W = this.canvas.width, H = this.canvas.height;
      ctx.clearRect(0, 0, W, H);
      this.drawPitch();
      if (!this.visible) return;

      const S = this.scale;
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 9);

      // target ring (under players)
      if (this.target) {
        const t = this.target;
        const col = this.outcome === 'hit' ? '#3ddc84' : this.outcome === 'miss' ? '#ff4d4d' : '#ffd21f';
        ctx.save();
        ctx.strokeStyle = col;
        ctx.lineWidth = S * 0.35;
        ctx.setLineDash([S * 0.9, S * 0.6]);
        ctx.lineDashOffset = -this.time * S * 4;
        ctx.beginPath();
        ctx.arc(this.sx(t.x), this.sy(t.y), S * (2.3 + pulse * 0.5), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // cursor ring under the controlled player
      if (this.cursor) {
        const c = this.cursor;
        ctx.save();
        ctx.fillStyle = 'rgba(0, 229, 255, 0.22)';
        ctx.strokeStyle = '#00e5ff';
        ctx.lineWidth = S * 0.22;
        ctx.beginPath();
        ctx.ellipse(this.sx(c.x), this.sy(c.y + 0.6), S * 1.8, S * 1.1, 0, 0, Math.PI * 2);
        ctx.fill(); ctx.stroke();
        ctx.restore();
      }

      // flick direction trail
      if (this.flickTrail) {
        const f = this.flickTrail, a = 1 - f.t / 0.35;
        ctx.save();
        ctx.strokeStyle = `rgba(255,255,255,${0.7 * a})`;
        ctx.lineWidth = S * 0.3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(this.sx(f.x), this.sy(f.y));
        ctx.lineTo(this.sx(f.x + Math.cos(f.ang) * 9), this.sy(f.y + Math.sin(f.ang) * 9));
        ctx.stroke();
        ctx.restore();
      }

      for (const a of this.attackers) this.drawPlayer(a, '#e8453c', '#7a1a14');
      for (const d of this.defenders) this.drawPlayer(d, '#2f7bff', '#0d2f73');

      // ball
      const c = this.carrier;
      const bx = c.x - 1.3, by = c.y + 0.7;
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#222';
      ctx.lineWidth = S * 0.08;
      ctx.beginPath(); ctx.arc(this.sx(bx), this.sy(by), S * 0.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      // cursor arrow above controlled player
      if (this.cursor) {
        const p = this.cursor;
        const x = this.sx(p.x), y = this.sy(p.y) - S * (2.2 + pulse * 0.25);
        ctx.fillStyle = '#00e5ff';
        ctx.strokeStyle = '#003640';
        ctx.lineWidth = S * 0.12;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - S * 0.9, y - S * 1.3);
        ctx.lineTo(x + S * 0.9, y - S * 1.3);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }

      // target label
      if (this.target && this.target !== this.cursor) {
        const t = this.target;
        ctx.font = `800 ${Math.round(S * 1.25)}px "Segoe UI", system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffd21f';
        ctx.fillText('SWITCH', this.sx(t.x), this.sy(t.y) - S * 2.9);
      }
    }

    drawPlayer(p, fill, dark) {
      const ctx = this.ctx, S = this.scale;
      const x = this.sx(p.x), y = this.sy(p.y), r = S * 1.15;
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath(); ctx.ellipse(x + S * 0.3, y + S * 0.5, r, r * 0.7, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = fill;
      ctx.strokeStyle = dark;
      ctx.lineWidth = S * 0.18;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${Math.round(S * 1.1)}px "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.num, x, y + S * 0.05);
      ctx.textBaseline = 'alphabetic';
    }

    drawPitch() {
      const ctx = this.ctx, S = this.scale;
      // grass with stripes
      ctx.fillStyle = '#1f7a3a';
      ctx.fillRect(this.sx(VIEW.x0), this.sy(VIEW.y0), (VIEW.x1 - VIEW.x0) * S, (VIEW.y1 - VIEW.y0) * S);
      ctx.fillStyle = '#23853f';
      for (let x = 0; x < VIEW.x1; x += 11) {
        ctx.fillRect(this.sx(x), this.sy(VIEW.y0), 5.5 * S, (VIEW.y1 - VIEW.y0) * S);
      }

      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = Math.max(1.5, S * 0.14);
      const rect = (x, y, w, h) => ctx.strokeRect(this.sx(x), this.sy(y), w * S, h * S);
      // outline (right edge falls off-screen)
      ctx.beginPath();
      ctx.moveTo(this.sx(VIEW.x1 + 1), this.sy(0));
      ctx.lineTo(this.sx(0), this.sy(0));
      ctx.lineTo(this.sx(0), this.sy(PITCH_H));
      ctx.lineTo(this.sx(VIEW.x1 + 1), this.sy(PITCH_H));
      ctx.stroke();
      // halfway line + circle
      ctx.beginPath(); ctx.moveTo(this.sx(52.5), this.sy(0)); ctx.lineTo(this.sx(52.5), this.sy(PITCH_H)); ctx.stroke();
      ctx.beginPath(); ctx.arc(this.sx(52.5), this.sy(GOAL_Y), 9.15 * S, 0, Math.PI * 2); ctx.stroke();
      // boxes
      rect(0, GOAL_Y - 20.16, 16.5, 40.32);
      rect(0, GOAL_Y - 9.16, 5.5, 18.32);
      // penalty arc
      ctx.beginPath();
      ctx.arc(this.sx(11), this.sy(GOAL_Y), 9.15 * S, -0.927, 0.927);
      ctx.stroke();
      // spots
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (const [x, y] of [[11, GOAL_Y], [52.5, GOAL_Y]]) {
        ctx.beginPath(); ctx.arc(this.sx(x), this.sy(y), S * 0.3, 0, Math.PI * 2); ctx.fill();
      }
      // goal
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = Math.max(2, S * 0.25);
      rect(-2, GOAL_Y - 3.66, 2, 7.32);
      ctx.restore();
    }
  }

  window.Game = Game;
  window.DIFFICULTY = DIFFICULTY;
})();
