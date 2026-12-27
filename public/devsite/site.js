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

  // Intro video: start from 0 on every visit WITH sound.
  // Browsers can block sound until a click. If that happens, the video plays muted
  // and sound turns on at the first click or tap anywhere on the page.
  var video = $('#introVideo');
  var replayBtn = $('#replayIntro');
  var soundBtn = $('#toggleSound');

  function paintSoundBtn() {
    if (!soundBtn || !video) return;
    var on = !video.muted && !video.paused;
    soundBtn.textContent = (on ? '\u266B Sound on' : '\u266B Sound off');
    soundBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  function startIntro(withSound) {
    if (!video) return;
    var hint = $('#soundHint');
    if (hint) hint.textContent = '';
    video.muted = !withSound;
    try { video.pause(); } catch (err) { /* ignore */ }
    try { video.currentTime = 0; } catch (err) { /* ignore */ }
    var p = video.play();
    if (p && p.catch) p.catch(function () {
      if (!withSound) { paintSoundBtn(); return; }
      // Sound autoplay blocked by the browser: play muted now, enable sound on the next click.
      video.muted = true;
      var p2 = video.play();
      if (p2 && p2.catch) p2.catch(function () { /* ignore */ });
      if (hint) hint.textContent = ' Sound is off for now. Press Replay intro or the Sound button to hear it.';
      paintSoundBtn();
    });
  }

  function enableSound() {
    if (!video) return;
    video.muted = false;
    video.volume = 1;
    var hint = $('#soundHint');
    if (hint) hint.textContent = '';
    if (video.paused) {
      try { video.currentTime = 0; } catch (err) { /* ignore */ }
      var p = video.play();
      if (p && p.catch) p.catch(function () { /* ignore */ });
    }
    paintSoundBtn();
  }

  if (video) {
    video.addEventListener('volumechange', paintSoundBtn);
    video.addEventListener('play', paintSoundBtn);
    video.addEventListener('pause', paintSoundBtn);
    startIntro(true);
    // A click or tap anywhere (other than the sound controls) turns sound on.
    document.addEventListener('pointerdown', function (ev) {
      if (ev.target && ev.target.closest && ev.target.closest('#toggleSound, #replayIntro, [data-try="replay"]')) return;
      if (video.muted) enableSound();
    }, { capture: true, passive: true });
  }
  if (replayBtn) replayBtn.addEventListener('click', function () {
    startIntro(true);
    toast('Intro replayed with sound');
  });
  if (soundBtn) soundBtn.addEventListener('click', function () {
    if (!video) return;
    if (video.muted) enableSound();
    else { video.muted = true; paintSoundBtn(); }
  });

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

  function setMode(mode) {
    state.mode = mode;
    if (mode === 'online_multiplayer' && state.lanHostIp === '127.0.0.1') state.lanHostIp = '192.168.1.50';
    if (mode === 'offline_single_player') state.lanHostIp = '127.0.0.1';
    save(true);
  }

  // Hamburger menu drawer
  var menuBtn = $('#menuBtn');
  var menuDrawer = $('#siteMenu');
  var menuBackdrop = $('#menuBackdrop');
  var menuClose = $('#menuClose');

  function openMenu() {
    if (!menuDrawer || !menuBtn) return;
    menuDrawer.classList.add('open');
    menuDrawer.setAttribute('aria-hidden', 'false');
    menuBtn.setAttribute('aria-expanded', 'true');
    menuBtn.setAttribute('aria-label', 'Close menu');
    document.body.classList.add('menu-open');
    if (menuBackdrop) menuBackdrop.hidden = false;
    if (menuClose) menuClose.focus();
  }
  function closeMenu() {
    if (!menuDrawer || !menuBtn) return;
    menuDrawer.classList.remove('open');
    menuDrawer.setAttribute('aria-hidden', 'true');
    menuBtn.setAttribute('aria-expanded', 'false');
    menuBtn.setAttribute('aria-label', 'Open menu');
    document.body.classList.remove('menu-open');
    if (menuBackdrop) menuBackdrop.hidden = true;
  }
  if (menuBtn) menuBtn.addEventListener('click', function () {
    if (menuDrawer && menuDrawer.classList.contains('open')) closeMenu(); else openMenu();
  });
  if (menuClose) menuClose.addEventListener('click', closeMenu);
  if (menuBackdrop) menuBackdrop.addEventListener('click', closeMenu);
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && menuDrawer && menuDrawer.classList.contains('open')) {
      closeMenu();
      if (menuBtn) menuBtn.focus();
    }
  });
  $all('[data-menu-link]').forEach(function (link) {
    link.addEventListener('click', function () { closeMenu(); });
  });
  $all('[data-try]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var action = btn.getAttribute('data-try');
      if (action === 'replay') {
        closeMenu();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        startIntro(true);
        toast('Intro replayed with sound');
      } else if (action === 'offline') {
        setMode('offline_single_player');
        paint();
        closeMenu();
        toast('Offline Single Player selected');
      } else if (action === 'online') {
        setMode('online_multiplayer');
        paint();
        closeMenu();
        toast('Online Multiplayer (Private LAN) selected');
      } else if (action === 'sync') {
        closeMenu();
        var syncEl = $('#sync');
        if (syncEl) syncEl.scrollIntoView({ behavior: 'smooth' });
      } else if (action === 'copy') {
        closeMenu();
        var copyEl = $('#copySync');
        if (copyEl) copyEl.click();
      }
    });
  });

  // Portal tool links: when this page is served by the portal (local suite or
  // preview), keep the links on the same origin so the tools open directly.
  // On a public static host (GitHub Pages) hide the local-only tools and use
  // the prebuilt Fortnite.gg export link so nothing needs the local portal.
  (function () {
    function applyStaticSiteLinks() {
      $all('[data-portal-only]').forEach(function (el) {
        el.hidden = true;
        el.style.display = 'none';
      });
      fetch('./fngg-locker.json', { cache: 'no-store' })
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(function (data) {
          if (!data || !data.url) return;
          $all('[data-fngg-export]').forEach(function (a) {
            a.setAttribute('href', data.url);
            a.setAttribute('target', '_blank');
            a.setAttribute('rel', 'noopener noreferrer');
            a.setAttribute('title', 'Opens your full Project R locker on Fortnite.gg with Founder stats');
          });
        })
        .catch(function () { /* keep the default links */ });
    }

    var portalLinks = $all('a[href^="http://127.0.0.1:3000/"]');
    if (window.location.protocol === 'file:' || /(^|\.)github\.io$/.test(window.location.hostname)) {
      applyStaticSiteLinks();
      return;
    }
    if (!portalLinks.length) {
      applyStaticSiteLinks();
      return;
    }
    var origin = window.location.origin;
    fetch(origin + '/api/bot/commands', { cache: 'no-store' })
      .then(function (res) {
        return res.ok && (res.headers.get('content-type') || '').indexOf('json') !== -1;
      })
      .catch(function () { return false; })
      .then(function (isPortal) {
        if (!isPortal) {
          applyStaticSiteLinks();
          return;
        }
        portalLinks.forEach(function (a) {
          try {
            var u = new URL(a.getAttribute('href'));
            a.setAttribute('href', origin + u.pathname + u.search + u.hash);
            var sub = a.querySelector('.mi-sub');
            if (sub) sub.textContent = sub.textContent.replace(/127\.0\.0\.1:3000/g, window.location.host);
          } catch (err) { /* keep the local portal link */ }
        });
      });
  })();

  paint();
})();
