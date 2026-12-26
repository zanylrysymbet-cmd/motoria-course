/* Әкімші панелі: «Дүкен» бөлімі — Taplink беті, өнімдер, тапсырыстар, төлем режимі */
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString('ru-RU').replace(/,/g, ' ') + ' ₸';
  const fmtSize = (n) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' МБ' : Math.max(1, Math.round(n / 1e3)) + ' КБ');
  let S = null;

  function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), 2600); }
  async function api(url, opts = {}) {
    if (opts.json) { opts.body = JSON.stringify(opts.json); opts.headers = { 'Content-Type': 'application/json' }; delete opts.json; }
    const r = await fetch(url, opts);
    if (r.status === 401) { location.replace('/kiru'); throw new Error('auth'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.message || 'Қате');
    return d;
  }
  function upload(url, file) {
    return fetch(url, { method: 'PUT', headers: { 'X-Filename': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' }, body: file })
      .then(async (r) => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || 'Жүктеу сәтсіз'); });
  }
  const durText = (d) => (!d ? 'мерзімсіз' : d % 365 === 0 ? d / 365 + ' жыл' : d % 30 === 0 ? d / 30 + ' ай' : d + ' күн');

  function productHtml(p) {
    const mods = S.modules.map((m) => `<label class="chk"><input type="checkbox" data-mod="${m.id}" ${p.module_ids.includes(m.id) ? 'checked' : ''}> ${esc(m.num ? m.num + ' модуль' : m.title)}</label>`).join('');
    return `<div class="card prod-ed" data-id="${p.id}" style="${p.active ? '' : 'opacity:.6'}">
      <div style="display:flex;gap:.6rem;align-items:center;flex-wrap:wrap;margin-bottom:.6rem">
        <span class="mv"><button class="btn btn-line btn-sm" data-pmv="-1">↑</button><button class="btn btn-line btn-sm" data-pmv="1">↓</button></span>
        <b style="flex:1">${esc(p.title)}</b>
        <span class="pill ${p.active ? 'ok' : 'warn'}">${p.active ? 'Сатылымда' : 'Жасырын'}</span>
      </div>
      <div class="shop-grid">
        <div>
          <div class="field"><label>Түрі</label><select class="input" data-k="kind">
            <option value="course" ${p.kind === 'course' ? 'selected' : ''}>Онлайн курс (модульдер ашылады)</option>
            <option value="file" ${p.kind === 'file' ? 'selected' : ''}>Материал / методичка (PDF файл)</option></select></div>
          <div class="field"><label>Атауы</label><input class="input" data-k="title" value="${esc(p.title)}"></div>
          <div class="field"><label>Қысқаша сипаттама (карточкада)</label><input class="input" data-k="subtitle" value="${esc(p.subtitle)}"></div>
          <div class="field"><label>Толық сипаттама (сатып алу бетінде)</label><textarea class="input" rows="5" data-k="description">${esc(p.description)}</textarea></div>
        </div>
        <div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:.5rem">
            <div class="field"><label>Бағасы, ₸</label><input class="input" type="number" min="0" data-k="price" value="${p.price}"></div>
            <div class="field"><label>Ескі бағасы (сызылып тұрады)</label><input class="input" type="number" min="0" data-k="old_price" value="${p.old_price || ''}"></div>
          </div>
          <div class="field"><label>Кіру мерзімі, күн (0 = мерзімсіз) · қазір: <b>${durText(p.days)}</b></label>
            <input class="input" type="number" min="0" data-k="days" value="${p.days}">
            <small class="muted">Мысалы: 90 = 3 ай, 180 = 6 ай, 365 = 1 жыл</small></div>
          <div class="field" ${p.kind === 'course' ? '' : 'style="display:none"'}><label>Қай модульдер ашылады</label><div class="chks">${mods}</div></div>
          <div class="field" ${p.kind === 'file' ? '' : 'style="display:none"'}><label>Файл (PDF)</label>
            <div>${p.file_name ? `📄 ${esc(p.file_name)} <small class="muted">${fmtSize(p.file_size || 0)}</small>` : '<span class="muted">Әзірге жоқ</span>'}</div>
            <label class="btn btn-line btn-sm" style="margin-top:.4rem">Файл жүктеу<input type="file" data-up="file" accept=".pdf,application/pdf" hidden></label></div>
          <div class="field"><label>Мұқаба суреті (16:9)</label>
            ${p.cover ? `<img src="${p.cover}" style="width:100%;max-width:260px;border-radius:10px;display:block;margin-bottom:.4rem">` : ''}
            <label class="btn btn-line btn-sm">Сурет таңдау<input type="file" data-up="cover" accept="image/*" hidden></label></div>
        </div>
      </div>
      <div class="acts" style="display:flex;gap:.5rem;flex-wrap:wrap">
        <button class="btn btn-berry btn-sm" data-psave>Сақтау</button>
        <button class="btn btn-line btn-sm" data-ptoggle>${p.active ? 'Сатылымнан алу' : 'Сатылымға шығару'}</button>
        <a class="btn btn-line btn-sm" href="/satyp-alu/${p.id}" target="_blank">Бетін ашу ↗</a>
        <button class="btn btn-line btn-sm" data-pdel style="color:#9b1c33">Өшіру</button>
      </div>
    </div>`;
  }

  function render() {
    const link = location.origin + '/link';
    $('shopLinkA').textContent = link; $('shopLinkA').href = link;
    const st = { new: 'Төленбеген', paid: 'Төленді ✓', canceled: 'Жойылды' };
    $('shopBox').innerHTML = `
      <div class="card" style="max-width:820px">
        <b>Онлайн төлем</b>
        <div style="display:flex;gap:1rem;flex-wrap:wrap;margin:.6rem 0">
          <label class="chk"><input type="radio" name="smode" value="off" ${S.mode === 'off' ? 'checked' : ''}> Өшірулі — «Сатып алу» батырмасы WhatsApp-қа апарады</label>
          <label class="chk"><input type="radio" name="smode" value="test" ${S.mode === 'test' ? 'checked' : ''}> Тест режимі — ақшасыз тексеру</label>
        </div>
        <p class="muted small">Нақты төлем жүйесі (карта, Kaspi) төлем компаниясымен келісімшарт жасалғаннан кейін осы жерге қосылады.
          Тест режимінде бүкіл жолды тексеріп көріңіз: сатып алу → логин беру → кабинет. Сатуды бастамас бұрын тест режимін өшіріңіз.</p>
      </div>
      <div class="card" style="max-width:820px">
        <b>Taplink беті</b>
        <div class="shop-grid" style="margin-top:.6rem">
          <div>
            <div class="field"><label>Аты</label><input class="input" id="spName" value="${esc(S.profile.name || '')}" placeholder="Ақерке Жалғасқызы"></div>
            <div class="field"><label>Өзі туралы (2–3 жол)</label><textarea class="input" id="spBio" rows="3" placeholder="Педиатр-реабилитолог · Баланың моторлық дамуы">${esc(S.profile.bio || '')}</textarea></div>
            <div class="field"><label>Фото</label>${S.profile.photo ? `<img src="/shop/img/${S.profile.photo}" style="width:80px;height:80px;border-radius:50%;object-fit:cover;display:block;margin-bottom:.4rem">` : '<div class="muted small">Басты беттегі автор фотосы қолданылады</div>'}
              <label class="btn btn-line btn-sm">Фото таңдау<input type="file" id="spPhoto" accept="image/*" hidden></label></div>
          </div>
          <div>
            <div class="field"><label>Сілтеме-батырмалар. Әр жолға біреуі: <b>Атауы | сілтеме</b></label>
              <textarea class="input mono" id="spLinks" rows="6" placeholder="Тегін вебинар | https://...&#10;Telegram арна | https://t.me/...">${esc(S.links.map((l) => l.title + ' | ' + l.url).join('\n'))}</textarea>
              <small class="muted">Instagram мен WhatsApp «Басты бет» бөліміндегі деректерден алынады.</small></div>
          </div>
        </div>
        <button class="btn btn-berry btn-sm" id="spSave">Сақтау</button>
        <a class="btn btn-line btn-sm" href="/link" target="_blank">Бетті ашу ↗</a>
      </div>
      <h2 style="margin:1.4rem 0 .6rem">Өнімдер</h2>
      <div style="display:flex;gap:.5rem;margin-bottom:.8rem">
        <button class="btn btn-berry btn-sm" data-padd="course">+ Курс қосу</button>
        <button class="btn btn-line btn-sm" data-padd="file">+ Методичка / материал қосу</button>
      </div>
      <div id="prodList">${S.products.map(productHtml).join('') || '<p class="muted">Әзірге өнім жоқ.</p>'}</div>
      <h2 style="margin:1.4rem 0 .6rem">Тапсырыстар</h2>
      <div class="card tbl-wrap"><table>
        <thead><tr><th>Уақыт (UTC)</th><th>Сатып алушы</th><th>Өнім</th><th>Сома</th><th>Күйі</th><th>Логин</th><th></th></tr></thead>
        <tbody>${S.orders.map((o) => `<tr><td>${esc((o.paid_at || o.created_at || '').slice(0, 16))}</td>
          <td>${esc(o.name)}<br><small class="muted">${esc(o.phone)} ${esc(o.email || '')}</small></td>
          <td>${esc(o.product)}</td><td>${fmt(o.amount)}${o.provider === 'test' ? '<br><small class="muted">тест</small>' : ''}</td>
          <td>${st[o.status] || o.status}</td><td>${esc(o.login || '')}</td>
          <td>${o.status === 'new' ? `<button class="btn btn-line btn-sm" data-opaid="${o.id}">Төленді</button> <button class="btn btn-line btn-sm" data-ocancel="${o.id}">Жою</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Әзірге тапсырыс жоқ</td></tr>'}</tbody>
      </table></div>
      <div class="card" style="max-width:820px;margin-top:1rem">
        <b>Жария оферта</b>
        <p class="muted small">Сатып алу бетінде «Оферта шарттарымен келісемін» деген сілтеме осы мәтінге апарады. Төлем компаниясы да осыны сұрайды.</p>
        <textarea class="input" id="spOffer" rows="8" placeholder="Оферта мәтіні…">${esc(S.offer)}</textarea>
        <button class="btn btn-berry btn-sm" id="spOfferSave">Офертаны сақтау</button>
      </div>`;
  }

  async function load() { S = await api('/api/admin/shop'); render(); }
  window.loadShop = () => load().catch((e) => e.message !== 'auth' && alert(e.message));

  const box = () => $('shopBox');
  document.addEventListener('change', async (e) => {
    if (!box() || !box().contains(e.target)) return;
    const t = e.target;
    try {
      if (t.name === 'smode') { await api('/api/admin/shop/settings', { method: 'PUT', json: { mode: t.value } }); toast(t.value === 'test' ? 'Тест режимі қосылды' : 'Онлайн төлем өшірілді'); return load(); }
      if (t.id === 'spPhoto' && t.files[0]) { await upload('/api/admin/shop/photo', t.files[0]); toast('Фото сақталды'); return load(); }
      const pe = t.closest('.prod-ed');
      if (pe && t.dataset.up && t.files[0]) {
        toast('Жүктелуде…');
        await upload(`/api/admin/shop/products/${pe.dataset.id}/${t.dataset.up}`, t.files[0]);
        toast('Жүктелді ✓'); return load();
      }
      if (pe && t.dataset.k === 'kind') {
        await api('/api/admin/shop/products/' + pe.dataset.id, { method: 'PATCH', json: { kind: t.value } }); return load();
      }
    } catch (ex) { if (ex.message !== 'auth') alert(ex.message); }
  });
  document.addEventListener('click', async (e) => {
    if (!box() || !box().contains(e.target)) return;
    const t = e.target.closest('button'); if (!t) return;
    const pe = t.closest('.prod-ed'); const id = pe && pe.dataset.id;
    try {
      if (t.id === 'spSave') {
        const links = $('spLinks').value.split('\n').map((l) => l.split('|')).filter((x) => x.length >= 2)
          .map(([a, ...b]) => ({ title: a.trim(), url: b.join('|').trim() }));
        await api('/api/admin/shop/settings', { method: 'PUT', json: { profile: { name: $('spName').value, bio: $('spBio').value }, links } });
        toast('Сақталды'); return load();
      }
      if (t.id === 'spOfferSave') { await api('/api/admin/shop/settings', { method: 'PUT', json: { offer: $('spOffer').value } }); toast('Оферта сақталды'); return; }
      if (t.dataset.padd) {
        await api('/api/admin/shop/products', { method: 'POST', json: { kind: t.dataset.padd, title: t.dataset.padd === 'file' ? 'Методичка' : 'Онлайн курс', days: t.dataset.padd === 'file' ? 365 : 180, active: false } });
        toast('Өнім қосылды. Толтырып, «Сатылымға шығару» басыңыз.'); return load();
      }
      if (t.dataset.pmv) { await api(`/api/admin/shop/products/${id}/move`, { method: 'POST', json: { dir: Number(t.dataset.pmv) } }); return load(); }
      if (t.hasAttribute('data-psave')) {
        const v = (k) => pe.querySelector(`[data-k="${k}"]`).value;
        await api('/api/admin/shop/products/' + id, { method: 'PATCH', json: {
          kind: v('kind'), title: v('title'), subtitle: v('subtitle'), description: v('description'),
          price: v('price'), old_price: v('old_price') || 0, days: v('days'),
          module_ids: [...pe.querySelectorAll('[data-mod]:checked')].map((x) => Number(x.dataset.mod)),
        } });
        toast('Сақталды'); return load();
      }
      if (t.hasAttribute('data-ptoggle')) {
        const p = S.products.find((x) => String(x.id) === id);
        if (!p.active && !p.price && !confirm('Бағасы 0 ₸ — өнім тегін беріледі. Солай бола ма?')) return;
        if (!p.active && p.kind === 'course' && !p.module_ids.length) return alert('Алдымен қай модульдер ашылатынын белгілеп, «Сақтау» басыңыз.');
        if (!p.active && p.kind === 'file' && !p.file_name) return alert('Алдымен PDF файлын жүктеңіз.');
        await api('/api/admin/shop/products/' + id, { method: 'PATCH', json: { active: !p.active } });
        toast(p.active ? 'Сатылымнан алынды' : 'Сатылымға шықты ✓'); return load();
      }
      if (t.hasAttribute('data-pdel')) {
        if (!confirm('Өнімді өшіру керек пе?')) return;
        const d = await api('/api/admin/shop/products/' + id, { method: 'DELETE' });
        toast(d.hidden ? 'Бұл өнімді сатып алғандар бар — сондықтан тек жасырылды' : 'Өшірілді'); return load();
      }
      if (t.dataset.opaid) {
        if (!confirm('Бұл тапсырыс төленді ме? Сатып алушыға логин беріледі.')) return;
        const d = await api(`/api/admin/shop/orders/${t.dataset.opaid}/paid`, { method: 'POST' });
        if (d.creds && d.creds.password) prompt('Сатып алушыға жіберіңіз (көшіріп алыңыз):', `Сайт: ${location.origin}/kiru  Логин: ${d.creds.login}  Құпиясөз: ${d.creds.password}`);
        else if (d.creds) alert(`Бұл адамның аккаунты бұрыннан бар (логин: ${d.creds.login}). Сатып алғаны соған қосылды.`);
        return load();
      }
      if (t.dataset.ocancel) { await api(`/api/admin/shop/orders/${t.dataset.ocancel}/cancel`, { method: 'POST' }); return load(); }
    } catch (ex) { if (ex.message !== 'auth') alert(ex.message); }
  });
}());
