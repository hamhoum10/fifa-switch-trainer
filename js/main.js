/* Session flow: menu -> (blank -> live -> feedback) x N -> results */
(function () {
  const $ = id => document.getElementById(id);
  const canvas = $('pitch');
  const game = new Game(canvas);

  const SETTINGS_KEY = 'switchTrainer.settings';
  const BEST_KEY = 'switchTrainer.best';

  const ui = {
    menu: $('menu'), pause: $('pause'), results: $('results'), hud: $('hud'),
    method: $('setMethod'), target: $('setTarget'), difficulty: $('setDifficulty'),
    time: $('setTime'), rounds: $('setRounds')
  };

  /* ---------- settings ---------- */
  function readSettings() {
    return {
      method: ui.method.value, targetRule: ui.target.value, difficulty: ui.difficulty.value,
      timeLimit: +ui.time.value, rounds: +ui.rounds.value
    };
  }
  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      if (s.method) ui.method.value = s.method;
      if (s.targetRule) ui.target.value = s.targetRule;
      if (s.difficulty) ui.difficulty.value = s.difficulty;
      if (s.timeLimit) ui.time.value = String(s.timeLimit);
      if (s.rounds) ui.rounds.value = String(s.rounds);
    } catch (e) { /* ignore */ }
  }
  function saveSettings() { localStorage.setItem(SETTINGS_KEY, JSON.stringify(readSettings())); showBest(); }
  [ui.method, ui.target, ui.difficulty, ui.time, ui.rounds].forEach(el => el.addEventListener('change', () => { saveSettings(); el.blur(); }));

  const configKey = s => `${s.method}|${s.targetRule}|${s.difficulty}|${s.timeLimit}`;
  function getBest() { try { return JSON.parse(localStorage.getItem(BEST_KEY) || '{}'); } catch (e) { return {}; } }
  function showBest() {
    const b = getBest()[configKey(readSettings())];
    $('bestLine').innerHTML = b
      ? `Best on these settings: <b>${b.avg} ms</b> avg · <b>${b.score}</b> pts · <b>${b.acc}%</b> hit`
      : 'No record yet on these settings.';
  }

  /* ---------- controller UI ---------- */
  let shownProfile = null;
  function renderPadInfo() {
    const info = Pad.getInfo();
    const st = $('padStatus');
    st.classList.toggle('on', info.connected);
    $('padLabel').textContent = info.connected
      ? `${info.profile.label} connected`
      : 'No controller detected — press any button on it';

    const fam = info.connected ? info.profile.family : 'kb';
    const icon = { ps: 'PS', xbox: 'XB', generic: 'PAD', kb: 'KEY' }[fam];
    $('padCard').className = 'pad-card ' + fam;
    $('padCard').innerHTML = `
      <div class="icon">${icon}</div>
      <div>
        <div class="name">${info.connected ? info.profile.label : 'Keyboard (no controller yet)'}</div>
        <div class="sub">${info.connected ? escapeHtml(info.id) : 'Plug in a PS4 / PS5 / Xbox / PC pad and press a button'}</div>
        ${info.connected && !info.standard ? '<div class="warn">Non-standard mapping — buttons may differ. Chrome or Edge recommended.</div>' : ''}
      </div>`;
    renderLegend();
  }

  function renderLegend() {
    const p = Pad.labels();
    shownProfile = p;
    $('legend').innerHTML = `
      <li><span>Switch to closest player</span><b>${p.switchBtn}</b></li>
      <li><span>Switch by direction</span><b>${p.flick}</b></li>
      <li><span>Move controlled player</span><b>${p.move}</b></li>
      <li><span>Start / confirm</span><b>${p.confirm}</b></li>
      <li><span>Pause</span><b>${p.pause}</b></li>`;
    $('startKey').textContent = p.confirm;
    document.querySelectorAll('.k-confirm').forEach(e => e.textContent = p.confirm);
    document.querySelectorAll('.k-back').forEach(e => e.textContent = p.back);
    document.querySelectorAll('.k-pause').forEach(e => e.textContent = p.pause);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  Pad.onChange(renderPadInfo);

  /* ---------- session state ---------- */
  let state = 'menu';
  let settings = readSettings();
  let session = null;
  let phaseEnd = 0;
  let round = null;

  function show(el, on) { el.classList.toggle('hidden', !on); }

  function startSession() {
    settings = readSettings();
    saveSettings();
    session = { n: 0, results: [], score: 0 };
    show(ui.menu, false); show(ui.results, false); show(ui.pause, false); show(ui.hud, true);
    updateHud();
    nextRound(performance.now());
  }

  function nextRound(now) {
    if (session.n >= settings.rounds) return finishSession();
    session.n++;
    game.hide();
    state = 'blank';
    phaseEnd = now + 500 + Math.random() * 800;  // random gap so you can't anticipate
    updateHud();
  }

  function beginLive(now) {
    game.newScene(settings);
    round = { start: now, switches: 0, firstInput: null, lastMethod: null };
    state = 'live';
  }

  function endRound(now, hit) {
    const t = Math.round(now - round.start);
    let pts = 0;
    if (hit) {
      pts = Math.max(50, Math.round(1000 * (1 - t / settings.timeLimit)) - 100 * (round.switches - 1));
      session.score += pts;
      Pad.rumble(110, 0.8, 0.4);
    }
    session.results.push({
      hit, time: hit ? t : null, switches: round.switches,
      reaction: round.firstInput, method: round.lastMethod, rule: game.rule, pts
    });
    game.outcome = hit ? 'hit' : 'miss';
    flash(hit ? 'good' : 'bad');
    toast(hit ? `${t} ms  +${pts}` : 'Too slow', hit ? 'good' : 'bad');
    state = 'feedback';
    phaseEnd = now + (hit ? 650 : 1000);
    updateHud();
  }

  function handleSwitchInput(input, now) {
    let moved = false;
    if (input.switchBtn && settings.method !== 'rs') {
      moved = game.switchNearest(now) || moved;
      registerInput(now, 'L1');
    }
    if (input.flick && settings.method !== 'l1') {
      moved = game.switchDirectional(input.flick) || moved;
      registerInput(now, 'RS');
    }
    if (moved && game.onTarget) endRound(now, true);
  }

  function registerInput(now, method) {
    round.switches++;
    round.lastMethod = method;
    if (round.firstInput === null) round.firstInput = Math.round(now - round.start);
  }

  function finishSession() {
    state = 'results';
    game.hide();
    show(ui.hud, false);
    const r = session.results;
    const hits = r.filter(x => x.hit);
    const avg = hits.length ? Math.round(hits.reduce((a, b) => a + b.time, 0) / hits.length) : null;
    const best = hits.length ? Math.min(...hits.map(x => x.time)) : null;
    const acc = Math.round((hits.length / r.length) * 100);
    const reacts = r.filter(x => x.reaction !== null).map(x => x.reaction);
    const react = reacts.length ? Math.round(reacts.reduce((a, b) => a + b, 0) / reacts.length) : null;
    const sw = hits.length ? (hits.reduce((a, b) => a + b.switches, 0) / hits.length).toFixed(1) : '—';
    const oneTouch = hits.filter(x => x.switches === 1).length;

    $('stats').innerHTML = [
      stat('Score', session.score, `${settings.rounds} rounds`),
      stat('Avg switch time', avg !== null ? avg + ' ms' : '—', best !== null ? `best ${best} ms` : ''),
      stat('Hit rate', acc + '%', `${hits.length} / ${r.length}`),
      stat('First reaction', react !== null ? react + ' ms' : '—', 'time to first input'),
      stat('Switches per hit', sw, `${oneTouch} one-touch switches`),
      stat('Right-stick finishes', hits.filter(x => x.method === 'RS').length, 'hits completed with a flick'),
      stat('L1 / LB finishes', hits.filter(x => x.method === 'L1').length, 'hits completed with the button'),
      stat('Misses', r.length - hits.length, 'time ran out')
    ].join('');

    const max = settings.timeLimit;
    $('chart').innerHTML = r.map((x, i) => {
      const h = x.hit ? Math.max(4, (x.time / max) * 100) : 100;
      const tip = x.hit ? `#${i + 1}: ${x.time} ms, ${x.switches} switch${x.switches > 1 ? 'es' : ''}` : `#${i + 1}: missed`;
      return `<div class="bar ${x.hit ? '' : 'miss'}" style="height:${h}%" data-tip="${tip}"></div>`;
    }).join('');

    // record
    const key = configKey(settings);
    const all = getBest();
    const prev = all[key];
    const isBest = avg !== null && (!prev || session.score > prev.score);
    if (isBest) { all[key] = { avg, score: session.score, acc }; localStorage.setItem(BEST_KEY, JSON.stringify(all)); }
    show($('newBest'), isBest && !!prev);
    showBest();
    show(ui.results, true);
  }

  function stat(label, value, sub) {
    return `<div class="stat"><label>${label}</label><span>${value}</span><small>${sub || '&nbsp;'}</small></div>`;
  }

  function pauseGame() {
    if (state !== 'blank' && state !== 'live' && state !== 'feedback') return;
    session.pausedState = state;
    session.pausedAt = performance.now();
    state = 'paused';
    show(ui.pause, true);
  }
  function resumeGame() {
    if (state !== 'paused') return;
    const dt = performance.now() - session.pausedAt;
    phaseEnd += dt;
    if (round) round.start += dt;
    state = session.pausedState;
    show(ui.pause, false);
  }
  function toMenu() {
    state = 'menu';
    game.hide();
    show(ui.pause, false); show(ui.results, false); show(ui.hud, false); show(ui.menu, true);
    showBest();
  }

  /* ---------- HUD / feedback ---------- */
  function updateHud() {
    if (!session) return;
    const hits = session.results.filter(x => x.hit);
    const last = session.results[session.results.length - 1];
    $('hudRound').textContent = `${session.n} / ${settings.rounds}`;
    $('hudLast').textContent = last ? (last.hit ? last.time + ' ms' : 'miss') : '—';
    $('hudAvg').textContent = hits.length ? Math.round(hits.reduce((a, b) => a + b.time, 0) / hits.length) + ' ms' : '—';
    $('hudScore').textContent = session.score;
  }

  let toastTimer = 0;
  function toast(text, kind) {
    const t = $('toast');
    t.textContent = text;
    t.className = `toast show ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 700);
  }
  function flash(kind) {
    const f = $('flash');
    f.className = 'flash ' + kind;
    requestAnimationFrame(() => requestAnimationFrame(() => (f.className = 'flash')));
  }

  /* ---------- buttons ---------- */
  $('btnStart').addEventListener('click', e => { e.currentTarget.blur(); startSession(); });
  $('btnAgain').addEventListener('click', e => { e.currentTarget.blur(); startSession(); });
  $('btnMenu').addEventListener('click', toMenu);
  $('btnResume').addEventListener('click', resumeGame);
  $('btnQuit').addEventListener('click', toMenu);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });

  /* ---------- main loop ---------- */
  let lastT = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    const input = Pad.poll();

    if (Pad.labels() !== shownProfile) renderLegend();

    switch (state) {
      case 'menu':
        if (input.confirm) startSession();
        break;
      case 'results':
        if (input.confirm) startSession();
        else if (input.back) toMenu();
        break;
      case 'paused':
        if (input.pause || input.confirm) resumeGame();
        else if (input.back) toMenu();
        break;
      case 'blank':
        if (input.pause) { pauseGame(); break; }
        if (now >= phaseEnd) beginLive(now);
        break;
      case 'live': {
        if (input.pause) { pauseGame(); break; }
        handleSwitchInput(input, now);
        if (state === 'live') {
          const left = 1 - (now - round.start) / settings.timeLimit;
          $('timeFill').style.width = Math.max(0, left * 100) + '%';
          if (left <= 0) endRound(now, false);
        }
        break;
      }
      case 'feedback':
        if (input.pause) { pauseGame(); break; }
        if (now >= phaseEnd) nextRound(now);
        break;
    }

    if (state === 'live' || state === 'feedback') {
      game.update(dt, input.move, state === 'feedback');
    }
    if (state === 'blank') $('timeFill').style.width = '100%';
    game.render();
    requestAnimationFrame(frame);
  }

  loadSettings();
  renderPadInfo();
  showBest();
  requestAnimationFrame(frame);
})();
