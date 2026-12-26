'use strict';
// MOTORIA KIDS — жабық курс платформасы
// Іске қосу: npm install && npm start   (Node.js 22.13+ керек)

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const COURSE = require('./course');
const { execFileSync } = require('child_process');
const dns = require('dns').promises;
const REPO_TARBALL = 'https://github.com/zanylrysymbet-cmd/motoria-course/archive/refs/heads/main.tar.gz';

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const VIDEO_DIR = path.join(DATA_DIR, 'videos');
// Бір логин = бір құрылғы. Өшіру үшін: DEVICE_LOCK=0
const DEVICE_LOCK = process.env.DEVICE_LOCK !== '0';
const SECURE_COOKIES = process.env.SECURE_COOKIES === '1';
const MAX_UPLOAD = 8 * 1024 * 1024 * 1024; // 8 GB

fs.mkdirSync(VIDEO_DIR, { recursive: true });
const FILES_DIR = path.join(DATA_DIR, 'files');      // сабақ материалдары
const HW_DIR = path.join(DATA_DIR, 'homework');      // студенттердің үй тапсырмасы файлдары
fs.mkdirSync(FILES_DIR, { recursive: true });
fs.mkdirSync(HW_DIR, { recursive: true });
const SITE_DIR = path.join(DATA_DIR, 'site');        // басты беттің фотолары
fs.mkdirSync(SITE_DIR, { recursive: true });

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
CREATE TABLE IF NOT EXISTS app_codes (code TEXT PRIMARY KEY, user_id INTEGER, device_id TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS user_modules (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, module_id)
);`);
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'modules_mode')) {
  db.exec("ALTER TABLE users ADD COLUMN modules_mode TEXT NOT NULL DEFAULT 'all'");
}
db.exec(`
CREATE TABLE IF NOT EXISTS lesson_files (
  id INTEGER PRIMARY KEY,
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  name TEXT NOT NULL, stored TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY,
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL, answer TEXT, answered_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS quiz_items (
  id INTEGER PRIMARY KEY,
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL, text TEXT NOT NULL, options TEXT NOT NULL, correct INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS quiz_results (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  score INTEGER NOT NULL, total INTEGER NOT NULL, answers TEXT, attempts INTEGER NOT NULL DEFAULT 1,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, lesson_id)
);
CREATE TABLE IF NOT EXISTS homework (
  id INTEGER PRIMARY KEY,
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT DEFAULT '', file_stored TEXT, file_name TEXT, file_size INTEGER,
  status TEXT NOT NULL DEFAULT 'sent', feedback TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), reviewed_at TEXT,
  UNIQUE (lesson_id, user_id)
);`);
if (!db.prepare('PRAGMA table_info(lessons)').all().some((c) => c.name === 'homework_task')) {
  db.exec("ALTER TABLE lessons ADD COLUMN homework_task TEXT NOT NULL DEFAULT ''");
}
// Бір тақырыптағы қосымша видеолар (2-бөлім, 3-бөлім…). 1-бөлім — lessons кестесіндегі негізгі видео.
db.exec(`CREATE TABLE IF NOT EXISTS lesson_videos (
  id INTEGER PRIMARY KEY,
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  ref TEXT NOT NULL,
  name TEXT,
  size INTEGER
);`);
if (!db.prepare('PRAGMA table_info(lessons)').all().some((c) => c.name === 'video_title')) {
  db.exec("ALTER TABLE lessons ADD COLUMN video_title TEXT NOT NULL DEFAULT ''");
}
const extraVideos = (lessonId) => db.prepare('SELECT * FROM lesson_videos WHERE lesson_id = ? ORDER BY pos, id').all(lessonId);
const lessonsWithExtras = () => new Set(db.prepare('SELECT DISTINCT lesson_id FROM lesson_videos').all().map((r) => r.lesson_id));
function lessonVideos(l) {
  const out = [];
  if (l.video_type === 'file') out.push({ type: 'file', title: l.video_title || '', src: `/media/${l.id}?v=${l.video_size || 0}` });
  else if (l.video_type === 'embed') out.push({ type: 'embed', title: l.video_title || '', src: l.video_ref });
  for (const v of extraVideos(l.id)) out.push({ type: 'file', title: v.title || '', src: `/media/p/${v.id}?v=${v.size || 0}` });
  return out;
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
let SHOP = { shopModules: () => new Set() };
function moduleAccess(user) {
  const mods = db.prepare('SELECT * FROM modules ORDER BY pos').all();
  const out = new Map();
  if (user.role === 'admin') { mods.forEach((m) => out.set(m.id, { open: true })); return out; }
  const picked = user.modules_mode === 'custom'
    ? new Set(db.prepare('SELECT module_id FROM user_modules WHERE user_id = ?').all(user.id).map((r) => r.module_id))
    : user.modules_mode === 'shop' ? SHOP.shopModules(user.id) : null;
  const sequential = getSetting('sequential', '0') === '1';
  const done = new Set(db.prepare('SELECT lesson_id FROM progress WHERE user_id = ?').all(user.id).map((r) => r.lesson_id));
  const lessons = db.prepare("SELECT id, module_id FROM lessons WHERE video_type != 'none' OR id IN (SELECT lesson_id FROM lesson_videos)").all();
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
  const extras = lessonsWithExtras();
  return mods.map((m) => ({
    id: m.id, num: m.num, title: m.title,
    ...(access ? { open: access.get(m.id)?.open ?? false, lock: access.get(m.id)?.reason || null } : {}),
    lessons: lessons.filter((l) => l.module_id === m.id).map((l) => ({
      id: l.id, code: l.code, title: l.title,
      ...(userId ? { has_video: l.video_type !== 'none' || extras.has(l.id), done: done.has(l.id) } : {}),
    })),
  }));
}

// Басты беттің әкімші өзгерткен мәтіндері мен фотолары
const LANDING_IMAGES = ['hero_photo', 'author_photo', 'babies'];
const getLanding = () => { try { return JSON.parse(getSetting('landing', '{}')); } catch { return {}; } };
app.get('/api/landing', (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.json(getLanding()); });
app.use('/site', express.static(SITE_DIR, { maxAge: '7d', dotfiles: 'deny' }));

// Ашық бағдарлама (басты бетке)
app.get('/api/program', (req, res) => res.json({ modules: courseTree(null) }));

app.get('/api/course', requireUser, (req, res) => res.json({ modules: courseTree(req.user.id, moduleAccess(req.user)) }));

app.get('/api/lessons/:id', requireUser, (req, res) => {
  const l = db.prepare('SELECT * FROM lessons WHERE id = ?').get(Number(req.params.id));
  if (!l) return res.status(404).json({ error: 'not_found' });
  const m = db.prepare('SELECT * FROM modules WHERE id = ?').get(l.module_id);
  if (!moduleAccess(req.user).get(m.id)?.open) return res.status(403).json({ error: 'module_closed' });
  const done = !!db.prepare('SELECT 1 FROM progress WHERE user_id = ? AND lesson_id = ?').get(req.user.id, l.id);
  const videos = lessonVideos(l);
  const video = videos[0] || null;
  const uid = req.user.id;
  const quizItems = db.prepare('SELECT id, text, options FROM quiz_items WHERE lesson_id = ? ORDER BY pos').all(l.id);
  const qr = db.prepare('SELECT score, total, answers, attempts, at FROM quiz_results WHERE user_id = ? AND lesson_id = ?').get(uid, l.id);
  const hw = db.prepare('SELECT text, file_name, file_size, status, feedback, created_at, reviewed_at FROM homework WHERE user_id = ? AND lesson_id = ?').get(uid, l.id);
  res.json({
    lesson: { id: l.id, code: l.code, title: l.title, description: l.description, done },
    module: { id: m.id, num: m.num, title: m.title },
    video,
    videos,
    materials: db.prepare('SELECT id, name, size FROM lesson_files WHERE lesson_id = ? ORDER BY id').all(l.id),
    quiz: quizItems.length ? {
      items: quizItems.map((q) => ({ id: q.id, text: q.text, options: JSON.parse(q.options) })),
      result: qr ? { ...qr, answers: JSON.parse(qr.answers || '[]'), correct: correctAnswers(l.id) } : null,
    } : null,
    homework: l.homework_task ? { task: l.homework_task, submission: hw || null } : null,
    questions: db.prepare('SELECT id, text, answer, answered_at, created_at FROM questions WHERE user_id = ? AND lesson_id = ? ORDER BY id').all(uid, l.id),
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

/* ------------------------------------- материалдар, тест, тапсырма, сұрақ */
const MAX_FILE = 200 * 1024 * 1024; // 200 МБ
function safeName(n) { return String(n || 'file').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 150) || 'file'; }
// Сұрау денесін (raw) файлға сақтау
function saveUpload(req, res, dir, max, done) {
  const orig = safeName(decodeURIComponent(String(req.headers['x-filename'] || 'file')));
  const ext = (path.extname(orig).toLowerCase().match(/^\.[a-z0-9]{1,8}$/) || [''])[0];
  const stored = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  const tmp = path.join(dir, stored + '.part');
  const out = fs.createWriteStream(tmp);
  let size = 0; let aborted = false;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > max && !aborted) {
      aborted = true; out.destroy(); fs.rm(tmp, { force: true }, () => {});
      res.status(413).json({ message: `Файл тым үлкен (${Math.round(max / 1048576)} МБ шегі).` });
      req.destroy();
    }
  });
  req.pipe(out);
  req.on('aborted', () => { aborted = true; out.destroy(); fs.rm(tmp, { force: true }, () => {}); });
  out.on('finish', () => {
    if (aborted) return;
    fs.renameSync(tmp, path.join(dir, stored));
    done({ stored, name: orig, size });
  });
  out.on('error', () => { if (!res.headersSent) res.status(500).json({ message: 'Файлды сақтау мүмкін болмады.' }); });
}
function sendDownload(res, file, name) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.sendFile(file, { dotfiles: 'deny' }, (err) => { if (err && !res.headersSent) res.status(404).end(); });
}
function correctAnswers(lessonId) {
  return db.prepare('SELECT correct FROM quiz_items WHERE lesson_id = ? ORDER BY pos').all(lessonId).map((r) => r.correct);
}
// Студент сабақты аша ала ма
function lessonForUser(req, res) {
  const l = db.prepare('SELECT * FROM lessons WHERE id = ?').get(Number(req.params.id));
  if (!l) { res.status(404).json({ message: 'Табылмады' }); return null; }
  if (!moduleAccess(req.user).get(l.module_id)?.open) { res.status(403).json({ message: 'Модуль жабық' }); return null; }
  return l;
}

// Материалды жүктеп алу
app.get('/files/:id', (req, res) => {
  const r = loadSession(req);
  if (r.error) return res.status(401).end();
  const f = db.prepare('SELECT f.*, l.module_id FROM lesson_files f JOIN lessons l ON l.id = f.lesson_id WHERE f.id = ?').get(Number(req.params.id));
  if (!f) return res.status(404).end();
  if (!moduleAccess(r.user).get(f.module_id)?.open) return res.status(403).end();
  sendDownload(res, path.join(FILES_DIR, path.basename(f.stored)), f.name);
});

// Сұрақ қою
app.post('/api/lessons/:id/questions', requireUser, express.json(), (req, res) => {
  const l = lessonForUser(req, res); if (!l) return;
  const text = String(req.body?.text || '').trim().slice(0, 4000);
  if (!text) return res.status(400).json({ message: 'Сұрақты жазыңыз.' });
  db.prepare('INSERT INTO questions (lesson_id, user_id, text) VALUES (?, ?, ?)').run(l.id, req.user.id, text);
  res.json({ ok: true });
});

// Тест тапсыру
app.post('/api/lessons/:id/quiz', requireUser, express.json(), (req, res) => {
  const l = lessonForUser(req, res); if (!l) return;
  const correct = correctAnswers(l.id);
  if (!correct.length) return res.status(400).json({ message: 'Бұл сабақта тест жоқ.' });
  const answers = (Array.isArray(req.body?.answers) ? req.body.answers : []).slice(0, correct.length).map((x) => (Number.isInteger(x) ? x : -1));
  const score = correct.filter((c, i) => answers[i] === c).length;
  db.prepare(`INSERT INTO quiz_results (user_id, lesson_id, score, total, answers) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, lesson_id) DO UPDATE SET score = excluded.score, total = excluded.total, answers = excluded.answers,
    attempts = attempts + 1, at = datetime('now')`).run(req.user.id, l.id, score, correct.length, JSON.stringify(answers));
  res.json({ score, total: correct.length, correct, answers });
});

// Үй тапсырмасы: мәтін
app.post('/api/lessons/:id/homework', requireUser, express.json(), (req, res) => {
  const l = lessonForUser(req, res); if (!l) return;
  if (!l.homework_task) return res.status(400).json({ message: 'Бұл сабақта тапсырма жоқ.' });
  const text = String(req.body?.text || '').slice(0, 20000);
  db.prepare(`INSERT INTO homework (lesson_id, user_id, text) VALUES (?, ?, ?)
    ON CONFLICT(lesson_id, user_id) DO UPDATE SET text = excluded.text, status = 'sent', created_at = datetime('now')`).run(l.id, req.user.id, text);
  res.json({ ok: true });
});
// Үй тапсырмасы: файл (50 МБ дейін)
app.put('/api/lessons/:id/homework/file', requireUser, (req, res) => {
  const l = lessonForUser(req, res); if (!l) return;
  if (!l.homework_task) return res.status(400).json({ message: 'Бұл сабақта тапсырма жоқ.' });
  saveUpload(req, res, HW_DIR, 50 * 1024 * 1024, (f) => {
    const old = db.prepare('SELECT file_stored FROM homework WHERE lesson_id = ? AND user_id = ?').get(l.id, req.user.id);
    if (old?.file_stored) fs.rm(path.join(HW_DIR, path.basename(old.file_stored)), { force: true }, () => {});
    db.prepare(`INSERT INTO homework (lesson_id, user_id, file_stored, file_name, file_size) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(lesson_id, user_id) DO UPDATE SET file_stored = excluded.file_stored, file_name = excluded.file_name,
      file_size = excluded.file_size, status = 'sent', created_at = datetime('now')`).run(l.id, req.user.id, f.stored, f.name, f.size);
    res.json({ ok: true });
  });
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

// Қосымша видеолардың ағыны (2-бөлім, 3-бөлім…) — дәл сондай қорғаныспен
app.get('/media/p/:id', (req, res) => {
  const r = loadSession(req);
  if (r.error) return res.status(401).end();
  if (req.headers['sec-fetch-dest'] && !['video', 'empty'].includes(req.headers['sec-fetch-dest'])) return res.status(403).end();
  const v = db.prepare('SELECT v.*, l.module_id FROM lesson_videos v JOIN lessons l ON l.id = v.lesson_id WHERE v.id = ?').get(Number(req.params.id));
  if (!v) return res.status(404).end();
  if (!moduleAccess(r.user).get(v.module_id)?.open) return res.status(403).end();
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', 'inline');
  res.sendFile(path.join(VIDEO_DIR, path.basename(v.ref)), { acceptRanges: true, dotfiles: 'deny' }, (err) => { if (err && !res.headersSent) res.status(404).end(); });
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
    const mode = ['custom', 'shop'].includes(b.modules_mode) ? b.modules_mode : 'all';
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
        video_type: l.video_type, video_name: l.video_name, video_size: l.video_size, video_title: l.video_title || '',
        parts: extraVideos(l.id).map((v) => ({ id: v.id, title: v.title, name: v.name, size: v.size })),
        embed_url: l.video_type === 'embed' ? l.video_ref : '',
        homework_task: l.homework_task || '',
        quiz_text: quizToText(l.id),
        files: db.prepare('SELECT id, name, size FROM lesson_files WHERE lesson_id = ? ORDER BY id').all(l.id),
      })),
    })),
  });
});

// Жаңа модуль (мысалы «Кіріспе») — басына немесе соңына
adminRouter.post('/modules', express.json(), (req, res) => {
  const atStart = req.body?.where === 'start';
  const title = String(req.body?.title || '').trim() || 'Жаңа модуль';
  const num = String(req.body?.num ?? '').trim().slice(0, 20);
  let pos;
  if (atStart) { db.exec('UPDATE modules SET pos = pos + 1'); pos = 1; }
  else pos = (db.prepare('SELECT MAX(pos) p FROM modules').get().p || 0) + 1;
  const r = db.prepare('INSERT INTO modules (pos, num, title, is_open) VALUES (?, ?, ?, ?)').run(pos, num, title, atStart ? 1 : 0);
  res.json({ id: Number(r.lastInsertRowid) });
});
adminRouter.delete('/modules/:id', (req, res) => {
  const id = Number(req.params.id);
  if (db.prepare('SELECT COUNT(*) c FROM lessons WHERE module_id = ?').get(id).c) return res.status(400).json({ message: 'Алдымен модульдегі тақырыптарды өшіріңіз.' });
  db.prepare('DELETE FROM user_modules WHERE module_id = ?').run(id);
  db.prepare('DELETE FROM modules WHERE id = ?').run(id);
  res.json({ ok: true });
});
// Ретін өзгерту: көршісімен орын ауыстыру
function swapPos(table, id, dir, scope) {
  const cur = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  if (!cur) return;
  const where = scope ? `AND ${scope} = ${Number(cur[scope])}` : '';
  const nb = db.prepare(`SELECT * FROM ${table} WHERE pos ${dir < 0 ? '<' : '>'} ? ${where} ORDER BY pos ${dir < 0 ? 'DESC' : 'ASC'} LIMIT 1`).get(cur.pos);
  if (!nb) return;
  db.prepare(`UPDATE ${table} SET pos = ? WHERE id = ?`).run(nb.pos, cur.id);
  db.prepare(`UPDATE ${table} SET pos = ? WHERE id = ?`).run(cur.pos, nb.id);
}
adminRouter.post('/modules/:id/move', express.json(), (req, res) => { swapPos('modules', Number(req.params.id), Number(req.body?.dir) || 1); res.json({ ok: true }); });
adminRouter.post('/lessons/:id/move', express.json(), (req, res) => { swapPos('lessons', Number(req.params.id), Number(req.body?.dir) || 1, 'module_id'); res.json({ ok: true }); });

adminRouter.patch('/modules/:id', express.json(), (req, res) => {
  if (typeof req.body?.num === 'string') db.prepare('UPDATE modules SET num = ? WHERE id = ?').run(req.body.num.trim().slice(0, 20), Number(req.params.id));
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
  if ('video_title' in b) db.prepare('UPDATE lessons SET video_title = ? WHERE id = ?').run(String(b.video_title).trim().slice(0, 200), id);
  if ('description' in b) db.prepare('UPDATE lessons SET description = ? WHERE id = ?').run(String(b.description), id);
  if ('homework_task' in b) db.prepare('UPDATE lessons SET homework_task = ? WHERE id = ?').run(String(b.homework_task).slice(0, 20000), id);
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
  if (l) for (const v of extraVideos(l.id)) fs.rm(path.join(VIDEO_DIR, path.basename(v.ref)), { force: true }, () => {});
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
function streamVideo(req, res, id, done) {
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
    done(fname, orig.slice(0, 200), size);
    res.json({ ok: true, size });
  });
  out.on('error', () => { if (!res.headersSent) res.status(500).json({ message: 'Файлды сақтау мүмкін болмады.' }); });
}
adminRouter.put('/lessons/:id/video', (req, res) => {
  const id = Number(req.params.id);
  const l = db.prepare('SELECT * FROM lessons WHERE id = ?').get(id);
  if (!l) return res.status(404).json({ message: 'Табылмады' });
  streamVideo(req, res, id, (fname, name, size) => {
    removeVideoFile(l);
    db.prepare("UPDATE lessons SET video_type = 'file', video_ref = ?, video_name = ?, video_size = ? WHERE id = ?").run(fname, name, size, id);
  });
});
// Келесі видео (2-бөлім, 3-бөлім…). Негізгі видео әлі жоқ болса — соны толтырады.
adminRouter.put('/lessons/:id/parts', (req, res) => {
  const id = Number(req.params.id);
  const l = db.prepare('SELECT * FROM lessons WHERE id = ?').get(id);
  if (!l) return res.status(404).json({ message: 'Табылмады' });
  const title = decodeURIComponent(String(req.headers['x-title'] || '')).trim().slice(0, 200);
  streamVideo(req, res, id, (fname, name, size) => {
    const cur = db.prepare('SELECT * FROM lessons WHERE id = ?').get(id);
    if (cur.video_type === 'none') {
      db.prepare("UPDATE lessons SET video_type = 'file', video_ref = ?, video_name = ?, video_size = ?, video_title = ? WHERE id = ?").run(fname, name, size, title, id);
    } else {
      const pos = (db.prepare('SELECT MAX(pos) p FROM lesson_videos WHERE lesson_id = ?').get(id).p || 0) + 1;
      db.prepare('INSERT INTO lesson_videos (lesson_id, pos, title, ref, name, size) VALUES (?, ?, ?, ?, ?, ?)').run(id, pos, title, fname, name, size);
    }
  });
});
adminRouter.patch('/parts/:id', express.json(), (req, res) => {
  db.prepare('UPDATE lesson_videos SET title = ? WHERE id = ?').run(String(req.body?.title || '').trim().slice(0, 200), Number(req.params.id));
  res.json({ ok: true });
});
adminRouter.post('/parts/:id/move', express.json(), (req, res) => { swapPos('lesson_videos', Number(req.params.id), Number(req.body?.dir) || 1, 'lesson_id'); res.json({ ok: true }); });
adminRouter.delete('/parts/:id', (req, res) => {
  const v = db.prepare('SELECT * FROM lesson_videos WHERE id = ?').get(Number(req.params.id));
  if (v) { fs.rm(path.join(VIDEO_DIR, path.basename(v.ref)), { force: true }, () => {}); db.prepare('DELETE FROM lesson_videos WHERE id = ?').run(v.id); }
  res.json({ ok: true });
});

adminRouter.delete('/lessons/:id/video', (req, res) => {
  const l = db.prepare('SELECT * FROM lessons WHERE id = ?').get(Number(req.params.id));
  removeVideoFile(l);
  const next = l ? extraVideos(l.id)[0] : null;
  if (next) {
    // 2-бөлім негізгі видеоға көтеріледі
    db.prepare("UPDATE lessons SET video_type = 'file', video_ref = ?, video_name = ?, video_size = ?, video_title = ? WHERE id = ?").run(next.ref, next.name, next.size, next.title, l.id);
    db.prepare('DELETE FROM lesson_videos WHERE id = ?').run(next.id);
  } else {
    db.prepare("UPDATE lessons SET video_type = 'none', video_ref = NULL, video_name = NULL, video_size = NULL, video_title = '' WHERE id = ?").run(Number(req.params.id));
  }
  res.json({ ok: true });
});

// Материалдар
adminRouter.put('/lessons/:id/files', (req, res) => {
  const id = Number(req.params.id);
  if (!db.prepare('SELECT 1 FROM lessons WHERE id = ?').get(id)) return res.status(404).json({ message: 'Табылмады' });
  saveUpload(req, res, FILES_DIR, MAX_FILE, (f) => {
    db.prepare('INSERT INTO lesson_files (lesson_id, name, stored, size) VALUES (?, ?, ?, ?)').run(id, f.name, f.stored, f.size);
    res.json({ ok: true });
  });
});
adminRouter.delete('/files/:id', (req, res) => {
  const f = db.prepare('SELECT * FROM lesson_files WHERE id = ?').get(Number(req.params.id));
  if (f) {
    fs.rm(path.join(FILES_DIR, path.basename(f.stored)), { force: true }, () => {});
    db.prepare('DELETE FROM lesson_files WHERE id = ?').run(f.id);
  }
  res.json({ ok: true });
});

// Тест: мәтін түрінде сақталады («+» дұрыс жауап, «-» қате жауап, сұрақтар арасы бос жол)
function parseQuiz(src) {
  const items = [];
  for (const block of String(src || '').replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').map((x) => x.trim()).filter(Boolean);
    if (!lines.length) continue;
    const q = lines[0];
    const opts = []; let correct = -1;
    for (const ln of lines.slice(1)) {
      const m = ln.match(/^([+\-*])\s*(.+)$/);
      if (!m) continue;
      if (m[1] !== '-' && correct === -1) correct = opts.length;
      opts.push(m[2]);
    }
    if (opts.length < 2) throw new Error(`«${q.slice(0, 60)}» сұрағында кемінде 2 жауап болуы керек (әр жауап «+» немесе «-» белгісімен басталады).`);
    if (correct === -1) throw new Error(`«${q.slice(0, 60)}» сұрағында дұрыс жауап «+» белгісімен белгіленбеген.`);
    items.push({ text: q, options: opts, correct });
  }
  return items;
}
function quizToText(lessonId) {
  return db.prepare('SELECT * FROM quiz_items WHERE lesson_id = ? ORDER BY pos').all(lessonId)
    .map((q) => [q.text, ...JSON.parse(q.options).map((o, i) => (i === q.correct ? '+ ' : '- ') + o)].join('\n')).join('\n\n');
}
adminRouter.put('/lessons/:id/quiz', express.json(), (req, res) => {
  const id = Number(req.params.id);
  let items;
  try { items = parseQuiz(req.body?.text); } catch (e) { return res.status(400).json({ message: e.message }); }
  db.prepare('DELETE FROM quiz_items WHERE lesson_id = ?').run(id);
  const ins = db.prepare('INSERT INTO quiz_items (lesson_id, pos, text, options, correct) VALUES (?, ?, ?, ?, ?)');
  items.forEach((q, i) => ins.run(id, i + 1, q.text, JSON.stringify(q.options), q.correct));
  db.prepare('DELETE FROM quiz_results WHERE lesson_id = ?').run(id);
  res.json({ ok: true, count: items.length });
});

// Сұрақтар, тапсырмалар, тест нәтижелері
const WHO = 'u.name AS name, u.login AS login, l.code AS code, l.title AS lesson_title';
adminRouter.get('/inbox', (req, res) => {
  res.json({
    questions: db.prepare(`SELECT q.*, ${WHO} FROM questions q JOIN users u ON u.id = q.user_id JOIN lessons l ON l.id = q.lesson_id
      ORDER BY (q.answer IS NOT NULL), q.id DESC LIMIT 500`).all(),
    homework: db.prepare(`SELECT h.id, h.lesson_id, h.text, h.file_name, h.file_size, h.status, h.feedback, h.created_at, h.reviewed_at, ${WHO}
      FROM homework h JOIN users u ON u.id = h.user_id JOIN lessons l ON l.id = h.lesson_id
      ORDER BY (h.status != 'sent'), h.created_at DESC LIMIT 500`).all(),
    quiz: db.prepare(`SELECT r.score, r.total, r.attempts, r.at, ${WHO} FROM quiz_results r JOIN users u ON u.id = r.user_id
      JOIN lessons l ON l.id = r.lesson_id ORDER BY r.at DESC LIMIT 500`).all(),
  });
});
adminRouter.post('/questions/:id/answer', express.json(), (req, res) => {
  const a = String(req.body?.answer || '').trim().slice(0, 8000);
  db.prepare("UPDATE questions SET answer = ?, answered_at = CASE WHEN ? = '' THEN NULL ELSE datetime('now') END WHERE id = ?")
    .run(a || null, a, Number(req.params.id));
  res.json({ ok: true });
});
adminRouter.delete('/questions/:id', (req, res) => {
  db.prepare('DELETE FROM questions WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});
adminRouter.patch('/homework/:id', express.json(), (req, res) => {
  const status = ['accepted', 'revise', 'sent'].includes(req.body?.status) ? req.body.status : 'sent';
  db.prepare("UPDATE homework SET status = ?, feedback = ?, reviewed_at = datetime('now') WHERE id = ?")
    .run(status, String(req.body?.feedback || '').slice(0, 8000), Number(req.params.id));
  res.json({ ok: true });
});
adminRouter.get('/homework/:id/file', (req, res) => {
  const h = db.prepare('SELECT * FROM homework WHERE id = ?').get(Number(req.params.id));
  if (!h?.file_stored) return res.status(404).end();
  sendDownload(res, path.join(HW_DIR, path.basename(h.file_stored)), h.file_name || 'file');
});

// Сайтты GitHub-тағы соңғы нұсқаға жаңарту (студенттер мен видеолар сақталады)
let updating = false;
adminRouter.post('/update', async (req, res) => {
  if (updating) return res.status(409).json({ message: 'Жаңарту жүріп жатыр.' });
  updating = true;
  const work = fs.mkdtempSync(path.join(DATA_DIR, 'upd-'));
  try {
    const r = await fetch(REPO_TARBALL);
    if (!r.ok) throw new Error('GitHub жауап бермеді (' + r.status + ')');
    fs.writeFileSync(path.join(work, 'src.tgz'), Buffer.from(await r.arrayBuffer()));
    execFileSync('tar', ['-xzf', 'src.tgz'], { cwd: work });
    const src = path.join(work, 'motoria-course-main');
    if (!fs.existsSync(path.join(src, 'server.js'))) throw new Error('Жүктелген архив дұрыс емес');
    const oldPkg = fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8');
    for (const name of fs.readdirSync(src)) {
      if (['node_modules', 'data', '.git'].includes(name)) continue;
      fs.cpSync(path.join(src, name), path.join(__dirname, name), { recursive: true, force: true });
    }
    if (fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8') !== oldPkg) {
      execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: __dirname, stdio: 'ignore', env: { ...process.env, HOME: DATA_DIR } });
    }
    res.json({ ok: true });
    // Сервис өзі қайта іске қосылады (systemd Restart=always)
    setTimeout(() => process.exit(0), 700);
  } catch (e) {
    updating = false;
    res.status(500).json({ message: 'Жаңарту сәтсіз: ' + e.message });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// Басты бетті өзгерту
adminRouter.put('/landing', express.json({ limit: '1mb' }), (req, res) => {
  const cur = getLanding();
  const out = {};
  for (const [k, v] of Object.entries(req.body || {})) {
    if (!/^[a-z0-9_]{1,40}$/.test(k)) continue;
    if (LANDING_IMAGES.includes(k)) { if (v === '' && cur[k]) fs.rm(path.join(SITE_DIR, path.basename(cur[k])), { force: true }, () => {}); else if (cur[k]) out[k] = cur[k]; continue; }
    const t = String(v ?? '').slice(0, 5000);
    if (t.trim()) out[k] = t;
  }
  setSetting('landing', JSON.stringify(out));
  res.json({ ok: true });
});
adminRouter.put('/landing/image/:key', (req, res) => {
  const key = req.params.key;
  if (!LANDING_IMAGES.includes(key)) return res.status(400).json({ message: 'Белгісіз фото' });
  const ext = path.extname(decodeURIComponent(String(req.headers['x-filename'] || ''))).toLowerCase();
  if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) return res.status(400).json({ message: 'Тек JPG, PNG немесе WEBP сурет.' });
  saveUpload(req, res, SITE_DIR, 15 * 1024 * 1024, (f) => {
    const cur = getLanding();
    if (cur[key]) fs.rm(path.join(SITE_DIR, path.basename(cur[key])), { force: true }, () => {});
    cur[key] = '/site/' + f.stored;
    setSetting('landing', JSON.stringify(cur));
    res.json({ ok: true, url: cur[key] });
  });
});

// HTTPS: доменді тексеріп, келесі қайта жүктелуде орнатушыға тапсырамыз
async function publicIp() {
  for (const u of ['https://api.ipify.org', 'https://ifconfig.me/ip']) {
    try { const r = await fetch(u, { signal: AbortSignal.timeout(6000) }); if (r.ok) return (await r.text()).trim(); } catch { /* келесісі */ }
  }
  return null;
}
adminRouter.get('/https', (req, res) => {
  const read = (f) => { try { return fs.readFileSync(path.join(DATA_DIR, f), 'utf8').trim(); } catch { return ''; } };
  res.json({
    domain: read('https-domain'),
    status: read('https-status'),
    pending: !fs.existsSync(path.join(DATA_DIR, '.installed')) && !!read('https-domain'),
    secure: req.headers['x-forwarded-proto'] === 'https',
  });
});
adminRouter.post('/https', express.json(), async (req, res) => {
  const domain = String(req.body?.domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) return res.status(400).json({ message: 'Доменді дұрыс жазыңыз, мысалы: motoriakids.kz' });
  let ips = [];
  try { ips = await dns.resolve4(domain); } catch { /* табылмады */ }
  const mine = await publicIp();
  if (!ips.length) return res.status(400).json({ message: `${domain} әлі ешқандай IP-ге бағытталмаған. ps.kz-те DNS бөліміне A-жазба қосыңыз${mine ? ' (мәні: ' + mine + ')' : ''} да, 1–2 сағаттан кейін қайталаңыз.` });
  if (mine && !ips.includes(mine) && !req.body?.force) {
    return res.status(400).json({ message: `${domain} қазір ${ips.join(', ')} адресіне бағытталған, ал бұл сервер — ${mine}. DNS-тегі A-жазбаны ${mine} деп түзетіңіз.` });
  }
  fs.writeFileSync(path.join(DATA_DIR, 'https-domain'), domain + '\n');
  fs.rmSync(path.join(DATA_DIR, 'https-status'), { force: true });
  // Белгі өшсе, сервер қайта жүктелгенде орнатушы қайта іске қосылып, сертификат алады
  fs.rmSync(path.join(DATA_DIR, '.installed'), { force: true });
  res.json({ ok: true, domain });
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

const PUB = path.join(__dirname, 'public');
// Дүкен: таплинк беті, өнімдер, тапсырыс, төлем
SHOP = require('./shop')({ app, adminRouter, db, DATA_DIR, hashPassword, randomPassword, saveUpload, requireUser, loadSession, getSetting, setSetting, logEvent, PUB });
app.use('/api/admin', adminRouter);

/* ------------------------------------------------------------ pages */
app.get('/kiru', (req, res) => res.sendFile(path.join(PUB, 'login.html')));
// Телефон экранындағы қосымша (PWA) Safari-дан бөлек cookie сақтайды.
// Сол телефонды «басқа құрылғы» деп санамау үшін, белгішеге құрылғы кодын береміз.
app.post('/api/app-code', requireUser, (req, res) => {
  let row = db.prepare('SELECT code FROM app_codes WHERE user_id = ? AND device_id = ?').get(req.user.id, req.deviceId);
  if (!row) {
    row = { code: crypto.randomBytes(12).toString('hex') };
    db.prepare('INSERT INTO app_codes (code, user_id, device_id) VALUES (?, ?, ?)').run(row.code, req.user.id, req.deviceId);
  }
  res.json({ code: row.code });
});
app.get('/kabinet', (req, res) => {
  const code = String(req.query.app || '');
  if (code) {
    const row = /^[a-f0-9]{24}$/.test(code) && db.prepare('SELECT * FROM app_codes WHERE code = ?').get(code);
    const u = row && db.prepare('SELECT device_id FROM users WHERE id = ?').get(row.user_id);
    // Код тек студент әлі сол телефонға байланған кезде ғана жұмыс істейді
    if (row && u && u.device_id === row.device_id && req.deviceId !== row.device_id) {
      setCookie(res, 'mk_did', row.device_id, 60 * 60 * 24 * 365 * 5);
    }
    return res.redirect('/kabinet');
  }
  res.sendFile(path.join(PUB, 'cabinet.html'));
});
// iOS кейде белгішені сайттың түбірінен іздейді
for (const f of ['/apple-touch-icon.png', '/apple-touch-icon-precomposed.png']) {
  app.get(f, (req, res) => res.sendFile(path.join(PUB, 'img', 'apple-touch-icon.png')));
}
app.get('/manifest.webmanifest', (req, res) => {
  res.type('application/manifest+json').json({
    name: 'MOTORIA KIDS', short_name: 'Motoria', display: 'standalone',
    background_color: '#fbf9fa', theme_color: '#fbf9fa', lang: 'kk',
    icons: [
      { src: '/img/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/img/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/img/icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  });
});
app.get('/admin', (req, res) => res.sendFile(path.join(PUB, 'admin.html')));
app.use(express.static(PUB, { extensions: ['html'], maxAge: '1h' }));

app.listen(PORT, () => console.log(`MOTORIA KIDS курс сайты: http://localhost:${PORT}`));
