// Project R shared site helpers: intro video, menu drawer, reveal, copy, toast.
(function () {
  'use strict';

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

  function copyText(text, okMsg) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (err) { /* ignore */ }
      document.body.removeChild(ta);
      toast(okMsg || 'Copied');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg || 'Copied'); }, fallback);
    } else {
      fallback();
    }
  }

  // Copy buttons: data-copy="text" or data-copy-target="#selector"
  document.addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-copy], [data-copy-target]') : null;
    if (!btn) return;
    var text = btn.getAttribute('data-copy');
    if (text === null) {
      var target = btn.getAttribute('data-copy-target');
      var node = target ? $(target) : null;
      if (!node) return;
      text = node.textContent || '';
    }
    if (btn.hasAttribute('data-copy-value') && text === 'value') {
      var input = btn.getAttribute('data-copy-target') ? $(btn.getAttribute('data-copy-target')) : btn.closest('.copy-row').querySelector('input, textarea, code');
      if (input) text = input.value !== undefined ? input.value : input.textContent;
    }
    copyText(text, btn.getAttribute('data-copy-msg') || 'Copied');
  });

  // Intro video: start from 0 with sound; if the browser blocks sound, play muted
  // and turn sound on at the first click or tap.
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
    video.muted = false;
    video.addEventListener('volumechange', paintSoundBtn);
    video.addEventListener('play', paintSoundBtn);
    video.addEventListener('pause', paintSoundBtn);
    startIntro(true);
    document.addEventListener('pointerdown', function (ev) {
      if (ev.target && ev.target.closest && ev.target.closest('#toggleSound, #replayIntro')) return;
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

  // Three-dot menu drawer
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

  window.ProjectRSite = { toast: toast, copyText: copyText, startIntro: startIntro };
})();
