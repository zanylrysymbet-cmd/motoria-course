/* MOTORIA KIDS — дүкен: «таплинк» беті, өнімдер (курс, методичка), тапсырыс, төлем, мерзімі біткенде өзі жабылу.
   Төлем провайдері әзірге: 'off' (тек WhatsApp арқылы) немесе 'test' (төлемсіз тексеру).
   Нақты провайдер (FreedomPay, CloudPayments т.б.) келісімшарттан кейін PROVIDERS ішіне қосылады. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

module.exports = function shop(ctx) {
  const { app, adminRouter, db, DATA_DIR, hashPassword, randomPassword, saveUpload, requireUser, loadSession, getSetting, setSetting, logEvent, PUB } = ctx;
  const SHOP_DIR = path.join(DATA_DIR, 'shop');
  fs.mkdirSync(SHOP_DIR, { recursive: true });

  db.exec(`
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  pos INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'course',          -- course | file
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL DEFAULT 0,             -- теңге
  old_price INTEGER NOT NULL DEFAULT 0,
  days INTEGER NOT NULL DEFAULT 0,              -- 0 = мерзімсіз
  module_ids TEXT NOT NULL DEFAULT '[]',
  cover TEXT, file_stored TEXT, file_name TEXT, file_size INTEGER,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  product_id INTEGER NOT NULL,
  name TEXT, phone TEXT, email TEXT,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',           -- new | paid | canceled
  provider TEXT, provider_ref TEXT,
  user_id INTEGER, creds TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT
);
CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL,
  order_id INTEGER,
  until TEXT,                                   -- NULL = мерзімсіз
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);`);

  const today = () => new Date().toISOString().slice(0, 10);
  const addDays = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const digits = (s) => String(s || '').replace(/\D/g, '');
  const normPhone = (s) => { let d = digits(s); if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1); if (d.length === 10) d = '7' + d; return d; };
  const getJson = (k, d) => { try { return JSON.parse(getSetting(k, '')) ?? d; } catch { return d; } };
  const productOut = (p, admin) => ({
    id: p.id, kind: p.kind, title: p.title, subtitle: p.subtitle, description: p.description, price: p.price, old_price: p.old_price,
    days: p.days, cover: p.cover ? `/shop/img/${p.cover}` : null,
    ...(admin ? { module_ids: JSON.parse(p.module_ids || '[]'), file_name: p.file_name, file_size: p.file_size, active: !!p.active, pos: p.pos } : {}),
  });
  const valid = (until) => !until || until >= today();

  // Сатып алынған курстар арқылы ашылатын модульдер (modules_mode = 'shop')
  function shopModules(userId) {
    const set = new Set();
    for (const r of db.prepare("SELECT pu.until, p.module_ids FROM purchases pu JOIN products p ON p.id = pu.product_id WHERE pu.user_id = ? AND p.kind = 'course'").all(userId)) {
      if (valid(r.until)) JSON.parse(r.module_ids || '[]').forEach((id) => set.add(id));
    }
    return set;
  }

  /* ------------------------------------------------ төлемді растау */
  function fulfill(orderId, providerRef) {
    let result = null;
    db.exec('BEGIN');
    try {
      const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      if (!o || o.status === 'paid') { db.exec('COMMIT'); return o; }
      const p = db.prepare('SELECT * FROM products WHERE id = ?').get(o.product_id);
      const phone = normPhone(o.phone);
      let user = db.prepare("SELECT * FROM users WHERE login = ? AND role = 'student'").get(phone)
        || db.prepare("SELECT * FROM users WHERE role = 'student' AND phone IS NOT NULL").all().find((u) => normPhone(u.phone) === phone && phone.length >= 10);
      let creds = null;
      if (!user) {
        let login = phone || 'motoria' + crypto.randomInt(1000, 99999);
        while (db.prepare('SELECT 1 FROM users WHERE login = ?').get(login)) login = 'motoria' + crypto.randomInt(1000, 99999);
        const pw = randomPassword(8);
        const r = db.prepare("INSERT INTO users (login, pass_hash, name, phone, modules_mode) VALUES (?, ?, ?, ?, 'shop')").run(login, hashPassword(pw), o.name || '', o.phone || '');
        user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(r.lastInsertRowid));
        creds = { login, password: pw, new: true };
      } else {
        creds = { login: user.login, new: false };
      }
      // Мерзім: сол өнім бұрын алынып, әлі жарамды болса — соның соңынан жалғасады
      let until = null;
      if (p.days > 0) {
        const prev = db.prepare('SELECT until FROM purchases WHERE user_id = ? AND product_id = ? ORDER BY until DESC').get(user.id, p.id);
        const from = prev && prev.until && prev.until >= today() ? prev.until : today();
        until = addDays(from, p.days);
      }
      db.prepare('INSERT INTO purchases (user_id, product_id, order_id, until) VALUES (?, ?, ?, ?)').run(user.id, p.id, o.id, until);
      // Студенттің жалпы кіру мерзімі
      if (user.modules_mode === 'shop') {
        const all = db.prepare('SELECT until FROM purchases WHERE user_id = ?').all(user.id);
        const max = all.some((x) => !x.until) ? null : all.map((x) => x.until).sort().pop();
        db.prepare('UPDATE users SET access_until = ? WHERE id = ?').run(max, user.id);
      } else {
        if (p.kind === 'course' && user.modules_mode === 'custom') {
          for (const mid of JSON.parse(p.module_ids || '[]')) db.prepare('INSERT OR IGNORE INTO user_modules (user_id, module_id) VALUES (?, ?)').run(user.id, mid);
        }
        if (user.access_until && (!until || until > user.access_until)) db.prepare('UPDATE users SET access_until = ? WHERE id = ?').run(until, user.id);
      }
      db.prepare("UPDATE orders SET status = 'paid', paid_at = datetime('now'), user_id = ?, creds = ?, provider_ref = COALESCE(?, provider_ref) WHERE id = ?")
        .run(user.id, JSON.stringify(creds), providerRef || null, o.id);
      logEvent(user.id, 'purchase', `${p.title} · ${o.amount} ₸`);
      db.exec('COMMIT');
      result = db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id);
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return result;
  }

  /* ------------------------------------------------ төлем провайдерлері */
  const PROVIDERS = {
    // Төлемсіз тексеру: «Төлеу» батырмасы тапсырысты бірден төленді деп белгілейді
    test: { create: (o) => ({ redirect: `/tolem/${o.token}?test=1` }) },
  };
  const shopMode = () => getSetting('shop_mode', 'off'); // off | test | <провайдер аты>

  /* ------------------------------------------------ ашық API */
  app.get('/shop/img/:f', (req, res) => {
    const f = path.basename(String(req.params.f));
    if (!/^[\w-]+\.(jpe?g|png|webp)$/i.test(f)) return res.status(404).end();
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.sendFile(path.join(SHOP_DIR, f), (err) => { if (err && !res.headersSent) res.status(404).end(); });
  });

  app.get('/api/shop/page', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    const land = getJson('landing', {});
    res.json({
      profile: { ...getJson('shop_profile', {}), landing_photo: land.author_photo || null, whatsapp: land.whatsapp || '', instagram: land.instagram || '' },
      links: getJson('shop_links', []),
      products: db.prepare('SELECT * FROM products WHERE active = 1 ORDER BY pos, id').all().map((p) => productOut(p)),
      mode: shopMode(),
    });
  });
  app.get('/api/shop/product/:id', (req, res) => {
    const p = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(Number(req.params.id));
    if (!p) return res.status(404).json({ message: 'Өнім табылмады' });
    const land = getJson('landing', {});
    res.json({ product: productOut(p), mode: shopMode(), whatsapp: land.whatsapp || '', has_offer: !!getSetting('shop_offer', '').trim() });
  });
  app.get('/api/shop/offer', (req, res) => res.json({ text: getSetting('shop_offer', '') }));

  const orderHits = new Map();
  app.post('/api/shop/order', express.json(), (req, res) => {
    const ip = req.ip; const now = Date.now();
    const h = (orderHits.get(ip) || []).filter((t) => now - t < 3600e3); h.push(now); orderHits.set(ip, h);
    if (h.length > 20) return res.status(429).json({ message: 'Тым көп әрекет. Кейінірек қайталаңыз.' });
    const b = req.body || {};
    const p = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(Number(b.product_id));
    if (!p) return res.status(404).json({ message: 'Өнім табылмады' });
    const name = String(b.name || '').trim().slice(0, 100);
    const phone = normPhone(b.phone);
    const email = String(b.email || '').trim().slice(0, 120);
    if (name.length < 2) return res.status(400).json({ message: 'Аты-жөніңізді жазыңыз.' });
    if (phone.length !== 11) return res.status(400).json({ message: 'Телефон нөмірін толық жазыңыз (+7 ...).' });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'Email қате жазылған.' });
    const mode = shopMode();
    const prov = PROVIDERS[mode];
    if (!prov) return res.status(400).json({ message: 'Онлайн төлем әзірге қосылмаған. WhatsApp арқылы хабарласыңыз.' });
    const token = crypto.randomBytes(16).toString('hex');
    const r = db.prepare('INSERT INTO orders (token, product_id, name, phone, email, amount, provider) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(token, p.id, name, '+' + phone, email, p.price, mode);
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(r.lastInsertRowid));
    // Тегін өнім — бірден беріледі
    if (p.price <= 0) { fulfill(o.id); return res.json({ redirect: `/tolem/${token}` }); }
    res.json(prov.create(o, p, req));
  });

  // Тапсырыс күйі (сатып алушының беті). Логин-құпиясөз 3 күн ішінде ғана көрсетіледі.
  app.get('/api/shop/order/:token', (req, res) => {
    const o = db.prepare('SELECT * FROM orders WHERE token = ?').get(String(req.params.token));
    if (!o) return res.status(404).json({ message: 'Тапсырыс табылмады' });
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(o.product_id);
    let creds = null;
    if (o.status === 'paid' && o.creds) {
      creds = JSON.parse(o.creds);
      const age = (Date.now() - Date.parse(o.paid_at + 'Z')) / 864e5;
      if (age > 3) delete creds.password;
    }
    const pu = o.user_id && db.prepare('SELECT until FROM purchases WHERE order_id = ?').get(o.id);
    res.json({ status: o.status, product: p ? { title: p.title, kind: p.kind } : null, amount: o.amount, creds, until: pu ? pu.until : null, mode: o.provider });
  });
  // Тест режимінде «төлеу»
  app.post('/api/shop/order/:token/test-pay', (req, res) => {
    if (shopMode() !== 'test') return res.status(400).json({ message: 'Тест режимі өшірулі.' });
    const o = db.prepare("SELECT * FROM orders WHERE token = ? AND provider = 'test'").get(String(req.params.token));
    if (!o) return res.status(404).json({ message: 'Тапсырыс табылмады' });
    fulfill(o.id, 'test');
    res.json({ ok: true });
  });

  /* ------------------------------------------------ студент: менің өнімдерім */
  app.get('/api/my/purchases', requireUser, (req, res) => {
    const rows = db.prepare(`SELECT pu.until, pu.created_at, p.id, p.kind, p.title, p.subtitle, p.cover, p.file_name, p.file_size
      FROM purchases pu JOIN products p ON p.id = pu.product_id WHERE pu.user_id = ? ORDER BY pu.id DESC`).all(req.user.id);
    const best = new Map();
    for (const r of rows) {
      const cur = best.get(r.id);
      if (!cur || (cur.until && (!r.until || r.until > cur.until))) best.set(r.id, r);
    }
    res.json({
      purchases: [...best.values()].map((r) => ({
        id: r.id, kind: r.kind, title: r.title, subtitle: r.subtitle, cover: r.cover ? `/shop/img/${r.cover}` : null,
        until: r.until, active: valid(r.until), file: r.kind === 'file' && !!r.file_name,
      })),
    });
  });
  // Методичканы ашу (браузердің ішінде). Мерзімі біткен болса — жабық.
  app.get('/shop/file/:id', (req, res) => {
    const r = loadSession(req);
    if (r.error) return res.status(401).send('Алдымен кабинетке кіріңіз.');
    const p = db.prepare("SELECT * FROM products WHERE id = ? AND kind = 'file'").get(Number(req.params.id));
    if (!p || !p.file_stored) return res.status(404).end();
    if (r.user.role !== 'admin') {
      const ok = db.prepare('SELECT until FROM purchases WHERE user_id = ? AND product_id = ?').all(r.user.id, p.id).some((x) => valid(x.until));
      if (!ok) return res.status(403).send('Бұл материалға кіру мерзімі аяқталған.');
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(p.file_name || 'file')}`);
    res.sendFile(path.join(SHOP_DIR, path.basename(p.file_stored)), { dotfiles: 'deny' }, (err) => { if (err && !res.headersSent) res.status(404).end(); });
  });

  /* ------------------------------------------------ әкімші */
  adminRouter.get('/shop', (req, res) => {
    res.json({
      mode: shopMode(),
      profile: getJson('shop_profile', {}),
      links: getJson('shop_links', []),
      offer: getSetting('shop_offer', ''),
      products: db.prepare('SELECT * FROM products ORDER BY pos, id').all().map((p) => productOut(p, true)),
      modules: db.prepare('SELECT id, num, title FROM modules ORDER BY pos').all(),
      orders: db.prepare(`SELECT o.id, o.name, o.phone, o.email, o.amount, o.status, o.provider, o.created_at, o.paid_at, o.creds, p.title AS product
        FROM orders o LEFT JOIN products p ON p.id = o.product_id ORDER BY o.id DESC LIMIT 300`).all()
        .map((o) => ({ ...o, login: o.creds ? JSON.parse(o.creds).login : null, creds: undefined })),
    });
  });
  adminRouter.put('/shop/settings', express.json(), (req, res) => {
    const b = req.body || {};
    if ('mode' in b) setSetting('shop_mode', ['off', 'test', ...Object.keys(PROVIDERS)].includes(b.mode) ? b.mode : 'off');
    if ('profile' in b) {
      const p = b.profile || {};
      setSetting('shop_profile', JSON.stringify({ name: String(p.name || '').slice(0, 100), bio: String(p.bio || '').slice(0, 500), photo: getJson('shop_profile', {}).photo || null }));
    }
    if ('links' in b) {
      const links = (Array.isArray(b.links) ? b.links : []).slice(0, 30).map((l) => ({ title: String(l.title || '').slice(0, 80), url: String(l.url || '').slice(0, 500) }))
        .filter((l) => l.title && /^(https?:\/\/|tel:|mailto:|\/)/i.test(l.url));
      setSetting('shop_links', JSON.stringify(links));
    }
    if ('offer' in b) setSetting('shop_offer', String(b.offer || '').slice(0, 50000));
    res.json({ ok: true });
  });
  adminRouter.put('/shop/photo', (req, res) => {
    saveUpload(req, res, SHOP_DIR, 15 * 1024 * 1024, (f) => {
      if (!/\.(jpe?g|png|webp)$/i.test(f.stored)) { fs.rm(path.join(SHOP_DIR, f.stored), { force: true }, () => {}); return res.status(400).json({ message: 'Тек JPG, PNG, WEBP.' }); }
      const prof = getJson('shop_profile', {});
      if (prof.photo) fs.rm(path.join(SHOP_DIR, path.basename(prof.photo)), { force: true }, () => {});
      setSetting('shop_profile', JSON.stringify({ ...prof, photo: f.stored }));
      res.json({ ok: true });
    });
  });
  const pField = (b, p) => ({
    kind: b.kind === 'file' ? 'file' : (b.kind === 'course' ? 'course' : p?.kind || 'course'),
    title: String(b.title ?? p?.title ?? 'Жаңа өнім').trim().slice(0, 200) || 'Жаңа өнім',
    subtitle: String(b.subtitle ?? p?.subtitle ?? '').slice(0, 300),
    description: String(b.description ?? p?.description ?? '').slice(0, 10000),
    price: Math.max(0, Math.round(Number(b.price ?? p?.price ?? 0)) || 0),
    old_price: Math.max(0, Math.round(Number(b.old_price ?? p?.old_price ?? 0)) || 0),
    days: Math.max(0, Math.round(Number(b.days ?? p?.days ?? 0)) || 0),
    module_ids: JSON.stringify((Array.isArray(b.module_ids) ? b.module_ids : JSON.parse(p?.module_ids || '[]')).map(Number).filter(Boolean)),
    active: 'active' in b ? (b.active ? 1 : 0) : (p ? p.active : 1),
  });
  adminRouter.post('/shop/products', express.json(), (req, res) => {
    const f = pField(req.body || {});
    const pos = (db.prepare('SELECT MAX(pos) p FROM products').get().p || 0) + 1;
    const r = db.prepare('INSERT INTO products (pos, kind, title, subtitle, description, price, old_price, days, module_ids, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(pos, f.kind, f.title, f.subtitle, f.description, f.price, f.old_price, f.days, f.module_ids, f.active);
    res.json({ id: Number(r.lastInsertRowid) });
  });
  adminRouter.patch('/shop/products/:id', express.json(), (req, res) => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(req.params.id));
    if (!p) return res.status(404).json({ message: 'Табылмады' });
    const f = pField(req.body || {}, p);
    db.prepare('UPDATE products SET kind = ?, title = ?, subtitle = ?, description = ?, price = ?, old_price = ?, days = ?, module_ids = ?, active = ? WHERE id = ?')
      .run(f.kind, f.title, f.subtitle, f.description, f.price, f.old_price, f.days, f.module_ids, f.active, p.id);
    res.json({ ok: true });
  });
  adminRouter.post('/shop/products/:id/move', express.json(), (req, res) => {
    const list = db.prepare('SELECT id FROM products ORDER BY pos, id').all().map((r) => r.id);
    const i = list.indexOf(Number(req.params.id)); const j = i + (Number(req.body?.dir) < 0 ? -1 : 1);
    if (i >= 0 && j >= 0 && j < list.length) { [list[i], list[j]] = [list[j], list[i]]; list.forEach((id, k) => db.prepare('UPDATE products SET pos = ? WHERE id = ?').run(k + 1, id)); }
    res.json({ ok: true });
  });
  adminRouter.delete('/shop/products/:id', (req, res) => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(req.params.id));
    if (!p) return res.json({ ok: true });
    if (db.prepare('SELECT COUNT(*) c FROM purchases WHERE product_id = ?').get(p.id).c) {
      db.prepare('UPDATE products SET active = 0 WHERE id = ?').run(p.id);
      return res.json({ ok: true, hidden: true });
    }
    for (const f of [p.cover, p.file_stored]) if (f) fs.rm(path.join(SHOP_DIR, path.basename(f)), { force: true }, () => {});
    db.prepare('DELETE FROM products WHERE id = ?').run(p.id);
    res.json({ ok: true });
  });
  adminRouter.put('/shop/products/:id/cover', (req, res) => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(req.params.id));
    if (!p) return res.status(404).json({ message: 'Табылмады' });
    saveUpload(req, res, SHOP_DIR, 15 * 1024 * 1024, (f) => {
      if (!/\.(jpe?g|png|webp)$/i.test(f.stored)) { fs.rm(path.join(SHOP_DIR, f.stored), { force: true }, () => {}); return res.status(400).json({ message: 'Тек JPG, PNG, WEBP.' }); }
      if (p.cover) fs.rm(path.join(SHOP_DIR, path.basename(p.cover)), { force: true }, () => {});
      db.prepare('UPDATE products SET cover = ? WHERE id = ?').run(f.stored, p.id);
      res.json({ ok: true });
    });
  });
  adminRouter.put('/shop/products/:id/file', (req, res) => {
    const p = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(req.params.id));
    if (!p) return res.status(404).json({ message: 'Табылмады' });
    saveUpload(req, res, SHOP_DIR, 500 * 1024 * 1024, (f) => {
      // Файл атауы /shop/img арқылы ашылмауы үшін кеңейтімсіз сақталады
      const hidden = f.stored.replace(/\.[^.]+$/, '') + '.bin';
      fs.renameSync(path.join(SHOP_DIR, f.stored), path.join(SHOP_DIR, hidden));
      if (p.file_stored) fs.rm(path.join(SHOP_DIR, path.basename(p.file_stored)), { force: true }, () => {});
      db.prepare('UPDATE products SET file_stored = ?, file_name = ?, file_size = ? WHERE id = ?').run(hidden, f.name, f.size, p.id);
      res.json({ ok: true });
    });
  });
  // Қолмен «Төленді» (мысалы, Kaspi аударымы)
  adminRouter.post('/shop/orders/:id/paid', (req, res) => {
    const o = fulfill(Number(req.params.id), 'manual');
    if (!o) return res.status(404).json({ message: 'Табылмады' });
    const creds = o.creds ? JSON.parse(o.creds) : null;
    res.json({ ok: true, creds });
  });
  adminRouter.post('/shop/orders/:id/cancel', (req, res) => {
    db.prepare("UPDATE orders SET status = 'canceled' WHERE id = ? AND status = 'new'").run(Number(req.params.id));
    res.json({ ok: true });
  });

  /* ------------------------------------------------ беттер */
  app.get(['/link', '/l'], (req, res) => res.sendFile(path.join(PUB, 'link.html')));
  app.get('/satyp-alu/:id', (req, res) => res.sendFile(path.join(PUB, 'buy.html')));
  app.get('/tolem/:token', (req, res) => res.sendFile(path.join(PUB, 'paid.html')));
  app.get('/oferta', (req, res) => res.sendFile(path.join(PUB, 'oferta.html')));

  return { shopModules };
};
