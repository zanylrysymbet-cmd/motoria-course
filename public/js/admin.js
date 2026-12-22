(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmtDate = (s) => (s ? s.replace('T', ' ').slice(0, 16) : '—');
  const fmtSize = (n) => (n > 1e9 ? (n / 1e9).toFixed(2) + ' ГБ' : (n / 1e6).toFixed(1) + ' МБ');
  let users = [];
  let allModules = [];
  let totalLessons = 0;

  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    document.body.append(t);
    setTimeout(() => t.remove(), 2600);
  }

  async function api(url, opts = {}) {
    if (opts.json) {
      opts.body = JSON.stringify(opts.json);
      opts.headers = { 'Content-Type': 'application/json' };
      delete opts.json;
    }
    const r = await fetch(url, opts);
    if (r.status === 401 || r.status === 403) { location.replace('/kiru'); throw new Error('auth'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.message || 'Қате');
    return d;
  }

  /* --------------------------------------------------------- tabs */
  $('tabs').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $('tabs').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    ['students', 'lessons', 'events', 'settings'].forEach((t) => $('t-' + t).classList.toggle('hidden', t !== b.dataset.t));
    if (b.dataset.t === 'lessons') loadLessons();
    if (b.dataset.t === 'events') loadEvents();
    if (b.dataset.t === 'students') loadUsers();
    if (b.dataset.t === 'settings') loadSettings();
  };
  $('logout').onclick = async () => { await fetch('/api/logout', { method: 'POST' }); location.replace('/kiru'); };

  /* ----------------------------------------------------- students */
  function credsText(login, password, name) {
    return `MOTORIA KIDS · Моторлық онтогенез 0–18 ай\n${name ? 'Студент: ' + name + '\n' : ''}Сайт: ${location.origin}/kiru\nЛогин: ${login}\nҚұпиясөз: ${password}\n\nМаңызды: бір логинмен тек бір адам, бір құрылғыдан кіре алады. Логин мен құпиясөзді ешкімге бермеңіз.`;
  }
  function showCreds(text) {
    const c = $('creds');
    c.textContent = text;
    const b = document.createElement('button');
    b.className = 'btn btn-berry btn-sm'; b.type = 'button'; b.textContent = 'Көшіру';
    b.onclick = () => navigator.clipboard.writeText(text).then(() => toast('Көшірілді — студентке WhatsApp арқылы жіберіңіз'));
    c.append(b);
    c.classList.remove('hidden');
    c.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  $('addForm').onsubmit = async (e) => {
    e.preventDefault();
    $('addErr').classList.add('hidden');
    const f = Object.fromEntries(new FormData(e.target));
    try {
      const d = await api('/api/admin/users', { method: 'POST', json: f });
      showCreds(credsText(d.login, d.password, f.name));
      e.target.reset();
      loadUsers();
    } catch (ex) { $('addErr').textContent = ex.message; $('addErr').classList.remove('hidden'); }
  };

  async function loadUsers() {
    const d = await api('/api/admin/users');
    users = d.users; totalLessons = d.total_lessons;
    allModules = (await api('/api/admin/lessons')).modules;
    const active = users.filter((u) => !u.blocked).length;
    $('stats').textContent = `Барлығы: ${users.length} студент · белсенді: ${active} · курста ${totalLessons} тақырып`;
    renderUsers();
  }

  function renderUsers() {
    const q = $('filter').value.trim().toLowerCase();
    const today = new Date().toISOString().slice(0, 10);
    $('users').innerHTML = users
      .filter((u) => !q || [u.name, u.login, u.phone].join(' ').toLowerCase().includes(q))
      .map((u) => {
        const expired = u.access_until && u.access_until < today;
        const status = u.blocked ? '<span class="pill bad">Бұғатталған</span>' : expired ? '<span class="pill warn">Мерзімі өткен</span>' : '<span class="pill ok">Белсенді</span>';
        const dev = u.device_bound ? `${esc(u.device_info || 'Тіркелген')}` : '<span class="muted">Әлі кірмеген</span>';
        const denied = u.denied_count ? `<small style="color:#9b1c33">Басқа құрылғыдан ${u.denied_count} рет кіру әрекеті</small>` : '';
        return `<tr data-id="${u.id}">
          <td><b>${esc(u.name || '—')}</b><small>${esc(u.phone || '')}</small>${status}</td>
          <td><code>${esc(u.login)}</code></td>
          <td>${dev}${denied}</td>
          <td>${u.done_count} / ${totalLessons}</td>
          <td>${fmtDate(u.last_login)}</td>
          <td><input type="date" class="input" style="padding:.3rem .4rem;width:140px" data-act="until" value="${u.access_until || ''}"></td>
          <td><div class="acts">
            <button class="btn btn-line btn-sm" data-act="device" ${u.device_bound ? '' : 'disabled'} title="Студент жаңа құрылғыдан кіре алатын болады">Құрылғыны босату</button>
            <button class="btn btn-line btn-sm" data-act="mods" title="Бұл студентке қай модульдер ашық">Модульдер: ${u.modules_mode === 'custom' ? u.module_ids.length + ' таңдалған' : 'жалпы'}</button>
            <button class="btn btn-line btn-sm" data-act="pw">Жаңа құпиясөз</button>
            <button class="btn btn-line btn-sm" data-act="block">${u.blocked ? 'Ашу' : 'Бұғаттау'}</button>
            <button class="btn btn-line btn-sm" data-act="del" style="color:#9b1c33">Өшіру</button>
          </div></td>
        </tr>`;
      }).join('') || '<tr><td colspan="7" class="muted">Студент жоқ</td></tr>';
  }
  $('filter').oninput = renderUsers;

  function toggleModPicker(tr, u) {
    const next = tr.nextElementSibling;
    if (next && next.classList.contains('pick-row')) return next.remove();
    const custom = u.modules_mode === 'custom';
    const row = document.createElement('tr');
    row.className = 'pick-row'; row.dataset.id = u.id;
    row.innerHTML = `<td colspan="7"><div class="pick">
      <label><input type="radio" name="mmode" value="all" ${custom ? '' : 'checked'}> <b>Жалпы</b> — «Сабақтар» бөлімінде ашық модульдердің бәрі</label>
      <label><input type="radio" name="mmode" value="custom" ${custom ? 'checked' : ''}> <b>Тек таңдалған модульдер</b> (жабық модульдер де бұл студентке ашылады):</label>
      <div class="pick-list">${allModules.map((m) => `<label><input type="checkbox" data-pick="${m.id}" ${u.module_ids.includes(m.id) ? 'checked' : ''}> ${esc(m.num)}. ${esc(m.title)}</label>`).join('')}</div>
      <button class="btn btn-berry btn-sm" data-act="savemods">Сақтау</button>
    </div></td>`;
    tr.after(row);
  }

  $('users').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const id = Number(b.closest('tr').dataset.id);
    const u = users.find((x) => x.id === id);
    try {
      if (b.dataset.act === 'mods') return toggleModPicker(b.closest('tr'), u);
      if (b.dataset.act === 'savemods') {
        const row = b.closest('tr');
        const mode = row.querySelector('input[name=mmode]:checked').value;
        const ids = [...row.querySelectorAll('input[data-pick]:checked')].map((x) => Number(x.dataset.pick));
        await api('/api/admin/users/' + id, { method: 'PATCH', json: { modules_mode: mode, module_ids: ids } });
        toast('Модульдер сақталды');
        return loadUsers();
      }
      if (b.dataset.act === 'device') {
        if (!confirm(`${u.name || u.login}: құрылғыны босату керек пе? Ол келесі кірген құрылғыға байланады.`)) return;
        await api('/api/admin/users/' + id, { method: 'PATCH', json: { reset_device: true } });
        toast('Құрылғы босатылды');
      } else if (b.dataset.act === 'pw') {
        if (!confirm(`${u.name || u.login}: жаңа құпиясөз жасау керек пе? Ескісі жұмыс істемей қалады.`)) return;
        const d = await api('/api/admin/users/' + id, { method: 'PATCH', json: { reset_password: true } });
        showCreds(credsText(d.login, d.password, u.name));
      } else if (b.dataset.act === 'block') {
        await api('/api/admin/users/' + id, { method: 'PATCH', json: { blocked: !u.blocked } });
        toast(u.blocked ? 'Ашылды' : 'Бұғатталды');
      } else if (b.dataset.act === 'del') {
        if (!confirm(`${u.name || u.login} студентін толық өшіру керек пе?`)) return;
        await api('/api/admin/users/' + id, { method: 'DELETE' });
        toast('Өшірілді');
      }
      loadUsers();
    } catch (ex) { if (ex.message !== 'auth') alert(ex.message); }
  });
  $('users').addEventListener('change', async (e) => {
    if (e.target.dataset.act !== 'until') return;
    const id = Number(e.target.closest('tr').dataset.id);
    await api('/api/admin/users/' + id, { method: 'PATCH', json: { access_until: e.target.value } });
    toast('Мерзім сақталды');
    loadUsers();
  });

  /* ------------------------------------------------------ lessons */
  async function loadLessons() {
    const { modules } = await api('/api/admin/lessons');
    $('mods').innerHTML = modules.map((m) => `
      <div class="card mod">
        <div class="mod-h"><span class="tag">${esc(m.num)} МОДУЛЬ</span><input value="${esc(m.title)}" data-mod="${m.id}" title="Модуль атауын өзгерту">
          <label class="mod-open"><input type="checkbox" data-modopen="${m.id}" ${m.is_open ? 'checked' : ''}> ${m.is_open ? 'Студенттерге ашық' : 'Жабық'}</label></div>
        ${m.lessons.map(lessonHtml).join('')}
        <button class="btn btn-line btn-sm" data-add="${m.id}">+ Тақырып қосу</button>
      </div>`).join('');
  }

  function vstate(l) {
    if (l.video_type === 'file') return `<span class="pill ok">Видео: ${esc(l.video_name || 'файл')} · ${fmtSize(l.video_size || 0)}</span>`;
    if (l.video_type === 'embed') return '<span class="pill ok">Видео: сілтеме</span>';
    return '<span class="pill warn">Видео жоқ</span>';
  }

  function lessonHtml(l) {
    return `<div class="les" data-id="${l.id}">
      <div class="les-row">
        <input class="input" data-f="code" value="${esc(l.code)}">
        <input class="input" data-f="title" value="${esc(l.title)}">
        <span class="vstate">${vstate(l)}</span>
      </div>
      <details style="margin-top:.5rem"><summary class="muted" style="cursor:pointer;font-size:.85rem">Видео және сипаттама</summary>
        <div class="les-more">
          <div>
            <label class="up" data-up>
              <input type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.mov,.m4v,.webm" hidden>
              <b>Видео файлды таңдаңыз</b> немесе осы жерге сүйреп әкеліңіз<br><small>MP4 (H.264) ұсынылады</small>
              <div class="prog hidden"><i></i></div>
            </label>
            <div class="field" style="margin-top:.7rem"><label>немесе Kinescope / басқа плеер сілтемесі</label>
              <input class="input" data-f="embed_url" placeholder="https://kinescope.io/..." value="${esc(l.embed_url)}"></div>
            ${l.video_type !== 'none' ? '<button class="btn btn-line btn-sm" data-delvid style="color:#9b1c33">Видеоны алып тастау</button>' : ''}
          </div>
          <div class="field"><label>Сабақ сипаттамасы (студентке видеоның астында көрінеді)</label>
            <textarea class="input" data-f="description" placeholder="Қысқаша мазмұны, тапсырма, қосымша материалдар...">${esc(l.description)}</textarea>
            <div class="acts"><button class="btn btn-berry btn-sm" data-save>Сақтау</button>
            <button class="btn btn-line btn-sm" data-dellesson style="color:#9b1c33">Тақырыпты өшіру</button></div>
          </div>
        </div>
      </details>
    </div>`;
  }

  // Атауларды автоматты сақтау
  $('mods').addEventListener('change', async (e) => {
    const t = e.target;
    if (t.dataset.modopen) {
      await api('/api/admin/modules/' + t.dataset.modopen, { method: 'PATCH', json: { is_open: t.checked } });
      toast(t.checked ? 'Модуль студенттерге ашылды' : 'Модуль жабылды');
      return loadLessons();
    }
    if (t.dataset.mod) { await api('/api/admin/modules/' + t.dataset.mod, { method: 'PATCH', json: { title: t.value } }); toast('Модуль атауы сақталды'); return; }
    const les = t.closest('.les');
    if (!les) return;
    if (t.type === 'file') { if (t.files[0]) upload(les, t.files[0]); return; }
    if (t.dataset.f === 'code' || t.dataset.f === 'title') {
      await api('/api/admin/lessons/' + les.dataset.id, { method: 'PATCH', json: { [t.dataset.f]: t.value } });
      toast('Сақталды');
    }
  });

  $('mods').addEventListener('click', async (e) => {
    const les = e.target.closest('.les');
    try {
      if (e.target.dataset.add) {
        await api(`/api/admin/modules/${e.target.dataset.add}/lessons`, { method: 'POST', json: { title: 'Жаңа тақырып' } });
        return loadLessons();
      }
      if (!les) return;
      const id = les.dataset.id;
      if (e.target.closest('[data-save]')) {
        await api('/api/admin/lessons/' + id, {
          method: 'PATCH',
          json: {
            description: les.querySelector('[data-f=description]').value,
            embed_url: les.querySelector('[data-f=embed_url]').value,
          },
        });
        toast('Сақталды');
        return loadLessons();
      }
      if (e.target.closest('[data-delvid]')) {
        if (!confirm('Бұл тақырыптың видеосын алып тастау керек пе?')) return;
        await api(`/api/admin/lessons/${id}/video`, { method: 'DELETE' });
        return loadLessons();
      }
      if (e.target.closest('[data-dellesson]')) {
        if (!confirm('Тақырыпты толық өшіру керек пе? Видеосы да өшеді.')) return;
        await api('/api/admin/lessons/' + id, { method: 'DELETE' });
        return loadLessons();
      }
    } catch (ex) { if (ex.message !== 'auth') alert(ex.message); }
  });

  // Сүйреп әкелу
  ['dragover', 'dragleave', 'drop'].forEach((ev) => $('mods').addEventListener(ev, (e) => {
    const up = e.target.closest('[data-up]'); if (!up) return;
    e.preventDefault();
    up.classList.toggle('drag', ev === 'dragover');
    if (ev === 'drop' && e.dataTransfer.files[0]) upload(up.closest('.les'), e.dataTransfer.files[0]);
  }));

  function upload(les, file) {
    const up = les.querySelector('[data-up]');
    const prog = up.querySelector('.prog');
    const bar = prog.querySelector('i');
    prog.classList.remove('hidden');
    up.querySelector('b').textContent = `Жүктелуде: ${file.name}`;
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/admin/lessons/${les.dataset.id}/video`);
    xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      bar.style.width = (e.loaded / e.total) * 100 + '%';
      up.querySelector('b').textContent = `Жүктелуде: ${file.name} — ${Math.round((e.loaded / e.total) * 100)}%`;
    };
    xhr.onload = () => {
      if (xhr.status === 200) { toast('Видео жүктелді ✓'); loadLessons(); }
      else { alert('Жүктеу сәтсіз: ' + (JSON.parse(xhr.responseText || '{}').message || xhr.status)); loadLessons(); }
    };
    xhr.onerror = () => { alert('Байланыс үзілді. Қайталап көріңіз.'); loadLessons(); };
    xhr.send(file);
  }
  window.addEventListener('beforeunload', (e) => {
    if (document.querySelector('.prog:not(.hidden)')) { e.preventDefault(); e.returnValue = ''; }
  });

  /* ------------------------------------------------------- events */
  const EV = {
    login_denied_device: 'Басқа құрылғыдан кіру әрекеті',
    printscreen: 'Скриншот пернесі',
    devtools: 'Әзірлеуші құралдары',
    capture_attempt: 'Экран жазу / су белгісін өшіру әрекеті',
  };
  async function loadEvents() {
    const { events } = await api('/api/admin/events');
    $('events').innerHTML = events.map((e) => `<tr><td>${fmtDate(e.at)}</td><td>${esc(e.name || '')} <small>${esc(e.login || '')}</small></td>
      <td>${esc(EV[e.kind] || e.kind)}</td><td class="muted">${esc(e.detail || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Әзірге ештеңе жоқ</td></tr>';
  }

  /* ----------------------------------------------------- settings */
  async function loadSettings() {
    const d = await api('/api/admin/settings');
    $('seq').checked = d.sequential;
  }
  $('seq').onchange = async () => {
    await api('/api/admin/settings', { method: 'PATCH', json: { sequential: $('seq').checked } });
    toast($('seq').checked ? 'Кезекпен ашу қосылды' : 'Кезекпен ашу өшірілді');
  };

  $('pwForm').onsubmit = async (e) => {
    e.preventDefault();
    const m = $('pwMsg');
    try {
      await api('/api/admin/password', { method: 'POST', json: Object.fromEntries(new FormData(e.target)) });
      m.className = 'alert alert-ok'; m.textContent = 'Құпиясөз ауыстырылды.'; e.target.reset();
    } catch (ex) { m.className = 'alert alert-err'; m.textContent = ex.message; }
  };

  api('/api/me').then((d) => { if (d.user.role !== 'admin') location.replace('/kabinet'); else loadUsers(); });
})();
