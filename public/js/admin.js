(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmtDate = (s) => (s ? s.replace('T', ' ').slice(0, 16) : '—');
  const fmtSize = (n) => (n > 1e9 ? (n / 1e9).toFixed(2) + ' ГБ' : n > 1e6 ? (n / 1e6).toFixed(1) + ' МБ' : Math.max(1, Math.round(n / 1e3)) + ' КБ');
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
    ['students', 'lessons', 'inbox', 'landing', 'shop', 'events', 'settings'].forEach((t) => $('t-' + t).classList.toggle('hidden', t !== b.dataset.t));
    if (b.dataset.t === 'lessons') loadLessons();
    if (b.dataset.t === 'events') loadEvents();
    if (b.dataset.t === 'inbox') loadInbox();
    if (b.dataset.t === 'landing') loadLanding();
    if (b.dataset.t === 'students') loadUsers();
    if (b.dataset.t === 'settings') loadSettings();
    if (b.dataset.t === 'shop' && window.loadShop) window.loadShop();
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
            <button class="btn btn-line btn-sm" data-act="mods" title="Бұл студентке қай модульдер ашық">Модульдер: ${u.modules_mode === 'custom' ? u.module_ids.length + ' таңдалған' : u.modules_mode === 'shop' ? 'сатып алған' : 'жалпы'}</button>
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
    // Қайта салғанда ашық тұрған бөлімдер мен айналдыру орны сақталады
    const opened = [...$('mods').querySelectorAll('.les')].flatMap((les) =>
      [...les.querySelectorAll('details')].map((d, i) => (d.open ? les.dataset.id + ':' + i : null)).filter(Boolean));
    const y = window.scrollY;
    $('mods').innerHTML = modules.map((m) => `
      <div class="card mod">
        <div class="mod-h"><input class="mod-num" value="${esc(m.num)}" data-modnum="${m.id}" title="Модуль нөмірі (мысалы I, II). Кіріспе үшін бос қалдырыңыз" placeholder="—"><input value="${esc(m.title)}" data-mod="${m.id}" title="Модуль атауын өзгерту">
          <span class="mv"><button class="btn btn-line btn-sm" data-mmove="-1" data-mid="${m.id}" title="Жоғары">↑</button><button class="btn btn-line btn-sm" data-mmove="1" data-mid="${m.id}" title="Төмен">↓</button>
          ${m.lessons.length ? '' : `<button class="btn btn-line btn-sm" data-moddel="${m.id}" style="color:#9b1c33">Модульді өшіру</button>`}</span>
          <label class="mod-open"><input type="checkbox" data-modopen="${m.id}" ${m.is_open ? 'checked' : ''}> ${m.is_open ? 'Студенттерге ашық' : 'Жабық'}</label></div>
        ${m.lessons.map(lessonHtml).join('')}
        <button class="btn btn-line btn-sm" data-add="${m.id}">+ Тақырып қосу</button>
      </div>`).join('');
    opened.forEach((k) => {
      const [id, i] = k.split(':');
      const d = $('mods').querySelector(`.les[data-id="${id}"]`)?.querySelectorAll('details')[i];
      if (d) d.open = true;
    });
    window.scrollTo(0, y);
  }

  function vstate(l) {
    const n = (l.video_type !== 'none' ? 1 : 0) + (l.parts || []).length;
    if (n > 1) return `<span class="pill ok">${n} видео</span>`;
    if (l.video_type === 'file') return `<span class="pill ok">Видео: ${esc(l.video_name || 'файл')} · ${fmtSize(l.video_size || 0)}</span>`;
    if (l.video_type === 'embed') return '<span class="pill ok">Видео: сілтеме</span>';
    return '<span class="pill warn">Видео жоқ</span>';
  }

  // Тақырыптағы видеолар тізімі: 1-бөлім — негізгі, қалғаны — қосымша
  function videoList(l) {
    const rows = [];
    if (l.video_type !== 'none') rows.push(`<li><b>1.</b>
      <input class="input" data-vtitle placeholder="Атауы (міндетті емес)" value="${esc(l.video_title || '')}">
      <small class="muted">${l.video_type === 'embed' ? 'сілтеме' : esc(l.video_name || 'файл') + ' · ' + fmtSize(l.video_size || 0)}</small>
      <span></span><button class="btn btn-line btn-sm" data-delvid style="color:#9b1c33">Өшіру</button></li>`);
    (l.parts || []).forEach((p, i) => rows.push(`<li><b>${rows.length + 1}.</b>
      <input class="input" data-ptitle="${p.id}" placeholder="Атауы (міндетті емес)" value="${esc(p.title || '')}">
      <small class="muted">${esc(p.name || 'файл')} · ${fmtSize(p.size || 0)}</small>
      <span class="mv"><button class="btn btn-line btn-sm" data-pmove="-1" data-pid="${p.id}" ${i === 0 ? 'disabled' : ''}>↑</button><button class="btn btn-line btn-sm" data-pmove="1" data-pid="${p.id}" ${i === l.parts.length - 1 ? 'disabled' : ''}>↓</button></span>
      <button class="btn btn-line btn-sm" data-delpart="${p.id}" style="color:#9b1c33">Өшіру</button></li>`));
    return rows.length ? `<ul class="vlist">${rows.join('')}</ul>` : '';
  }

  function lessonHtml(l) {
    return `<div class="les" data-id="${l.id}">
      <div class="les-row">
        <span class="mv"><button class="btn btn-line btn-sm" data-lmove="-1" title="Жоғары">↑</button><button class="btn btn-line btn-sm" data-lmove="1" title="Төмен">↓</button></span>
        <input class="input" data-f="code" value="${esc(l.code)}">
        <input class="input" data-f="title" value="${esc(l.title)}">
        <span class="vstate">${vstate(l)}</span>
      </div>
      <details style="margin-top:.5rem"><summary class="muted" style="cursor:pointer;font-size:.85rem">Видео және сипаттама</summary>
        <div class="les-more">
          <div>
            ${videoList(l)}
            <label class="up" data-up>
              <input type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.mov,.m4v,.webm" hidden>
              ${l.video_type === 'none' && !(l.parts || []).length
                ? '<b>Видео файлды таңдаңыз</b> немесе осы жерге сүйреп әкеліңіз<br><small>MP4 (H.264) ұсынылады</small>'
                : `<b>+ Келесі видеоны қосу (${(l.video_type !== 'none' ? 1 : 0) + (l.parts || []).length + 1}-бөлім)</b><br><small>Студент алдыңғы видеоны көріп болғанда, бұл автоматты түрде жалғасады</small>`}
              <div class="prog hidden"><i></i></div>
            </label>
            <div class="field" style="margin-top:.7rem"><label>немесе Kinescope / басқа плеер сілтемесі</label>
              <input class="input" data-f="embed_url" placeholder="https://kinescope.io/..." value="${esc(l.embed_url)}"></div>
          </div>
          <div class="field"><label>Сабақ сипаттамасы (студентке видеоның астында көрінеді)</label>
            <textarea class="input" data-f="description" placeholder="Қысқаша мазмұны, тапсырма, қосымша материалдар...">${esc(l.description)}</textarea>
            <div class="acts"><button class="btn btn-berry btn-sm" data-save>Сақтау</button>
            <button class="btn btn-line btn-sm" data-dellesson style="color:#9b1c33">Тақырыпты өшіру</button></div>
          </div>
        </div>
      </details>
      <details style="margin-top:.4rem"><summary class="muted" style="cursor:pointer;font-size:.85rem">Материалдар, тест, үй тапсырмасы
        ${l.files.length ? ' · 📎' + l.files.length : ''}${l.quiz_text ? ' · 📝' : ''}${l.homework_task ? ' · ✍️' : ''}</summary>
        <div class="les-extra">
          <div>
            <b class="sm-h">📎 Материалдар (PDF, Word, сурет…)</b>
            <ul class="flist">${l.files.map((f) => `<li>${esc(f.name)} <small class="muted">${fmtSize(f.size)}</small>
              <button class="btn btn-line btn-sm" data-delfile="${f.id}" style="color:#9b1c33">Өшіру</button></li>`).join('') || '<li class="muted">Әзірге жоқ</li>'}</ul>
            <label class="btn btn-line btn-sm">+ Файл қосу<input type="file" data-addfile hidden></label>
            <div class="fprog muted small hidden"></div>
          </div>
          <div class="field"><label>✍️ Үй тапсырмасы (бос қалса, тапсырма болмайды)</label>
            <textarea class="input" data-f="homework_task" placeholder="Мысалы: 4 айлық баланың позициясын суретке түсіріп, талдау жазыңыз.">${esc(l.homework_task)}</textarea>
            <button class="btn btn-berry btn-sm" data-savehw>Тапсырманы сақтау</button>
          </div>
          <div class="field"><label>📝 Тест. Әр сұрақ — жаңа жолдан, астында жауаптар: дұрысы <b>+</b>, қатесі <b>-</b> белгісімен. Сұрақтар арасында бос жол.</label>
            <textarea class="input mono" data-f="quiz" rows="7" placeholder="Бала басын неше айда ұстайды?&#10;+ 3 айда&#10;- 6 айда&#10;- 9 айда&#10;&#10;Келесі сұрақ…&#10;- қате&#10;+ дұрыс">${esc(l.quiz_text)}</textarea>
            <button class="btn btn-berry btn-sm" data-savequiz>Тестті сақтау</button>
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
    if (t.dataset.modnum) { await api('/api/admin/modules/' + t.dataset.modnum, { method: 'PATCH', json: { num: t.value } }); toast('Модуль нөмірі сақталды'); return; }
    if (t.dataset.mod) { await api('/api/admin/modules/' + t.dataset.mod, { method: 'PATCH', json: { title: t.value } }); toast('Модуль атауы сақталды'); return; }
    const les = t.closest('.les');
    if (!les) return;
    if (t.type === 'file' && t.hasAttribute('data-addfile')) { if (t.files[0]) uploadMaterial(les, t.files[0]); return; }
    if (t.type === 'file') { if (t.files[0]) upload(les, t.files[0]); return; }
    if (t.hasAttribute('data-vtitle')) { await api('/api/admin/lessons/' + les.dataset.id, { method: 'PATCH', json: { video_title: t.value } }); toast('Видео атауы сақталды'); return; }
    if (t.dataset.ptitle) { await api('/api/admin/parts/' + t.dataset.ptitle, { method: 'PATCH', json: { title: t.value } }); toast('Видео атауы сақталды'); return; }
    if (t.dataset.f === 'code' || t.dataset.f === 'title') {
      await api('/api/admin/lessons/' + les.dataset.id, { method: 'PATCH', json: { [t.dataset.f]: t.value } });
      toast('Сақталды');
    }
  });

  async function addModule(where) {
    const title = prompt('Модуль атауы:', where === 'start' ? 'Кіріспе' : 'Жаңа модуль');
    if (!title) return;
    const num = where === 'start' ? '' : prompt('Модуль нөмірі (мысалы X). Бос қалдыруға болады:', '') || '';
    await api('/api/admin/modules', { method: 'POST', json: { title, num, where } });
    toast('Модуль қосылды'); loadLessons();
  }
  $('addModStart').onclick = () => addModule('start');
  $('addModEnd').onclick = () => addModule('end');

  $('mods').addEventListener('click', async (e) => {
    const les = e.target.closest('.les');
    try {
      const mm = e.target.closest('[data-mmove]');
      if (mm) { await api(`/api/admin/modules/${mm.dataset.mid}/move`, { method: 'POST', json: { dir: Number(mm.dataset.mmove) } }); return loadLessons(); }
      const md = e.target.closest('[data-moddel]');
      if (md) { if (!confirm('Бос модульді өшіру керек пе?')) return; await api('/api/admin/modules/' + md.dataset.moddel, { method: 'DELETE' }); return loadLessons(); }
      const lm = e.target.closest('[data-lmove]');
      if (lm && les) { await api(`/api/admin/lessons/${les.dataset.id}/move`, { method: 'POST', json: { dir: Number(lm.dataset.lmove) } }); return loadLessons(); }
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
      if (e.target.closest('[data-savehw]')) {
        await api('/api/admin/lessons/' + id, { method: 'PATCH', json: { homework_task: les.querySelector('[data-f=homework_task]').value } });
        toast('Тапсырма сақталды'); return loadLessons();
      }
      if (e.target.closest('[data-savequiz]')) {
        const d = await api(`/api/admin/lessons/${id}/quiz`, { method: 'PUT', json: { text: les.querySelector('[data-f=quiz]').value } });
        toast(d.count ? `Тест сақталды: ${d.count} сұрақ` : 'Тест өшірілді'); return loadLessons();
      }
      const df = e.target.closest('[data-delfile]');
      if (df) {
        if (!confirm('Бұл файлды өшіру керек пе?')) return;
        await api('/api/admin/files/' + df.dataset.delfile, { method: 'DELETE' });
        return loadLessons();
      }
      const pm = e.target.closest('[data-pmove]');
      if (pm) { await api(`/api/admin/parts/${pm.dataset.pid}/move`, { method: 'POST', json: { dir: Number(pm.dataset.pmove) } }); return loadLessons(); }
      const dp = e.target.closest('[data-delpart]');
      if (dp) {
        if (!confirm('Бұл видеоны өшіру керек пе?')) return;
        await api('/api/admin/parts/' + dp.dataset.delpart, { method: 'DELETE' });
        return loadLessons();
      }
      if (e.target.closest('[data-delvid]')) {
        if (!confirm('1-видеоны өшіру керек пе? (Келесі видео оның орнына шығады)')) return;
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
    xhr.open('PUT', `/api/admin/lessons/${les.dataset.id}/parts`);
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
  function uploadMaterial(les, file) {
    const p = les.querySelector('.fprog');
    p.classList.remove('hidden');
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/admin/lessons/${les.dataset.id}/files`);
    xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) p.textContent = `Жүктелуде: ${file.name} — ${Math.round((e.loaded / e.total) * 100)}%`; };
    xhr.onload = () => {
      if (xhr.status === 200) toast('Файл қосылды ✓');
      else alert('Жүктеу сәтсіз: ' + (JSON.parse(xhr.responseText || '{}').message || xhr.status));
      loadLessons();
    };
    xhr.onerror = () => { alert('Байланыс үзілді. Қайталап көріңіз.'); loadLessons(); };
    xhr.send(file);
  }

  window.addEventListener('beforeunload', (e) => {
    if (document.querySelector('.prog:not(.hidden)')) { e.preventDefault(); e.returnValue = ''; }
  });

  /* -------------------------------------------- inbox: сұрақ, тапсырма, тест */
  const HW = { sent: ['Тексерілмеген', 'warn'], accepted: ['Қабылданды', 'ok'], revise: ['Қайта жасау', 'bad'] };
  const who = (x) => `<b>${esc(x.name || x.login)}</b> <small class="muted">${esc(x.login)}</small> · <span class="muted">${esc(x.code)} ${esc(x.lesson_title)}</span>`;
  const nl = (t) => esc(t).replace(/\n/g, '<br>');
  async function loadInbox() {
    const d = await api('/api/admin/inbox');
    const openQ = d.questions.filter((q) => !q.answer).length;
    const openH = d.homework.filter((h) => h.status === 'sent').length;
    $('inboxBadge').textContent = openQ + openH ? ` (${openQ + openH})` : '';
    $('ibQ').innerHTML = `<h2>Сұрақтар ${openQ ? `<span class="pill warn">${openQ} жауапсыз</span>` : ''}</h2>` + (d.questions.map((q) => `
      <div class="card ib" data-q="${q.id}"><div>${who(q)} <small class="muted">${fmtDate(q.created_at)}</small></div>
        <p class="ibq">${nl(q.text)}</p>
        <textarea class="input" rows="2" placeholder="Жауабыңыз…">${esc(q.answer || '')}</textarea>
        <div class="acts"><button class="btn btn-berry btn-sm" data-ans>${q.answer ? 'Жауапты өзгерту' : 'Жауап беру'}</button>
        <button class="btn btn-line btn-sm" data-delq style="color:#9b1c33">Өшіру</button></div></div>`).join('') || '<p class="muted">Сұрақ жоқ</p>');
    $('ibH').innerHTML = `<h2>Үй тапсырмалары ${openH ? `<span class="pill warn">${openH} тексерілмеген</span>` : ''}</h2>` + (d.homework.map((h) => `
      <div class="card ib" data-h="${h.id}"><div>${who(h)} <span class="pill ${HW[h.status][1]}">${HW[h.status][0]}</span> <small class="muted">${fmtDate(h.created_at)}</small></div>
        ${h.text ? `<p class="ibq">${nl(h.text)}</p>` : ''}
        ${h.file_name ? `<p><a href="/api/admin/homework/${h.id}/file">📎 ${esc(h.file_name)}</a> <small class="muted">${fmtSize(h.file_size || 0)}</small></p>` : ''}
        <textarea class="input" rows="2" placeholder="Пікіріңіз (студентке көрінеді)…">${esc(h.feedback || '')}</textarea>
        <div class="acts"><button class="btn btn-berry btn-sm" data-hw="accepted">Қабылдау ✓</button>
        <button class="btn btn-line btn-sm" data-hw="revise">Қайта жасауға жіберу</button></div></div>`).join('') || '<p class="muted">Тапсырма жоқ</p>');
    $('ibT').innerHTML = '<h2>Тест нәтижелері</h2>' + (d.quiz.length ? `<div class="card tbl-wrap"><table>
      <thead><tr><th>Студент / сабақ</th><th>Нәтиже</th><th>Әрекет саны</th><th>Уақыт</th></tr></thead>
      <tbody>${d.quiz.map((r) => `<tr><td>${who(r)}</td><td><b>${r.score} / ${r.total}</b></td><td>${r.attempts}</td><td>${fmtDate(r.at)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Әзірге нәтиже жоқ</p>');
  }
  $('t-inbox').addEventListener('click', async (e) => {
    const card = e.target.closest('.ib'); if (!card) return;
    try {
      if (e.target.closest('[data-ans]')) {
        await api(`/api/admin/questions/${card.dataset.q}/answer`, { method: 'POST', json: { answer: card.querySelector('textarea').value } });
        toast('Жауап жіберілді');
      } else if (e.target.closest('[data-delq]')) {
        if (!confirm('Сұрақты өшіру керек пе?')) return;
        await api('/api/admin/questions/' + card.dataset.q, { method: 'DELETE' });
      } else if (e.target.closest('[data-hw]')) {
        await api('/api/admin/homework/' + card.dataset.h, { method: 'PATCH', json: { status: e.target.closest('[data-hw]').dataset.hw, feedback: card.querySelector('textarea').value } });
        toast('Сақталды');
      } else return;
      loadInbox();
    } catch (ex) { if (ex.message !== 'auth') alert(ex.message); }
  });

  /* ----------------------------------------------------- басты бет */
  const LAND = [
    ['Басты блок', [
      ['hero_eyebrow', 'Жоғарғы кішкене жазу'], ['hero_title', 'Курс атауы (жаңа жол — Enter)', 1], ['hero_age', 'Жас аралығы'],
      ['hero_lead', 'Қысқаша сипаттама', 1], ['hero_focus', 'Ерекшеленген жолақ', 1],
      ['sign_name', 'Фото астындағы аты'], ['sign_role', 'Фото астындағы мамандығы'],
      ['whatsapp', 'WhatsApp нөмірі (мысалы 77011234567). Бос болса, батырма көрінбейді'],
      ['hero_photo', 'Басты фото', 'img'],
    ]],
    ['Жас кезеңдері', [
      ['kez_title', 'Тақырып'], ['kez_sub', 'Түсініктеме', 1],
      ['stage1_t', '1-кезең'], ['stage1_s', '1-кезең сипаттамасы'], ['stage2_t', '2-кезең'], ['stage2_s', '2-кезең сипаттамасы'],
      ['stage3_t', '3-кезең'], ['stage3_s', '3-кезең сипаттамасы'], ['stage4_t', '4-кезең'], ['stage4_s', '4-кезең сипаттамасы'],
      ['stage5_t', '5-кезең'], ['stage5_s', '5-кезең сипаттамасы'], ['babies', 'Сәбилер суреті (кең сурет)', 'img'],
    ]],
    ['Оқу қалай өтеді', [
      ['how_title', 'Тақырып'], ['how_sub', 'Түсініктеме', 1],
      ['f1_t', '1-артықшылық'], ['f1_s', '1-артықшылық мәтіні', 1], ['f2_t', '2-артықшылық'], ['f2_s', '2-артықшылық мәтіні', 1],
      ['f3_t', '3-артықшылық'], ['f3_s', '3-артықшылық мәтіні', 1],
    ]],
    ['Автор', [
      ['author_name', 'Аты-жөні'], ['author_role', 'Мамандығы'], ['author_bio', 'Өзі туралы', 1],
      ['instagram', 'Instagram (мысалы @akerke.zhalgaskyzy)'], ['author_photo', 'Автор фотосы', 'img'],
    ]],
  ];
  let landDefaults = null;
  async function loadLanding() {
    if (!landDefaults) {
      const html = await (await fetch('/')).text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      landDefaults = {};
      doc.querySelectorAll('[data-e]').forEach((el) => {
        const k = el.dataset.e;
        if (k in landDefaults) return;
        landDefaults[k] = el.tagName === 'IMG' ? el.getAttribute('src') : k === 'whatsapp' ? '' : el.innerHTML.replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();
      });
    }
    const saved = await (await fetch('/api/landing')).json();
    $('landForm').innerHTML = LAND.map(([g, fields]) => `<div class="card"><b>${g}</b><div class="lgroup" style="margin-top:.7rem">${fields.map(([k, label, kind]) => {
      if (kind === 'img') {
        return `<div class="field"><label>${label}</label><div class="limg"><img src="${esc(saved[k] || landDefaults[k] || '')}" alt="">
          <label class="btn btn-line btn-sm">Фото ауыстыру<input type="file" accept="image/jpeg,image/png,image/webp" data-limg="${k}" hidden></label>
          ${saved[k] ? `<button type="button" class="btn btn-line btn-sm" data-lreset="${k}">Бастапқы фото</button>` : ''}</div></div>`;
      }
      const v = saved[k] ?? '';
      const ph = esc(landDefaults[k] || '');
      return `<div class="field"><label>${label}</label>${kind ? `<textarea class="input" name="${k}" placeholder="${ph}">${esc(v || landDefaults[k] || '')}</textarea>`
        : `<input class="input" name="${k}" placeholder="${ph}" value="${esc(v || landDefaults[k] || '')}">`}</div>`;
    }).join('')}</div></div>`).join('') + '<div class="lsave"><button class="btn btn-berry">Сақтау</button><a class="btn btn-line" href="/" target="_blank">Басты бетті ашу ↗</a></div>';
  }
  $('landForm').onsubmit = async (e) => {
    e.preventDefault();
    const vals = {};
    new FormData(e.target).forEach((v, k) => {
      // Бастапқы мәтінмен бірдей болса — сақтамаймыз (кейін дизайн жаңарса, жаңа мәтін көрінеді)
      if (String(v).trim() !== String(landDefaults[k] || '').trim()) vals[k] = v;
    });
    const saved = await (await fetch('/api/landing')).json();
    ['hero_photo', 'author_photo', 'babies'].forEach((k) => { if (saved[k]) vals[k] = saved[k]; });
    await api('/api/admin/landing', { method: 'PUT', json: vals });
    toast('Басты бет сақталды ✓');
    loadLanding();
  };
  $('landForm').addEventListener('change', async (e) => {
    const k = e.target.dataset.limg; const f = e.target.files?.[0];
    if (!k || !f) return;
    if (f.size > 15 * 1024 * 1024) return alert('Фото 15 МБ-тан аспауы керек.');
    toast('Фото жүктелуде…');
    const r = await fetch('/api/admin/landing/image/' + k, { method: 'PUT', headers: { 'X-Filename': encodeURIComponent(f.name), 'Content-Type': 'application/octet-stream' }, body: f });
    if (!r.ok) return alert((await r.json().catch(() => ({}))).message || 'Жүктеу сәтсіз');
    toast('Фото ауыстырылды ✓');
    loadLanding();
  });
  $('landForm').addEventListener('click', async (e) => {
    const k = e.target.dataset.lreset; if (!k) return;
    if (!confirm('Бастапқы фотоны қайтару керек пе?')) return;
    const saved = await (await fetch('/api/landing')).json();
    await api('/api/admin/landing', { method: 'PUT', json: { ...saved, [k]: '' } });
    loadLanding();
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
  $('updBtn').onclick = async () => {
    if (!confirm('Сайтты жаңарту керек пе? 10–20 секундқа тоқтайды.')) return;
    const b = $('updBtn'); b.disabled = true; $('updMsg').textContent = ' Жаңартылуда…';
    try {
      await api('/api/admin/update', { method: 'POST' });
      $('updMsg').textContent = ' Сайт қайта қосылуда…';
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        try { const r = await fetch('/api/program'); if (r.ok) { location.reload(); return; } } catch (_) { /* әлі қосылмады */ }
      }
      $('updMsg').textContent = ' Бетті жаңартыңыз.';
    } catch (ex) { $('updMsg').textContent = ' ' + ex.message; b.disabled = false; }
  };

  async function loadHttps() {
    const h = await api('/api/admin/https');
    let t;
    if (h.secure) t = `✅ Сайт HTTPS арқылы жұмыс істеп тұр: <b>https://${esc(h.domain || location.host)}</b>`;
    else if (h.pending) t = `⏳ <b>${esc(h.domain)}</b> үшін HTTPS дайын тұр. ps.kz-те серверді <b>«Перезагрузить»</b> басыңыз да, 15 минуттан кейін <b>https://${esc(h.domain)}/admin</b> ашыңыз.`;
    else if (h.status.startsWith('ok')) t = `✅ Сертификат алынды. Сайтты мына адреспен ашыңыз: <b><a href="https://${esc(h.domain)}/admin">https://${esc(h.domain)}/admin</a></b>`;
    else if (h.status.startsWith('fail')) t = `❌ Сертификат алынбады. DNS дұрыс па, тексеріп, қайталаңыз.<pre style="white-space:pre-wrap;font-size:.75rem">${esc(h.status)}</pre>`;
    else t = 'HTTPS әлі қосылмаған. Студенттерге сайтты HTTPS қосылғаннан кейін беріңіз.';
    $('httpsState').innerHTML = t;
    if (h.domain) $('httpsDomain').value = h.domain;
  }
  $('httpsBtn').onclick = async () => {
    const m = $('httpsMsg'); m.classList.add('hidden');
    $('httpsBtn').disabled = true;
    try {
      await api('/api/admin/https', { method: 'POST', json: { domain: $('httpsDomain').value } });
      m.className = 'alert alert-ok';
      m.innerHTML = 'Домен тексерілді ✓ Енді ps.kz-те серверді <b>«Перезагрузить»</b> басыңыз. 15 минуттан кейін сайт <b>https://</b> арқылы ашылады.';
      loadHttps();
    } catch (ex) { m.className = 'alert alert-err'; m.textContent = ex.message; }
    $('httpsBtn').disabled = false;
  };

  async function loadSettings() {
    const d = await api('/api/admin/settings');
    $('seq').checked = d.sequential;
    loadHttps();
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

  api('/api/me').then((d) => { if (d.user.role !== 'admin') location.replace('/kabinet'); else { loadUsers(); loadInbox(); } });
})();
