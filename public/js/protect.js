// Контентті қорғау: су белгісі, көшіруге/жүктеуге тосқауыл, терезеден шыққанда кідірту.
// Ескерту: браузерде экран жазуды 100% тоқтату мүмкін емес. Ең мықты қорғаныс —
// DRM-мен (Kinescope т.б.) берілетін бейне + әр студенттің логині жазылған су белгісі.
(function () {
  const P = (window.Protect = {});
  let user = null;
  let onPause = () => {};

  function report(kind, detail) {
    fetch('/api/event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, detail }) }).catch(() => {});
  }

  P.init = function (u, pauseCb) {
    user = u;
    onPause = pauseCb || onPause;
  };

  P.label = function () {
    if (!user) return '';
    return [user.name, user.login, user.phone].filter(Boolean).join(' · ');
  };

  // Су белгісі: жылжымалы + фондағы әлсіз тор. Өшірілсе, қайта қойылады.
  P.watermark = function (layer) {
    if (P._obs) P._obs.disconnect();
    layer.innerHTML = '';
    const tile = document.createElement('div');
    tile.className = 'wm-tile';
    const text = P.label();
    tile.innerHTML = Array.from({ length: 80 }, () => `<span>${text.replace(/</g, '&lt;')}</span>`).join('');
    const mv = document.createElement('div');
    mv.className = 'wm-moving';
    layer.append(tile, mv);
    const move = () => {
      const now = new Date();
      mv.textContent = `${text} · ${now.toLocaleDateString('kk-KZ')} ${now.toLocaleTimeString('kk-KZ', { hour: '2-digit', minute: '2-digit' })}`;
      mv.style.left = 4 + Math.random() * 62 + '%';
      mv.style.top = 6 + Math.random() * 82 + '%';
    };
    move();
    clearInterval(P._wmTimer);
    P._wmTimer = setInterval(move, 6000);

    if (P._obs) P._obs.disconnect();
    P._obs = new MutationObserver(() => {
      const gone = !layer.isConnected || !layer.contains(mv) || !layer.contains(tile) ||
        getComputedStyle(layer).display === 'none' || getComputedStyle(layer).visibility === 'hidden' ||
        getComputedStyle(mv).opacity === '0';
      if (gone) {
        onPause('wm');
        const player = document.getElementById('playerInner');
        if (player) player.innerHTML = '';
        report('capture_attempt', 'watermark removed');
        location.reload();
      }
    });
    P._obs.observe(layer.parentNode, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
  };

  // Тінтуірдің оң жақ батырмасы, сүйреу, көшіру
  ['contextmenu', 'dragstart', 'copy', 'cut'].forEach((ev) =>
    document.addEventListener(ev, (e) => { if (!/INPUT|TEXTAREA/.test(e.target.tagName)) e.preventDefault(); }, true));

  // Пернелер: сақтау, басып шығару, бастапқы код, әзірлеуші құралдары
  document.addEventListener('keydown', (e) => {
    const k = (e.key || '').toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (
      k === 'f12' ||
      (mod && ['s', 'p', 'u'].includes(k)) ||
      (mod && e.shiftKey && ['i', 'j', 'c', 's'].includes(k)) ||
      (e.metaKey && e.altKey && ['i', 'j', 'c', 'u'].includes(k))
    ) {
      e.preventDefault(); e.stopPropagation();
      if (k === 'f12' || k === 'i' || k === 'j') report('devtools', k);
    }
    // macOS скриншот комбинациялары (Cmd+Shift+3/4/5)
    if (e.metaKey && e.shiftKey && ['3', '4', '5'].includes(k)) { guardFlash(); report('printscreen', 'cmd+shift+' + k); }
  }, true);

  function guardFlash() {
    document.body.classList.add('capture-guard');
    onPause('capture');
    setTimeout(() => document.body.classList.remove('capture-guard'), 1500);
  }
  document.addEventListener('keyup', (e) => {
    if (e.key === 'PrintScreen' || e.keyCode === 44) {
      guardFlash();
      try { navigator.clipboard.writeText('MOTORIA KIDS © ' + P.label()); } catch (_) {}
      report('printscreen', 'PrintScreen');
    }
  }, true);

  // Бет ішінен экран жазуды бұғаттау (getDisplayMedia)
  try {
    if (navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
      navigator.mediaDevices.getDisplayMedia = () => {
        report('capture_attempt', 'getDisplayMedia');
        return Promise.reject(new Error('Not allowed'));
      };
    }
  } catch (_) {}

  // Басқа терезеге/қосымшаға өткенде — бейне кідіртіледі
  document.addEventListener('visibilitychange', () => { if (document.hidden) onPause('hidden'); });
  window.addEventListener('blur', () => {
    // iframe-плеердің ішіне басқанда да blur болады — оны елемейміз
    setTimeout(() => {
      const a = document.activeElement;
      if (a && a.tagName === 'IFRAME') return;
      onPause('blur');
    }, 0);
  });

  P.report = report;
})();
