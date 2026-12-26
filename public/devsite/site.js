// Project R dev site — local sync + intro replay.
(function () {
  'use strict';

  var STORE_KEY = 'projectr.devsite.v1';
  var DEFAULTS = {
    mode: 'offline_single_player',
    lanHostIp: '127.0.0.1',
    disableMarks: false,
    classicEmoteWheel: false,
    victoryCrowns: 0,
    rankedRank: '',
    progressionMode: 'unlock_all',
    vbucks: 1000000,
    buildVersion: '44.10',
    creatorCode: ''
  };

  var state = Object.assign({}, DEFAULTS);
  try {
    var raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') state = Object.assign({}, DEFAULTS, parsed);
    }
  } catch (err) {
    state = Object.assign({}, DEFAULTS);
  }

  document.documentElement.classList.add('js');

  function $(sel) { return document.querySelector(sel); }
  function $all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }

  var toastTimer = null;
  function toast(msg) {
    var el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1900);
  }

  function save(silent) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (err) { /* private mode: keep in memory */ }
    paint();
    if (!silent) toast('Saved in this browser');
  }

  function lanIsValid(ip) {
    return /^(127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/.test(ip.trim());
  }

  function paint() {
    // Mode cards
    $all('.mode-opt').forEach(function (card) {
      var input = card.querySelector('input');
      var on = input && input.value === state.mode;
      card.classList.toggle('active', !!on);
      if (input) input.checked = !!on;
    });
    var s = $('#syncMode');
    if (s) s.value = state.mode;
    var lan = $('#lanHost');
    if (lan && document.activeElement !== lan) lan.value = state.lanHostIp;
    var summary = $('#modeSummary');
    if (summary) {
      var online = state.mode === 'online_multiplayer';
      summary.innerHTML = 'Active mode: <b>' + (online ? 'Online Multiplayer (Private LAN)' : 'Offline Single Player') + '</b>' +
        ' · Vault: <b>' + (online ? 'online_vault.redb' : 'offline_vault.redb') + '</b>' +
        ' · Host: <b>' + (online ? state.lanHostIp : '127.0.0.1') + '</b>' +
        ' · Build: <b>v' + state.buildVersion + '</b>';
    }
    // Toggles
    $all('[data-toggle]').forEach(function (el) {
      el.checked = !!state[el.getAttribute('data-toggle')];
    });
    // Inputs
    $all('[data-field]').forEach(function (el) {
      if (document.activeElement === el) return;
      var key = el.getAttribute('data-field');
      el.value = state[key];
    });
    var lipsum = $('#syncPreview');
    if (lipsum) lipsum.textContent = JSON.stringify(publicPayload(), null, 2);
  }

  function publicPayload() {
    return {
      mode: state.mode,
      lanHostIp: state.mode === 'online_multiplayer' ? state.lanHostIp : '127.0.0.1',
      portalSync: {
        disableMarks: !!state.disableMarks,
        classicEmoteWheel: !!state.classicEmoteWheel,
        victoryCrowns: Number(state.victoryCrowns) || 0,
        rankedRank: String(state.rankedRank || '').slice(0, 32)
      },
      progressionMode: state.progressionMode,
      vbucks: Number(state.vbucks) || 0,
      buildVersion: state.buildVersion,
      creatorCode: String(state.creatorCode || '').trim()
    };
  }

  // Mode cards
  $all('.mode-opt').forEach(function (card) {
    card.addEventListener('click', function () {
      var input = card.querySelector('input');
      if (!input) return;
      state.mode = input.value;
      if (state.mode === 'online_multiplayer' && state.lanHostIp === '127.0.0.1') state.lanHostIp = '192.168.1.50';
      if (state.mode === 'offline_single_player') state.lanHostIp = '127.0.0.1';
      save(true);
      toast(state.mode === 'online_multiplayer' ? 'Online multiplayer (private LAN) selected' : 'Offline single player selected');
    });
  });

  var syncMode = $('#syncMode');
  if (syncMode) syncMode.addEventListener('change', function () {
    state.mode = syncMode.value;
    if (state.mode === 'online_multiplayer' && state.lanHostIp === '127.0.0.1') state.lanHostIp = '192.168.1.50';
    if (state.mode === 'offline_single_player') state.lanHostIp = '127.0.0.1';
    save(true);
    toast('Mode saved');
  });

  var lanHost = $('#lanHost');
  if (lanHost) lanHost.addEventListener('input', function () {
    var v = lanHost.value.trim();
    lanHost.style.borderColor = lanIsValid(v) ? '' : '#ff453a';
    if (lanIsValid(v)) { state.lanHostIp = v; save(true); }
  });

  // Toggles + fields
  $all('[data-toggle]').forEach(function (el) {
    el.addEventListener('change', function () {
      state[el.getAttribute('data-toggle')] = el.checked;
      save(true);
      toast('Settings saved');
    });
  });
  $all('[data-field]').forEach(function (el) {
    el.addEventListener('change', function () {
      var key = el.getAttribute('data-field');
      var val = el.value;
      if (key === 'victoryCrowns') val = Math.max(0, Math.min(99999, parseInt(val, 10) || 0));
      if (key === 'vbucks') val = Math.max(0, Math.min(99999999, parseInt(val, 10) || 0));
      if (key === 'rankedRank') val = String(val).slice(0, 32);
      state[key] = val;
      save(true);
      toast('Settings saved');
    });
  });

  var copyBtn = $('#copySync');
  if (copyBtn) copyBtn.addEventListener('click', function () {
    var text = JSON.stringify(publicPayload(), null, 2);
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (err) { /* ignore */ }
      document.body.removeChild(ta);
      toast('Copied sync JSON');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('Copied sync JSON'); }, fallback);
    } else fallback();
  });

  var resetBtn = $('#resetSite');
  if (resetBtn) resetBtn.addEventListener('click', function () {
    state = Object.assign({}, DEFAULTS);
    save(true);
    toast('Reset to defaults');
  });

  // Intro video: start from 0 on every visit + Replay button.
  var video = $('#introVideo');
  var replayBtn = $('#replayIntro');
  function replayIntro() {
    if (!video) return;
    try { video.pause(); } catch (err) { /* ignore */ }
    try { video.currentTime = 0; } catch (err) { /* ignore */ }
    var p = video.play();
    if (p && p.catch) p.catch(function () { /* autoplay blocked */ });
  }
  if (video) {
    video.addEventListener('canplay', function () {
      try { video.currentTime = 0; } catch (err) { /* ignore */ }
    }, { once: true });
    replayIntro();
  }
  if (replayBtn) replayBtn.addEventListener('click', replayIntro);

  // Reveal on scroll
  var revealEls = $all('.reveal');
  if ('IntersectionObserver' in window && revealEls.length) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) { entry.target.classList.add('in'); io.unobserve(entry.target); }
      });
    }, { threshold: 0.12 });
    revealEls.forEach(function (el) { io.observe(el); });
  } else {
    revealEls.forEach(function (el) { el.classList.add('in'); });
  }

  // Prefill Discord invite copy button
  var discordBtn = $('#copyDiscord');
  if (discordBtn) discordBtn.addEventListener('click', function () {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText('https://discord.gg/EU5dTS8aTf').then(function () { toast('Discord invite copied'); }, function () {});
    }
  });

  paint();
})();
