/* Controller layer: detects PS4 / PS5 / Xbox / generic PC pads via the
   Gamepad API, merges keyboard input, and turns raw state into per-frame
   actions (switch press, right-stick flick, movement, menu buttons). */
(function () {
  const PROFILES = {
    ps5: {
      label: 'PS5 DualSense', family: 'ps',
      switchBtn: 'L1', flick: 'Right stick flick', move: 'Left stick',
      confirm: '✕', back: '○', pause: 'OPTIONS'
    },
    ps4: {
      label: 'PS4 DualShock 4', family: 'ps',
      switchBtn: 'L1', flick: 'Right stick flick', move: 'Left stick',
      confirm: '✕', back: '○', pause: 'OPTIONS'
    },
    xbox: {
      label: 'Xbox Controller', family: 'xbox',
      switchBtn: 'LB', flick: 'Right stick flick', move: 'Left stick',
      confirm: 'A', back: 'B', pause: 'MENU'
    },
    generic: {
      label: 'PC Gamepad', family: 'generic',
      switchBtn: 'LB / L1', flick: 'Right stick flick', move: 'Left stick',
      confirm: 'A / ✕', back: 'B / ○', pause: 'START'
    },
    keyboard: {
      label: 'Keyboard', family: 'kb',
      switchBtn: 'Q', flick: 'Arrow keys', move: 'W A S D',
      confirm: 'Space', back: 'Backspace', pause: 'Esc'
    }
  };

  // Standard Gamepad mapping indices
  const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, SELECT: 8, START: 9 };

  const FLICK_ON = 0.65;   // stick magnitude that counts as a flick
  const FLICK_RESET = 0.35; // stick must come back under this to flick again
  const MOVE_DEADZONE = 0.18;

  function detectType(id) {
    const s = (id || '').toLowerCase();
    if (/dualsense|0ce6|0df2/.test(s)) return 'ps5';
    if (/054c|dualshock|playstation|wireless controller/.test(s)) return 'ps4';
    if (/045e|xbox|xinput|x-box/.test(s)) return 'xbox';
    return 'generic';
  }

  const padMem = {};   // per-pad-index: previous buttons + flick arming
  let active = null;   // { index, id, type, mapping }
  const listeners = [];

  function emitChange() { listeners.forEach(fn => fn(getInfo())); }

  function setActive(gp) {
    if (active && active.index === gp.index && active.id === gp.id) return;
    active = { index: gp.index, id: gp.id, type: detectType(gp.id), mapping: gp.mapping };
    emitChange();
  }

  window.addEventListener('gamepadconnected', e => setActive(e.gamepad));
  window.addEventListener('gamepaddisconnected', e => {
    delete padMem[e.gamepad.index];
    if (active && active.index === e.gamepad.index) {
      active = null;
      // fall back to another connected pad if any
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      for (const p of pads) if (p && p.connected) { setActive(p); return; }
      emitChange();
    }
  });

  /* ---------- keyboard ---------- */
  const kbHeld = new Set();
  const kbQueue = [];
  const ARROWS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

  window.addEventListener('keydown', e => {
    const tag = (e.target && e.target.tagName) || '';
    const inForm = tag === 'SELECT' || tag === 'INPUT';
    if (inForm) return;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    kbHeld.add(e.code);
    if (ARROWS[e.code]) {
      // combine with other held arrows so diagonals work
      let x = 0, y = 0;
      for (const k of Object.keys(ARROWS)) if (kbHeld.has(k)) { x += ARROWS[k][0]; y += ARROWS[k][1]; }
      const m = Math.hypot(x, y) || 1;
      kbQueue.push({ flick: { x: x / m, y: y / m } });
    }
    if (e.code === 'KeyQ') kbQueue.push({ switchBtn: true });
    if (e.code === 'Space' || e.code === 'Enter') kbQueue.push({ confirm: true });
    if (e.code === 'Backspace') kbQueue.push({ back: true });
    if (e.code === 'Escape') kbQueue.push({ pause: true });
    lastSource = 'keyboard';
  });
  window.addEventListener('keyup', e => kbHeld.delete(e.code));
  window.addEventListener('blur', () => kbHeld.clear());

  let lastSource = 'keyboard';

  /* ---------- per-frame poll ---------- */
  function poll() {
    const out = {
      switchBtn: false, flick: null, move: { x: 0, y: 0 },
      confirm: false, back: false, pause: false, any: false
    };

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      const mem = padMem[gp.index] || (padMem[gp.index] = { prev: [], armed: true });
      const down = i => !!gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.5);
      const edge = i => down(i) && !mem.prev[i];

      let anyEdge = false;
      for (let i = 0; i < gp.buttons.length; i++) if (edge(i)) anyEdge = true;

      const lx = gp.axes[0] || 0, ly = gp.axes[1] || 0;
      const rx = gp.axes[2] || 0, ry = gp.axes[3] || 0;
      const lm = Math.hypot(lx, ly), rm = Math.hypot(rx, ry);

      if (anyEdge || lm > 0.5 || rm > 0.5) { setActive(gp); lastSource = 'pad'; }

      if (edge(BTN.LB)) out.switchBtn = true;
      if (edge(BTN.A)) out.confirm = true;
      if (edge(BTN.B)) out.back = true;
      if (edge(BTN.START)) out.pause = true;
      if (anyEdge) out.any = true;

      // right-stick flick (edge-triggered, re-armed when stick recentres)
      if (mem.armed && rm > FLICK_ON) {
        out.flick = { x: rx / rm, y: ry / rm };
        mem.armed = false;
      } else if (!mem.armed && rm < FLICK_RESET) {
        mem.armed = true;
      }

      if (lm > MOVE_DEADZONE) {
        const k = Math.min(1, (lm - MOVE_DEADZONE) / (1 - MOVE_DEADZONE)) / lm;
        out.move.x += lx * k; out.move.y += ly * k;
      }

      for (let i = 0; i < gp.buttons.length; i++) mem.prev[i] = down(i);
    }

    // keyboard
    while (kbQueue.length) {
      const ev = kbQueue.shift();
      if (ev.flick) out.flick = ev.flick;
      if (ev.switchBtn) out.switchBtn = true;
      if (ev.confirm) out.confirm = true;
      if (ev.back) out.back = true;
      if (ev.pause) out.pause = true;
      out.any = true;
    }
    let kx = 0, ky = 0;
    if (kbHeld.has('KeyA')) kx -= 1;
    if (kbHeld.has('KeyD')) kx += 1;
    if (kbHeld.has('KeyW')) ky -= 1;
    if (kbHeld.has('KeyS')) ky += 1;
    if (kx || ky) { const m = Math.hypot(kx, ky); out.move.x += kx / m; out.move.y += ky / m; }

    const mm = Math.hypot(out.move.x, out.move.y);
    if (mm > 1) { out.move.x /= mm; out.move.y /= mm; }
    return out;
  }

  function getInfo() {
    if (active) {
      return {
        connected: true, type: active.type, id: active.id,
        standard: active.mapping === 'standard',
        profile: PROFILES[active.type]
      };
    }
    return { connected: false, type: 'keyboard', id: '', standard: true, profile: PROFILES.keyboard };
  }

  /* Labels follow whatever was used last, so keyboard users see key names. */
  function labels() {
    return (lastSource === 'pad' && active) ? PROFILES[active.type] : PROFILES.keyboard;
  }

  function rumble(duration = 120, weak = 0.6, strong = 0.3) {
    if (!active) return;
    const gp = (navigator.getGamepads() || [])[active.index];
    const act = gp && gp.vibrationActuator;
    if (act && act.playEffect) {
      act.playEffect('dual-rumble', { duration, weakMagnitude: weak, strongMagnitude: strong }).catch(() => {});
    }
  }

  window.Pad = {
    poll, getInfo, labels, rumble, PROFILES,
    onChange(fn) { listeners.push(fn); }
  };
})();
