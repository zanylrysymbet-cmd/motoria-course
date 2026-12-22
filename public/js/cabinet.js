(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let me = null;
  let modules = [];
  let openFlat = [];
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
    route();
    // Сессияны тұрақты тексеру: басқа жерден кірсе — бұл терезе жабылады
    setInterval(() => api('/api/me').catch(() => {}), 20000);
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
        <button type="button"><span class="num">${esc(m.num)}</span><span class="mt">${esc(m.title)}<small>${LOCK[m.lock] || LOCK.closed}</small></span><span class="mp">🔒</span></button>
      </div>`;
      }
      return `<div class="tm ${open ? 'open' : ''}" data-m="${m.id}">
        <button type="button"><span class="num">${esc(m.num)}</span><span class="mt">${esc(m.title)}</span><span class="mp">${done}/${m.lessons.length}</span></button>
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
        <span class="tag">🔒 ${esc(m.num)} МОДУЛЬ</span>
        <h3>${esc(m.title)}</h3>
        <small>${LOCK[m.lock] || LOCK.closed}</small>
      </div>`;
      }
      return `<button class="mod-card" data-first="${m.lessons[0]?.id || ''}">
        <span class="tag">${esc(m.num)} МОДУЛЬ</span>
        <h3>${esc(m.title)}</h3>
        <div class="bar"><i style="width:${m.lessons.length ? (done / m.lessons.length) * 100 : 0}%"></i></div>
        <small>${done} / ${m.lessons.length} тақырып</small>
      </button>`;
    }).join('');
    $('modGrid').querySelectorAll('button.mod-card').forEach((c) => (c.onclick = () => c.dataset.first && go(c.dataset.first)));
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

  async function openLesson(id) {
    stopVideo();
    const d = await api('/api/lessons/' + id).catch(() => ({ error: 'x' }));
    if (d.error) { location.hash = ''; return showOverview(); }
    const item = flat.find((l) => l.id === id);
    current = { ...item, hasVideo: !!d.video };
    $('overview').classList.add('hidden');
    $('lesson').classList.remove('hidden');
    $('crumbs').innerHTML = `<span>${esc(d.module.num)} модуль</span> / <b>${esc(d.lesson.code)} ${esc(d.lesson.title)}</b>`;
    $('lModule').textContent = `${d.module.num} МОДУЛЬ · ${d.module.title}`;
    $('lTitle').textContent = `${d.lesson.code}  ${d.lesson.title}`;
    $('lDesc').textContent = d.lesson.description || '';
    $('shield').classList.add('hidden');

    const inner = $('playerInner');
    if (!d.video) {
      inner.innerHTML = '<div class="empty-video"><div><b>Бейне сабақ жақында қосылады</b>Бұл тақырыптың видеосы әлі жүктелмеген.</div></div>';
    } else if (d.video.type === 'file') {
      video = document.createElement('video');
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.setAttribute('controlsList', 'nodownload noremoteplayback nofullscreen');
      video.disablePictureInPicture = true;
      video.disableRemotePlayback = true;
      video.src = d.video.src;
      video.oncontextmenu = (e) => e.preventDefault();
      video.addEventListener('timeupdate', () => {
        if (!current.done && video.duration && video.currentTime / video.duration > 0.9) markDone(true);
      });
      // Толық экранда су белгісі көрінуі үшін — бүкіл плеерді толық экранға шығарамыз
      video.addEventListener('dblclick', (e) => { e.preventDefault(); toggleFs(); });
      inner.append(video);
    } else {
      const f = document.createElement('iframe');
      f.src = d.video.src;
      f.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media; gyroscope; accelerometer; clipboard-write';
      f.setAttribute('allowfullscreen', '');
      f.referrerPolicy = 'origin';
      inner.append(f);
    }
    Protect.watermark($('wmLayer'));

    const idx = flat.findIndex((l) => l.id === id);
    $('prevBtn').disabled = idx <= 0;
    $('nextBtn').disabled = idx >= flat.length - 1;
    $('prevBtn').onclick = () => idx > 0 && go(flat[idx - 1].id);
    $('nextBtn').onclick = () => idx < flat.length - 1 && go(flat[idx + 1].id);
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
  $('logout').onclick = async () => { await fetch('/api/logout', { method: 'POST' }); location.replace('/kiru'); };
  window.addEventListener('hashchange', route);

  boot().catch((e) => { if (e.message !== 'auth') console.error(e); });
})();
