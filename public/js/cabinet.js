(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let me = null;
  let modules = [];
  let openFlat = [];
  const modTag = (m) => (m.num ? esc(m.num) + ' МОДУЛЬ' : esc(m.title).toUpperCase());
  const LOCK = { closed: 'Бұл модуль әлі ашылмаған', sequence: 'Алдыңғы модульді аяқтағанда ашылады' };
  let flat = [];
  let current = null;
  let video = null;

  async function api(url, opts = {}) {
    const r = await fetch(url, opts);
    if (r.status === 401) {
      const d = await r.json().catch(() => ({}));
      location.replace('/kiru' + (d.error && d.error !== 'no_session' ? '?r=' + d.error : ''));
      throw new Error('auth');
    }
    return r.json();
  }

  function pause() {
    if (video && !video.paused) video.pause();
    if (current && current.hasVideo) $('shield').classList.remove('hidden');
  }

  async function boot() {
    me = (await api('/api/me')).user;
    if (me.role === 'admin') document.querySelector('.lock-badge').outerHTML =
      '<a class="lock-badge" href="/admin" style="text-decoration:none">Әкімші панелі →</a>';
    Protect.init(me, pause);
    $('uname').textContent = me.name || me.login;
    $('ulogin').textContent = me.login;
    $('avatar').textContent = (me.name || me.login).split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
    await loadCourse();
    loadPurchases();
    route();
    // Сессияны тұрақты тексеру: басқа жерден кірсе — бұл терезе жабылады
    setInterval(() => api('/api/me').catch(() => {}), 20000);
  }

  // Дүкен арқылы сатып алынған курстар мен методичкалар, кіру мерзімімен
  async function loadPurchases() {
    const d = await api('/api/my/purchases').catch(() => null);
    if (!d || !d.purchases.length) return;
    const dt = (s) => s.split('-').reverse().join('.');
    $('myBuysList').innerHTML = d.purchases.map((p) => `<div class="buy ${p.active ? '' : 'off'}">
      <div><b>${esc(p.title)}</b><small>${p.kind === 'file' ? 'Материал' : 'Онлайн курс'} · ${p.active ? (p.until ? dt(p.until) + ' дейін' : 'мерзімсіз') : 'мерзімі аяқталған'}</small></div>
      ${p.file && p.active ? `<a class="btn btn-berry btn-sm" href="/shop/file/${p.id}" target="_blank">Ашу</a>` : ''}</div>`).join('');
    $('myBuys').classList.remove('hidden');
  }

  async function loadCourse() {
    modules = (await api('/api/course')).modules;
    flat = modules.flatMap((m) => m.lessons.map((l) => ({ ...l, module: m })));
    openFlat = flat.filter((l) => l.module.open);
    renderTree();
    renderProgress();
    renderModGrid();
  }

  function renderProgress() {
    const done = flat.filter((l) => l.done).length;
    $('pcount').textContent = `${done} / ${flat.length}`;
    $('pbar').style.width = flat.length ? (done / flat.length) * 100 + '%' : 0;
    const next = openFlat.find((l) => !l.done) || openFlat[0];
    const btn = $('continueBtn');
    btn.querySelector('span').textContent = done ? 'Оқуды жалғастыру' : 'Оқуды бастау';
    btn.onclick = () => next && go(next.id);
  }

  function renderTree(filter = '') {
    const q = filter.trim().toLowerCase();
    $('tree').innerHTML = modules.map((m) => {
      const ls = m.lessons.filter((l) => !q || (l.code + ' ' + l.title).toLowerCase().includes(q));
      if (q && !ls.length) return '';
      const done = m.lessons.filter((l) => l.done).length;
      const open = q || (current && current.module.id === m.id);
      if (!m.open) {
        return `<div class="tm locked" data-m="${m.id}" title="${LOCK[m.lock] || LOCK.closed}">
        <button type="button"><span class="num">${esc(m.num) || '★'}</span><span class="mt">${esc(m.title)}<small>${LOCK[m.lock] || LOCK.closed}</small></span><span class="mp">🔒</span></button>
      </div>`;
      }
      return `<div class="tm ${open ? 'open' : ''}" data-m="${m.id}">
        <button type="button"><span class="num">${esc(m.num) || '★'}</span><span class="mt">${esc(m.title)}</span><span class="mp">${done}/${m.lessons.length}</span></button>
        <ul>${ls.map((l) => `<li><a href="#/sabaq/${l.id}" class="${l.done ? 'done' : ''} ${l.has_video ? '' : 'novideo'} ${current && current.id === l.id ? 'active' : ''}">
          <span class="c">${esc(l.code)}</span><span>${esc(l.title)}</span><span class="st"></span></a></li>`).join('')}</ul>
      </div>`;
    }).join('');
    $('tree').querySelectorAll('.tm > button').forEach((b) => (b.onclick = () => b.parentNode.classList.toggle('open')));
    $('tree').querySelectorAll('a').forEach((a) => a.addEventListener('click', () => document.body.classList.remove('menu-open')));
  }

  function renderModGrid() {
    $('modGrid').innerHTML = modules.map((m) => {
      const done = m.lessons.filter((l) => l.done).length;
      if (!m.open) {
        return `<div class="mod-card locked">
        <span class="tag">🔒 ${modTag(m)}</span>
        <h3>${esc(m.title)}</h3>
        <small>${LOCK[m.lock] || LOCK.closed}</small>
      </div>`;
      }
      return `<button class="mod-card" data-first="${m.lessons[0]?.id || ''}">
        <span class="tag">${modTag(m)}</span>
        <h3>${esc(m.title)}</h3>
        <div class="bar"><i style="width:${m.lessons.length ? (done / m.lessons.length) * 100 : 0}%"></i></div>
        <small>${done} / ${m.lessons.length} тақырып</small>
      </button>`;
    }).join('');
    $('modGrid').querySelectorAll('button.mod-card').forEach((c) => (c.onclick = () => c.dataset.first && go(c.dataset.first)));
  }


  /* ---------------- материалдар, тест, үй тапсырмасы, сұрақтар */
  const fmtSize = (n) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' МБ' : Math.max(1, Math.round(n / 1e3)) + ' КБ');
  const fmtDt = (x) => (x ? x.replace('T', ' ').slice(0, 16) : '');
  const HW_ST = { sent: ['Тексерілуде', 'warn'], accepted: ['Қабылданды ✓', 'ok'], revise: ['Қайта жасау керек', 'bad'] };
  const nl = (t) => esc(t).replace(/\n/g, '<br>');

  function renderExtras(d) {
    const box = $('lExtras');
    const parts = [];
    if (d.materials?.length) {
      parts.push(`<div class="xcard"><h3>📎 Сабақ материалдары</h3><ul class="files">${d.materials.map((f) =>
        `<li><a href="/files/${f.id}" download>${esc(f.name)}</a> <small>${fmtSize(f.size)}</small></li>`).join('')}</ul></div>`);
    }
    if (d.quiz) parts.push(quizHtml(d.quiz));
    if (d.homework) parts.push(hwHtml(d.homework));
    parts.push(`<div class="xcard" id="qaBox"><h3>💬 Ақеркеге сұрақ қою</h3>
      ${d.questions.map((q) => `<div class="qa"><p class="q">${nl(q.text)}<small>${fmtDt(q.created_at)}</small></p>
        ${q.answer ? `<p class="a"><b>Ақерке:</b> ${nl(q.answer)}</p>` : '<p class="muted small">Жауап күтілуде…</p>'}</div>`).join('')}
      <textarea class="input" id="qText" rows="3" placeholder="Сабақ бойынша сұрағыңызды жазыңыз…"></textarea>
      <button class="btn btn-berry btn-sm" id="qSend">Сұрақ жіберу</button></div>`);
    box.innerHTML = parts.join('');
    const lid = d.lesson.id;

    $('qSend').onclick = async () => {
      const text = $('qText').value.trim(); if (!text) return;
      await post(`/api/lessons/${lid}/questions`, { text });
      openLesson(lid);
    };
    const qf = $('quizForm');
    if (qf) qf.onsubmit = async (e) => {
      e.preventDefault();
      const answers = d.quiz.items.map((_, i) => { const c = qf.querySelector(`input[name=q${i}]:checked`); return c ? Number(c.value) : -1; });
      if (answers.includes(-1) && !confirm('Барлық сұраққа жауап бермедіңіз. Сонда да жіберейін бе?')) return;
      const r = await post(`/api/lessons/${lid}/quiz`, { answers });
      d.quiz.result = r;
      renderExtras(d);
    };
    const again = $('quizAgain');
    if (again) again.onclick = () => { d.quiz.result = null; renderExtras(d); };
    const hs = $('hwSend');
    if (hs) hs.onclick = async () => {
      hs.disabled = true; hs.textContent = 'Жіберілуде…';
      try {
        await post(`/api/lessons/${lid}/homework`, { text: $('hwText').value });
        const f = $('hwFile').files[0];
        if (f) {
          const r = await fetch(`/api/lessons/${lid}/homework/file`, { method: 'PUT', headers: { 'X-Filename': encodeURIComponent(f.name), 'Content-Type': 'application/octet-stream' }, body: f });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || 'Файл жіберілмеді');
        }
        openLesson(lid);
      } catch (ex) { alert(ex.message); hs.disabled = false; hs.textContent = 'Тапсырманы жіберу'; }
    };
  }

  function quizHtml(qz) {
    const r = qz.result;
    if (r) {
      return `<div class="xcard quiz"><h3>📝 Тест</h3>
        <p class="score">Нәтиже: <b>${r.score} / ${r.total}</b></p>
        ${qz.items.map((q, i) => `<div class="qz"><p><b>${i + 1}.</b> ${esc(q.text)}</p><ul>${q.options.map((o, j) =>
          `<li class="${j === r.correct[i] ? 'right' : j === r.answers[i] ? 'wrong' : ''}">${esc(o)}</li>`).join('')}</ul></div>`).join('')}
        <button class="btn btn-line btn-sm" id="quizAgain" type="button">Қайта тапсыру</button></div>`;
    }
    return `<form class="xcard quiz" id="quizForm"><h3>📝 Тест</h3>
      ${qz.items.map((q, i) => `<div class="qz"><p><b>${i + 1}.</b> ${esc(q.text)}</p>${q.options.map((o, j) =>
        `<label><input type="radio" name="q${i}" value="${j}"> ${esc(o)}</label>`).join('')}</div>`).join('')}
      <button class="btn btn-berry btn-sm">Тексеру</button></form>`;
  }

  function hwHtml(hw) {
    const s = hw.submission;
    const st = s ? HW_ST[s.status] || HW_ST.sent : null;
    return `<div class="xcard"><h3>✍️ Үй тапсырмасы</h3><div class="task">${nl(hw.task)}</div>
      ${s ? `<p>Сіздің жауабыңыз: <span class="pill ${st[1]}">${st[0]}</span> <small class="muted">${fmtDt(s.created_at)}</small></p>
        ${s.file_name ? `<p class="small">Файл: ${esc(s.file_name)}</p>` : ''}
        ${s.feedback ? `<p class="a"><b>Ақеркенің пікірі:</b> ${nl(s.feedback)}</p>` : ''}` : ''}
      ${!s || s.status !== 'accepted' ? `
      <textarea class="input" id="hwText" rows="4" placeholder="Жауабыңызды осында жазыңыз…">${esc(s?.text || '')}</textarea>
      <label class="small">Файл тіркеу (міндетті емес, 50 МБ дейін): <input type="file" id="hwFile"></label>
      <button class="btn btn-berry btn-sm" id="hwSend">${s ? 'Қайта жіберу' : 'Тапсырманы жіберу'}</button>` : ''}
    </div>`;
  }

  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { alert(d.message || 'Қате'); throw new Error(d.message || 'Қате'); }
    return d;
  }

  function go(id) { location.hash = '#/sabaq/' + id; }

  function route() {
    const m = location.hash.match(/^#\/sabaq\/(\d+)/);
    document.querySelectorAll('.sb-link').forEach((a) => a.classList.toggle('active', !m));
    if (m) openLesson(Number(m[1]));
    else showOverview();
  }

  function showOverview() {
    stopVideo();
    current = null;
    $('lesson').classList.add('hidden');
    $('overview').classList.remove('hidden');
    $('crumbs').innerHTML = '<span>MOTORIA KIDS</span> / <b>Оқу кабинеті</b>';
    renderTree($('search').value);
  }

  function stopVideo() {
    if (video) { video.pause(); video.removeAttribute('src'); video.load(); video = null; }
    $('playerInner').innerHTML = '';
  }

  // Бір тақырыпта бірнеше видео болса — астында тізім, біреуі біткенде келесісі өзі басталады
  function renderParts(vids, cur) {
    let box = $('vparts');
    if (!box) { box = document.createElement('div'); box.id = 'vparts'; box.className = 'vparts'; $('player').after(box); }
    if (vids.length < 2) { box.innerHTML = ''; box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    box.innerHTML = `<div class="vparts-h">Бұл тақырыпта ${vids.length} видео</div>` + vids.map((v, i) =>
      `<button class="vpart ${i === cur ? 'on' : ''}" data-part="${i}"><span class="n">${i + 1}</span><span>${esc(v.title || (i + 1) + '-бөлім')}</span>${i === cur ? '<em>▶ қазір</em>' : ''}</button>`).join('');
    box.onclick = (e) => { const b = e.target.closest('[data-part]'); if (b) { const i = Number(b.dataset.part); renderParts(vids, i); playPart(vids, i, true); $('player').scrollIntoView({ behavior: 'smooth', block: 'center' }); } };
  }

  function playPart(vids, i, autoplay) {
    stopVideo();
    const inner = $('playerInner');
    const v = vids[i];
    const last = i === vids.length - 1;
    if (!v) {
      inner.innerHTML = '<div class="empty-video"><div><b>Бейне сабақ жақында қосылады</b>Бұл тақырыптың видеосы әлі жүктелмеген.</div></div>';
    } else if (v.type === 'file') {
      video = document.createElement('video');
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.setAttribute('controlsList', 'nodownload noremoteplayback nofullscreen');
      video.disablePictureInPicture = true;
      video.disableRemotePlayback = true;
      video.src = v.src;
      video.oncontextmenu = (e) => e.preventDefault();
      video.addEventListener('timeupdate', () => {
        if (last && !current.done && video.duration && video.currentTime / video.duration > 0.9) markDone(true);
      });
      video.addEventListener('ended', () => {
        if (!last) { renderParts(vids, i + 1); playPart(vids, i + 1, true); }
      });
      // Толық экранда су белгісі көрінуі үшін — бүкіл плеерді толық экранға шығарамыз
      video.addEventListener('dblclick', (e) => { e.preventDefault(); toggleFs(); });
      inner.append(video);
      if (autoplay) video.play().catch(() => {});
    } else {
      const f = document.createElement('iframe');
      f.src = v.src;
      f.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media; gyroscope; accelerometer; clipboard-write';
      f.setAttribute('allowfullscreen', '');
      f.referrerPolicy = 'origin';
      inner.append(f);
    }
  }

  async function openLesson(id) {
    stopVideo();
    const d = await api('/api/lessons/' + id).catch(() => ({ error: 'x' }));
    if (d.error) { location.hash = ''; return showOverview(); }
    const item = flat.find((l) => l.id === id);
    current = { ...item, hasVideo: !!d.video };
    $('overview').classList.add('hidden');
    $('lesson').classList.remove('hidden');
    $('crumbs').innerHTML = `<span>${d.module.num ? esc(d.module.num) + ' модуль' : esc(d.module.title)}</span> / <b>${esc(d.lesson.code)} ${esc(d.lesson.title)}</b>`;
    $('lModule').textContent = d.module.num ? `${d.module.num} МОДУЛЬ · ${d.module.title}` : d.module.title;
    $('lTitle').textContent = `${d.lesson.code}  ${d.lesson.title}`;
    $('lDesc').textContent = d.lesson.description || '';
    renderExtras(d);
    $('shield').classList.add('hidden');

    const vids = d.videos || (d.video ? [d.video] : []);
    renderParts(vids, 0);
    playPart(vids, 0, false);
    Protect.watermark($('wmLayer'));

    const idx = openFlat.findIndex((l) => l.id === id);
    $('prevBtn').disabled = idx <= 0;
    $('nextBtn').disabled = idx >= openFlat.length - 1;
    $('prevBtn').onclick = () => idx > 0 && go(openFlat[idx - 1].id);
    $('nextBtn').onclick = () => idx < openFlat.length - 1 && go(openFlat[idx + 1].id);
    setDoneBtn(d.lesson.done);
    $('doneBtn').onclick = () => markDone(!current.done);
    renderTree($('search').value);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Бейненің өз толық экраны су белгісін жасырады — сондықтан оның орнына плеер контейнерін толық экранға шығарамыз
  function toggleFs() {
    const p = $('player');
    if (document.fullscreenElement) document.exitFullscreen();
    else if (p.requestFullscreen) p.requestFullscreen();
  }

  function setDoneBtn(done) {
    current.done = done;
    const b = $('doneBtn');
    b.classList.toggle('is-done', done);
    b.textContent = done ? 'Танысылды ✓' : 'Танысып шықтым ✓';
  }

  async function markDone(done) {
    if (!current) return;
    setDoneBtn(done);
    await api(`/api/lessons/${current.id}/done`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ done }) });
    const l = flat.find((x) => x.id === current.id);
    l.done = done;
    modules.forEach((m) => m.lessons.forEach((x) => { if (x.id === current.id) x.done = done; }));
    // Кезекпен ашу қосулы болса, келесі модуль ашылған болуы мүмкін
    const before = modules.filter((m) => m.open).length;
    const fresh = (await api('/api/course')).modules;
    if (fresh.filter((m) => m.open).length !== before) { await loadCourse(); return; }
    renderTree($('search').value);
    renderProgress();
    renderModGrid();
  }

  $('shield').onclick = () => { $('shield').classList.add('hidden'); if (video) video.play().catch(() => {}); };
  $('fsBtn').onclick = toggleFs;
  $('search').addEventListener('input', (e) => renderTree(e.target.value));
  $('menuBtn').onclick = () => document.body.classList.toggle('menu-open');
  $('scrim').onclick = () => document.body.classList.remove('menu-open');
  document.querySelector('[data-view="overview"]').onclick = (e) => { e.preventDefault(); location.hash = ''; showOverview(); };
  // Телефон экранына қосу (белгіше)
  (function appTip() {
    const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    const mobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (standalone || !mobile || localStorage.getItem('mk_apptip') === 'x') return;
    $('appTip').classList.remove('hidden');
    $('appTipX').onclick = () => { localStorage.setItem('mk_apptip', 'x'); $('appTip').classList.add('hidden'); };
    $('appModalX').onclick = () => $('appModal').classList.add('hidden');
    $('appTipBtn').onclick = async () => {
      // Белгіше осы телефонды «басқа құрылғы» деп санамауы үшін — арнайы сілтеме
      try { const r = await fetch('/api/app-code', { method: 'POST' }); const d = await r.json(); if (d.code) history.replaceState(null, '', '/kabinet?app=' + d.code); } catch (e) {}
      const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1 && navigator.platform === 'MacIntel';
      const safari = ios && !/CriOS|FxiOS|GSA|Instagram|FBAN|FBAV|WhatsApp/i.test(navigator.userAgent);
      $('appHow').innerHTML = ios ? (safari
        ? '<ol><li>Төмендегі (iPad-та жоғарыдағы) <b>Бөлісу ⬆︎</b> батырмасын басыңыз.</li><li>Тізімнен <b>«На экран «Домой»»</b> таңдаңыз (көрінбесе, төмен жылжытыңыз).</li><li><b>«Добавить»</b> басыңыз.</li></ol><p class="muted">Экранда MOTORIA белгішесі пайда болады. Курсқа енді сол арқылы кіріңіз.</p>'
        : '<p>Бұл тек <b>Safari</b> браузерінде жасалады.</p><ol><li>Мына адресті көшіріңіз: <b>' + location.host + '/kiru</b></li><li><b>Safari</b>-ді ашып, сол адреске кіріңіз.</li><li>Сосын осы батырманы Safari-да қайта басыңыз.</li></ol>')
        : '<ol><li>Chrome-да оң жақ жоғарыдағы <b>⋮</b> батырмасын басыңыз.</li><li><b>«Добавить на главный экран»</b> (немесе «Установить приложение») таңдаңыз.</li><li><b>«Добавить»</b> басыңыз.</li></ol>';
      $('appModal').classList.remove('hidden');
    };
  })();

  $('logout').onclick = async () => { await fetch('/api/logout', { method: 'POST' }); location.replace('/kiru'); };
  window.addEventListener('hashchange', route);

  boot().catch((e) => { if (e.message !== 'auth') console.error(e); });
})();
