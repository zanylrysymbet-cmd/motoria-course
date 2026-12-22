'use strict';
// MOTORIA KIDS — жабық курс платформасы
// Іске қосу: npm install && npm start   (Node.js 22.13+ керек)

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const COURSE = require('./course');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const VIDEO_DIR = path.join(DATA_DIR, 'videos');
// Бір логин = бір құрылғы. Өшіру үшін: DEVICE_LOCK=0
const DEVICE_LOCK = process.env.DEVICE_LOCK !== '0';
const SECURE_COOKIES = process.env.SECURE_COOKIES === '1';
const MAX_UPLOAD = 8 * 1024 * 1024 * 1024; // 8 GB

fs.mkdirSync(VIDEO_DIR, { recursive: true });

/* ------------------------------------------------------------------ DB */
const db = new DatabaseSync(path.join(DATA_DIR, 'motoria.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  login TEXT UNIQUE NOT NULL COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  name TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'student',
  blocked INTEGER NOT NULL DEFAULT 0,
  device_id TEXT,
  device_info TEXT,
  access_until TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login TEXT,
  last_ip TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS modules (
  id INTEGER PRIMARY KEY,
  pos INTEGER NOT NULL,
  num TEXT NOT NULL,
  title TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lessons (
  id INTEGER PRIMARY KEY,
  module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  video_type TEXT NOT NULL DEFAULT 'none',
  video_ref TEXT,
  video_name TEXT,
  video_size INTEGER
);
CREATE TABLE IF NOT EXISTS progress (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  done_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, lesson_id)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  user_id INTEGER,
  kind TEXT NOT NULL,
  detail TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Модульді ашу/жабу бағаны (ескі базаларға қосылады; басында тек 1-модуль ашық)
if (!db.prepare('PRAGMA table_info(modules)').all().some((c) => c.name === 'is_open')) {
  db.exec('ALTER TABLE modules ADD COLUMN is_open INTEGER NOT NULL DEFAULT 0');
  db.exec('UPDATE modules SET is_open = 1 WHERE pos = (SELECT MIN(pos) FROM modules)');
}

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS user_modules (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, module_id)
);`);
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'modules_mode')) {
  db.exec("ALTER TABLE users ADD COLUMN modules_mode TEXT NOT NULL DEFAULT 'all'");
}
const getSetting = (k, d) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? d;
const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));

// Бағдарламаны бірінші рет толтыру
if (db.prepare('SELECT COUNT(*) c FROM modules').get().c === 0) {
  const insM = db.prepare('INSERT INTO modules (pos, num, title, is_open) VALUES (?, ?, ?, ?)');
  const insL = db.prepare('INSERT INTO lessons (module_id, pos, code, title) VALUES (?, ?, ?, ?)');
  COURSE.forEach((m, i) => {
    const { lastInsertRowid } = insM.run(i + 1, m.num, m.title, i === 0 ? 1 : 0);
    m.lessons.forEach(([code, title], j) => insL.run(lastInsertRowid, j + 1, code, title));
  });
}

/* ------------------------------------------------------------ helpers */
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function checkPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(pw, salt, 64);
  const known = Buffer.from(hash, 'hex');
  return known.length === test.length && crypto.timingSafeEqual(known, test);
}
function randomPassword(len = 8) {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (const b of crypto.randomBytes(len)) s += abc[b % abc.length];
  return s;
}
function logEvent(userId, kind, detail) {
  db.prepare('INSERT INTO events (user_id, kind, detail) VALUES (?, ?, ?)').run(userId ?? null, kind, detail ?? null);
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function setCookie(res, name, value, maxAgeSec) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAgeSec !== undefined) parts.push(`Max-Age=${maxAgeSec}`);
  if (SECURE_COOKIES) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [...[].concat(prev), parts.join('; ')]);
}
function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
}
function deviceLabel(ua = '') {
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Белгісіз';
  const br = /Edg\//.test(ua) ? 'Edge' : /YaBrowser/.test(ua) ? 'Yandex' : /OPR\//.test(ua) ? 'Opera'
    : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Браузер';
  return `${os} · ${br}`;
}
function publicUser(u) {
  return { id: u.id, login: u.login, name: u.name, phone: u.phone, role: u.role, access_until: u.access_until };
}

/* Модульге рұқсат:
   1) студентке «таңдалған модульдер» берілсе — тек солар, әйтпесе әкімші ашқан модульдер;
   2) «кезекпен ашу» қосулы болса — алдыңғы рұқсат етілген модульдің видеосы бар
      барлық сабағы көрілгенде ғана келесісі ашылады. */
function moduleAccess(user) {
  const mods = db.prepare('SELECT * FROM modules ORDER BY pos').all();
  const out = new Map();
  if (user.role === 'admin') { mods.forEach((m) => out.set(m.id, { open: true })); return out; }
  const picked = user.modules_mode === 'custom'
    ? new Set(db.prepare('SELECT module_id FROM user_modules WHERE user_id = ?').all(user.id).map((r) => r.module_id)) : null;
  const sequential = getSetting('sequential', '0') === '1';
  const done = new Set(db.prepare('SELECT lesson_id FROM progress WHERE user_id = ?').all(user.id).map((r) => r.lesson_id));
  const lessons = db.prepare("SELECT id, module_id FROM lessons WHERE video_type != 'none'").all();
  let prevComplete = true;
  for (const m of mods) {
    const allowed = picked ? picked.has(m.id) : !!m.is_open;
    if (!allowed) { out.set(m.id, { open: false, reason: 'closed' }); continue; }
    if (sequential && !prevComplete) { out.set(m.id, { open: false, reason: 'sequence' }); continue; }
    out.set(m.id, { open: true });
    prevComplete = lessons.filter((l) => l.module_id === m.id).every((l) => done.has(l.id));
  }
  return out;
}

// Алғашқы әкімші
if (!db.prepare("SELECT id FROM users WHERE role='admin'").get()) {
  const pw = process.env.ADMIN_PASSWORD || randomPassword(10);
  const login = process.env.ADMIN_LOGIN || 'admin';
  db.prepare("INSERT INTO users (login, pass_hash, name, role) VALUES (?, ?, 'Ақерке Жалғасқызы', 'admin')")
    .run(login, hashPassword(pw));
  const note = `Әкімші логині: ${login}\nӘкімші паролі: ${pw}\n(Кіргеннен кейін әкімші панелінде парольді ауыстырыңыз)\n`;
  fs.writeFileSync(path.join(DATA_DIR, 'ADMIN_PAROL.txt'), note);
  console.log('\n==============================\n' + note + '==============================\n');
}

/* ---------------------------------------------------------------- app */
const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Құрылғы идентификаторы — ұзақ мерзімді httpOnly cookie
  const c = parseCookies(req);
  req.cookies = c;
  if (!c.mk_did || !/^[a-f0-9]{32}$/.test(c.mk_did)) {
    c.mk_did = crypto.randomBytes(16).toString('hex');
    setCookie(res, 'mk_did', c.mk_did, 60 * 60 * 24 * 365 * 5);
  }
  req.deviceId = c.mk_did;
  next();
});

// Сессияны тексеру
function loadSession(req) {
  const token = req.cookies.mk_sid;
  if (!token) return { error: 'no_session' };
  const s = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!s) return { error: 'session_replaced' };
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(s.user_id);
  if (!u) return { error: 'no_session' };
  if (u.blocked) return { error: 'blocked' };
  if (u.role !== 'admin' && u.access_until && u.access_until < new Date().toISOString().slice(0, 10)) return { error: 'expired' };
  if (u.role !== 'admin' && DEVICE_LOCK && s.device_id !== req.deviceId) return { error: 'session_replaced' };
  db.prepare("UPDATE sessions SET last_seen = datetime('now') WHERE token = ?").run(token);
  return { user: u, session: s };
}
function requireUser(req, res, next) {
  const r = loadSession(req);
  if (r.error) return res.status(401).json({ error: r.error });
  req.user = r.user;
  next();
}
function requireAdmin(req, res, next) {
  requireUser(req, res, () => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'forbidden' });
    next();
  });
}

/* ------------------------------------------------------------- auth */
const attempts = new Map(); // ip -> {n, until}
app.post('/api/login', express.json(), (req, res) => {
  const ip = clientIp(req);
  const a = attempts.get(ip) || { n: 0, until: 0 };
  if (a.until > Date.now()) return res.status(429).json({ error: 'too_many', message: 'Тым көп әрекет. 10 минуттан кейін қайталаңыз.' });

  const login = String(req.body?.login || '').trim();
  const password = String(req.body?.password || '');
  const u = db.prepare('SELECT * FROM users WHERE login = ?').get(login);
  if (!u || !checkPassword(password, u.pass_hash)) {
    a.n += 1;
    if (a.n >= 8) { a.until = Date.now() + 10 * 60 * 1000; a.n = 0; }
    attempts.set(ip, a);
    return res.status(401).json({ error: 'bad_credentials', message: 'Логин немесе құпиясөз қате.' });
  }
  attempts.delete(ip);
  if (u.blocked) return res.status(403).json({ error: 'blocked', message: 'Аккаунтыңыз бұғатталған. Әкімшіге хабарласыңыз.' });
  if (u.role !== 'admin' && u.access_until && u.access_until < new Date().toISOString().slice(0, 10)) {
    return res.status(403).json({ error: 'expired', message: 'Курсқа кіру мерзімі аяқталған.' });
  }

  const ua = req.headers['user-agent'] || '';
  if (u.role !== 'admin' && DEVICE_LOCK) {
    if (u.device_id && u.device_id !== req.deviceId) {
      logEvent(u.id, 'login_denied_device', `${deviceLabel(ua)} · ${ip}`);
      return res.status(403).json({
        error: 'other_device',
        message: 'Бұл логин басқа құрылғыға тіркелген. Бір логинмен тек бір адам, бір құрылғыдан кіре алады. Құрылғыны ауыстыру үшін әкімшіге хабарласыңыз.',
      });
    }
    if (!u.device_id) {
      db.prepare('UPDATE users SET device_id = ?, device_info = ? WHERE id = ?').run(req.deviceId, deviceLabel(ua), u.id);
    }
  }

  // Бір уақытта тек бір сессия: ескі сессиялардың бәрі жабылады
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, device_id) VALUES (?, ?, ?)').run(token, u.id, req.deviceId);
  db.prepare("UPDATE users SET last_login = datetime('now'), last_ip = ? WHERE id = ?").run(ip, u.id);
  logEvent(u.id, 'login', `${deviceLabel(ua)} · ${ip}`);
  setCookie(res, 'mk_sid', token, 60 * 60 * 24 * 30);
  res.json({ user: publicUser(u) });
});

app.post('/api/logout', (req, res) => {
  if (req.cookies.mk_sid) db.prepare('DELETE FROM sessions WHERE token = ?').run(req.cookies.mk_sid);
  setCookie(res, 'mk_sid', '', 0);
  res.json({ ok: true });
});

app.get('/api/me', requireUser, (req, res) => res.json({ user: publicUser(req.user) }));

/* ----------------------------------------------------------- course */
function courseTree(userId, access) {
  const mods = db.prepare('SELECT * FROM modules ORDER BY pos').all();
  const lessons = db.prepare('SELECT * FROM lessons ORDER BY pos').all();
  const done = new Set(userId ? db.prepare('SELECT lesson_id FROM progress WHERE user_id = ?').all(userId).map((r) => r.lesson_id) : []);
  return mods.map((m) => ({
    id: m.id, num: m.num, title: m.title,
    ...(access ? { open: access.get(m.id)?.open ?? false, lock: access.get(m.id)?.reason || null } : {}),
    lessons: lessons.filter((l) => l.module_id === m.id).map((l) => ({
      id: l.id, code: l.code, title: l.title,
      ...(userId ? { has_video: l.video_type !== 'none', done: done.has(l.id) } : {}),
    })),
  }));
}

// Ашық бағдарлама (басты бетке)
app.get('/api/program', (req, res) => res.json({ modules: courseTree(null) }));

app.get('/api/course', requireUser, (req, res) => res.json({ modules: courseTree(req.user.id, moduleAccess(req.user)) }));

app.get('/api/lessons/:id', requireUser, (req, res) => {
  const l = db.prepare('SELECT * FROM lessons WHERE id = ?').get(Number(req.params.id));
  if (!l) return res.status(404).json({ error: 'not_found' });
  const m = db.prepare('SELECT * FROM modules WHERE id = ?').get(l.module_id);
  if (!moduleAccess(req.user).get(m.id)?.open) return res.status(403).json({ error: 'module_closed' });
  const done = !!db.prepare('SELECT 1 FROM progress WHERE user_id = ? AND lesson_id = ?').get(req.user.id, l.id);
  let video = null;
  if (l.video_type === 'file') video = { type: 'file', src: `/media/${l.id}?v=${l.video_size || 0}` };
  else if (l.video_type === 'embed') video = { type: 'embed', src: l.video_ref };
  res.json({
    lesson: { id: l.id, code: l.code, title: l.title, description: l.description, done },
    module: { id: m.id, num: m.num, title: m.title },
    video,
  });
});

app.post('/api/lessons/:id/done', requireUser, express.json(), (req, res) => {
  const id = Number(req.params.id);
  if (req.body?.done === false) db.prepare('DELETE FROM progress WHERE user_id = ? AND lesson_id = ?').run(req.user.id, id);
  else db.prepare('INSERT OR IGNORE INTO progress (user_id, lesson_id) VALUES (?, ?)').run(req.user.id, id);
  res.json({ ok: true });
});

app.post('/api/event', requireUser, express.json(), (req, res) => {
  const kind = String(req.body?.kind || '').slice(0, 40);
  if (['devtools', 'printscreen', 'capture_attempt'].includes(kind)) logEvent(req.user.id, kind, String(req.body?.detail || '').slice(0, 200));
  res.json({ ok: true });
});

// Видео ағыны — тек жүйеге кірген қолданушыға, сілтеме басқа браузерде ашылмайды
app.get('/media/:id', (req, res) => {
  const r = loadSession(req);
  if (r.error) return res.status(401).end();
  if (req.headers['sec-fetch-dest'] && !['video', 'empty'].includes(req.headers['sec-fetch-dest'])) return res.status(403).end();
  const l = db.prepare("SELECT * FROM lessons WHERE id = ? AND video_type = 'file'").get(Number(req.params.id));
  if (!l) return res.status(404).end();
  if (!moduleAccess(r.user).get(l.module_id)?.open) return res.status(403).end();
  const file = path.join(VIDEO_DIR, path.basename(l.video_ref));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', 'inline');
  res.sendFile(file, { acceptRanges: true, dotfiles: 'deny' }, (err) => { if (err && !res.headersSent) res.status(404).end(); });
});

/* ------------------------------------------------------------ admin */
const adminRouter = express.Router();
adminRouter.use(requireAdmin);

adminRouter.get('/users', (req, res) => {
  const rows = db.prepare(`
    SELECT u.*, (SELECT COUNT(*) FROM progress p WHERE p.user_id = u.id) AS done_count,
           (SELECT MAX(last_seen) FROM sessions s WHERE s.user_id = u.id) AS last_seen,
           (SELECT COUNT(*) FROM events e WHERE e.user_id = u.id AND e.kind = 'login_denied_device') AS denied_count
    FROM users u WHERE role = 'student' ORDER BY u.id DESC`).all();
  const total = db.prepare('SELECT COUNT(*) c FROM lessons').get().c;
  res.json({
    total_lessons: total,
    users: rows.map((u) => ({
      id: u.id, login: u.login, name: u.name, phone: u.phone, blocked: !!u.blocked,
      access_until: u.access_until, created_at: u.created_at, last_login: u.last_login, last_seen: u.last_seen,
      device_bound: !!u.device_id, device_info: u.device_info, done_count: u.done_count, denied_count: u.denied_count,
      modules_mode: u.modules_mode || 'all',
      module_ids: db.prepare('SELECT module_id FROM user_modules WHERE user_id = ?').all(u.id).map((r) => r.module_id),
    })),
  });
});

adminRouter.post('/users', express.json(), (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  let login = String(b.login || '').trim().toLowerCase();
  if (!login) {
    do { login = 'motoria' + crypto.randomInt(1000, 99999); } while (db.prepare('SELECT 1 FROM users WHERE login = ?').get(login));
  }
  if (!/^[a-z0-9._-]{3,40}$/.test(login)) return res.status(400).json({ message: 'Логин тек латын әріп, сан, . _ - (3–40 таңба) болуы керек.' });
  if (db.prepare('SELECT 1 FROM users WHERE login = ?').get(login)) return res.status(400).json({ message: 'Мұндай логин бар.' });
  const password = String(b.password || '').trim() || randomPassword(8);
  if (password.length < 6) return res.status(400).json({ message: 'Құпиясөз кемінде 6 таңба.' });
  const until = /^\d{4}-\d{2}-\d{2}$/.test(b.access_until || '') ? b.access_until : null;
  db.prepare('INSERT INTO users (login, pass_hash, name, phone, access_until) VALUES (?, ?, ?, ?, ?)')
    .run(login, hashPassword(password), name, String(b.phone || '').trim(), until);
  res.json({ login, password });
});

adminRouter.patch('/users/:id', express.json(), (req, res) => {
  const id = Number(req.params.id);
  const u = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'student'").get(id);
  if (!u) return res.status(404).json({ message: 'Табылмады' });
  const b = req.body || {};
  const out = {};
  if ('name' in b) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(b.name).trim(), id);
  if ('phone' in b) db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(String(b.phone).trim(), id);
  if ('access_until' in b) {
    const v = /^\d{4}-\d{2}-\d{2}$/.test(b.access_until || '') ? b.access_until : null;
    db.prepare('UPDATE users SET access_until = ? WHERE id = ?').run(v, id);
  }
  if ('blocked' in b) {
    db.prepare('UPDATE users SET blocked = ? WHERE id = ?').run(b.blocked ? 1 : 0, id);
    if (b.blocked) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  }
  if ('modules_mode' in b) {
    const mode = b.modules_mode === 'custom' ? 'custom' : 'all';
    db.prepare('UPDATE users SET modules_mode = ? WHERE id = ?').run(mode, id);
    db.prepare('DELETE FROM user_modules WHERE user_id = ?').run(id);
    if (mode === 'custom' && Array.isArray(b.module_ids)) {
      const ins = db.prepare('INSERT OR IGNORE INTO user_modules (user_id, module_id) SELECT ?, id FROM modules WHERE id = ?');
      b.module_ids.forEach((mid) => ins.run(id, Number(mid)));
    }
  }
  if (b.reset_device) {
    db.prepare('UPDATE users SET device_id = NULL, device_info = NULL WHERE id = ?').run(id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  }
  if (b.reset_password) {
    out.password = randomPassword(8);
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(out.password), id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    out.login = u.login;
  }
  res.json({ ok: true, ...out });
});

adminRouter.delete('/users/:id', (req, res) => {
  db.prepare("DELETE FROM users WHERE id = ? AND role = 'student'").run(Number(req.params.id));
  res.json({ ok: true });
});

adminRouter.get('/events', (req, res) => {
  res.json({
    events: db.prepare(`SELECT e.*, u.login, u.name FROM events e LEFT JOIN users u ON u.id = e.user_id
      WHERE e.kind != 'login' ORDER BY e.id DESC LIMIT 200`).all(),
  });
});

adminRouter.get('/lessons', (req, res) => {
  const mods = db.prepare('SELECT * FROM modules ORDER BY pos').all();
  const lessons = db.prepare('SELECT * FROM lessons ORDER BY pos').all();
  res.json({
    modules: mods.map((m) => ({
      ...m,
      lessons: lessons.filter((l) => l.module_id === m.id).map((l) => ({
        id: l.id, code: l.code, title: l.title, description: l.description,
        video_type: l.video_type, video_name: l.video_name, video_size: l.video_size,
        embed_url: l.video_type === 'embed' ? l.video_ref : '',
      })),
    })),
  });
});

adminRouter.patch('/modules/:id', express.json(), (req, res) => {
  const t = String(req.body?.title || '').trim();
  if (t) db.prepare('UPDATE modules SET title = ? WHERE id = ?').run(t, Number(req.params.id));
  if (typeof req.body?.is_open === 'boolean') db.prepare('UPDATE modules SET is_open = ? WHERE id = ?').run(req.body.is_open ? 1 : 0, Number(req.params.id));
  res.json({ ok: true });
});

adminRouter.post('/modules/:id/lessons', express.json(), (req, res) => {
  const mid = Number(req.params.id);
  const pos = (db.prepare('SELECT MAX(pos) p FROM lessons WHERE module_id = ?').get(mid).p || 0) + 1;
  const code = String(req.body?.code || '').trim() || '—';
  const title = String(req.body?.title || '').trim() || 'Жаңа тақырып';
  const r = db.prepare('INSERT INTO lessons (module_id, pos, code, title) VALUES (?, ?, ?, ?)').run(mid, pos, code, title);
  res.json({ id: Number(r.lastInsertRowid) });
});

function removeVideoFile(l) {
  if (l && l.video_type === 'file' && l.video_ref) {
    fs.rm(path.join(VIDEO_DIR, path.basename(l.video_ref)), { force: true }, () => {});
  }
}

adminRouter.patch('/lessons/:id', express.json(), (req, res) => {
  const id = Number(req.params.id);
  const l = db.prepare('SELECT * FROM lessons WHERE id = ?').get(id);
  if (!l) return res.status(404).json({ message: 'Табылмады' });
  const b = req.body || {};
  if ('title' in b) db.prepare('UPDATE lessons SET title = ? WHERE id = ?').run(String(b.title).trim(), id);
  if ('code' in b) db.prepare('UPDATE lessons SET code = ? WHERE id = ?').run(String(b.code).trim(), id);
  if ('description' in b) db.prepare('UPDATE lessons SET description = ? WHERE id = ?').run(String(b.description), id);
  if ('embed_url' in b) {
    const url = toEmbedUrl(String(b.embed_url || '').trim());
    if (url === false) return res.status(400).json({ message: 'Сілтеме https:// деп басталуы керек.' });
    if (url) {
      removeVideoFile(l);
      db.prepare("UPDATE lessons SET video_type = 'embed', video_ref = ?, video_name = NULL, video_size = NULL WHERE id = ?").run(url, id);
    } else if (l.video_type === 'embed') {
      db.prepare("UPDATE lessons SET video_type = 'none', video_ref = NULL WHERE id = ?").run(id);
    }
  }
  res.json({ ok: true });
});

adminRouter.delete('/lessons/:id', (req, res) => {
  const l = db.prepare('SELECT * FROM lessons WHERE id = ?').get(Number(req.params.id));
  removeVideoFile(l);
  db.prepare('DELETE FROM lessons WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// Kinescope / VdoCipher / басқа плеер сілтемесін embed-ке айналдыру
function toEmbedUrl(u) {
  if (!u) return '';
  if (!/^https:\/\//i.test(u)) return false;
  const k = u.match(/^https:\/\/kinescope\.io\/(?:embed\/)?([A-Za-z0-9]+)/);
  if (k) return `https://kinescope.io/embed/${k[1]}`;
  return u;
}

// Видео файлды жүктеу (тікелей ағынмен — үлкен файлдарға жарайды)
adminRouter.put('/lessons/:id/video', (req, res) => {
  const id = Number(req.params.id);
  const l = db.prepare('SELECT * FROM lessons WHERE id = ?').get(id);
  if (!l) return res.status(404).json({ message: 'Табылмады' });
  const orig = decodeURIComponent(String(req.headers['x-filename'] || 'video.mp4'));
  const ext = (path.extname(orig).toLowerCase().match(/^\.(mp4|webm|mov|m4v)$/) || ['.mp4'])[0];
  const fname = `${id}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  const tmp = path.join(VIDEO_DIR, fname + '.part');
  const out = fs.createWriteStream(tmp);
  let size = 0;
  let aborted = false;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_UPLOAD && !aborted) {
      aborted = true;
      out.destroy();
      fs.rm(tmp, { force: true }, () => {});
      res.status(413).json({ message: 'Файл тым үлкен (8 ГБ шегі).' });
      req.destroy();
    }
  });
  req.pipe(out);
  req.on('aborted', () => { aborted = true; out.destroy(); fs.rm(tmp, { force: true }, () => {}); });
  out.on('finish', () => {
    if (aborted) return;
    fs.renameSync(tmp, path.join(VIDEO_DIR, fname));
    removeVideoFile(l);
    db.prepare("UPDATE lessons SET video_type = 'file', video_ref = ?, video_name = ?, video_size = ? WHERE id = ?")
      .run(fname, orig.slice(0, 200), size, id);
    res.json({ ok: true, size });
  });
  out.on('error', () => { if (!res.headersSent) res.status(500).json({ message: 'Файлды сақтау мүмкін болмады.' }); });
});

adminRouter.delete('/lessons/:id/video', (req, res) => {
  const l = db.prepare('SELECT * FROM lessons WHERE id = ?').get(Number(req.params.id));
  removeVideoFile(l);
  db.prepare("UPDATE lessons SET video_type = 'none', video_ref = NULL, video_name = NULL, video_size = NULL WHERE id = ?").run(Number(req.params.id));
  res.json({ ok: true });
});

adminRouter.get('/settings', (req, res) => res.json({ sequential: getSetting('sequential', '0') === '1' }));
adminRouter.patch('/settings', express.json(), (req, res) => {
  if (typeof req.body?.sequential === 'boolean') setSetting('sequential', req.body.sequential ? '1' : '0');
  res.json({ ok: true });
});

adminRouter.post('/password', express.json(), (req, res) => {
  const { old_password, new_password } = req.body || {};
  if (!checkPassword(String(old_password || ''), req.user.pass_hash)) return res.status(400).json({ message: 'Ескі құпиясөз қате.' });
  if (String(new_password || '').length < 8) return res.status(400).json({ message: 'Жаңа құпиясөз кемінде 8 таңба.' });
  db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(String(new_password)), req.user.id);
  fs.rm(path.join(DATA_DIR, 'ADMIN_PAROL.txt'), { force: true }, () => {});
  res.json({ ok: true });
});

app.use('/api/admin', adminRouter);

/* ------------------------------------------------------------ pages */
const PUB = path.join(__dirname, 'public');
app.get('/kiru', (req, res) => res.sendFile(path.join(PUB, 'login.html')));
app.get('/kabinet', (req, res) => res.sendFile(path.join(PUB, 'cabinet.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(PUB, 'admin.html')));
app.use(express.static(PUB, { extensions: ['html'], maxAge: '1h' }));

app.listen(PORT, () => console.log(`MOTORIA KIDS курс сайты: http://localhost:${PORT}`));
