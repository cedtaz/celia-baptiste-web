'use strict';
/*
 * Serveur du site de mariage : fichiers statiques (public/) + API RSVP.
 * Aucune dépendance npm : utilise node:http et node:sqlite (Node ≥ 22.5).
 *
 *   POST /api/rsvp            crée une réponse        → 201 { id, token }
 *   PUT  /api/rsvp/:id        modifie sa réponse      (en-tête X-Edit-Token)
 *   GET  /api/rsvps           liste (JSON)            (Authorization: Bearer ADMIN_TOKEN)
 *   GET  /api/rsvps.csv       export CSV              (idem)
 *   GET  /api/health          sonde
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

// ——— Configuration (variables d'environnement, .env facultatif) ———
const ROOT = path.join(__dirname, '..');
try {
  for (const l of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
    const m = l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* pas de .env */ }

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const DB_PATH = process.env.DB_PATH || path.join(ROOT, 'data', 'rsvp.sqlite');
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const PUBLIC_DIR = path.join(ROOT, 'public');

// ——— Base de données ———
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS rsvp (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    email       TEXT,
    attending   INTEGER NOT NULL CHECK (attending IN (0, 1)),
    guests      INTEGER NOT NULL DEFAULT 0 CHECK (guests BETWEEN 0 AND 10),
    notes       TEXT,
    message     TEXT,
    edit_token  TEXT    NOT NULL,
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_rsvp_created ON rsvp (created_at);
`);
const insert = db.prepare(
  'INSERT INTO rsvp (name, email, attending, guests, notes, message, edit_token) VALUES (?,?,?,?,?,?,?)'
);
const update = db.prepare(
  `UPDATE rsvp SET name=?, email=?, attending=?, guests=?, notes=?, message=?,
   updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`
);
const byId = db.prepare('SELECT id, edit_token FROM rsvp WHERE id = ?');
const all = db.prepare(
  'SELECT id, name, email, attending, guests, notes, message, created_at, updated_at FROM rsvp ORDER BY created_at DESC, id DESC'
);

// ——— Utilitaires ———
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; " +
    "font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}
function json(res, status, obj) {
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
}

function clientIp(req) {
  if (TRUST_PROXY) {
    const x = req.headers['x-forwarded-for'];
    if (x) return String(x).split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'inconnu';
}

// Limitation de débit en mémoire : 20 écritures / heure / IP
const hits = new Map();
function limited(ip) {
  const now = Date.now(), win = 3600_000, max = 20;
  const arr = (hits.get(ip) || []).filter((t) => now - t < win);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < win)) hits.delete(k);
  return arr.length > max;
}

function readJson(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Requête trop volumineuse.'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(Object.assign(new Error('JSON invalide.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max) : '');

function validate(b) {
  if (!b || typeof b !== 'object') return { error: 'Données invalides.' };
  const name = clean(b.name, 120);
  const email = clean(b.email, 254);
  if (!name) return { error: 'Merci d’indiquer votre prénom et votre nom.' };
  if (email && !EMAIL_RE.test(email)) return { error: 'Cette adresse e-mail ne semble pas valide.' };
  if (typeof b.attending !== 'boolean') return { error: 'Merci d’indiquer si vous serez présent·e.' };
  let guests = 0;
  if (b.attending) {
    guests = Number(b.guests);
    if (!Number.isInteger(guests) || guests < 1 || guests > 10) return { error: 'Le nombre de personnes doit être compris entre 1 et 10.' };
  }
  return {
    value: {
      name, email: email || null, attending: b.attending ? 1 : 0, guests,
      notes: b.attending ? clean(b.notes, 500) || null : null,
      message: clean(b.message, 2000) || null
    }
  };
}

function authAdmin(req) {
  if (!ADMIN_TOKEN) return false;
  const h = String(req.headers.authorization || '');
  if (!h.startsWith('Bearer ')) return false;
  const a = crypto.createHash('sha256').update(h.slice(7)).digest();
  const b = crypto.createHash('sha256').update(ADMIN_TOKEN).digest();
  return crypto.timingSafeEqual(a, b);
}

function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise l'injection de formule
  return '"' + s.replace(/"/g, '""') + '"';
}

// ——— API ———
async function api(req, res, url) {
  const p = url.pathname;

  if (p === '/api/health' && req.method === 'GET') return json(res, 200, { ok: true });

  if (p === '/api/rsvp' && req.method === 'POST') {
    if (limited(clientIp(req))) return json(res, 429, { error: 'Trop de tentatives, merci de réessayer plus tard.' });
    const body = await readJson(req);
    if (body && typeof body.website === 'string' && body.website !== '') return json(res, 201, { id: 0, token: '' }); // anti-bot silencieux
    const v = validate(body);
    if (v.error) return json(res, 400, { error: v.error });
    const token = crypto.randomBytes(24).toString('base64url');
    const r = insert.run(v.value.name, v.value.email, v.value.attending, v.value.guests, v.value.notes, v.value.message, token);
    return json(res, 201, { id: Number(r.lastInsertRowid), token });
  }

  const m = p.match(/^\/api\/rsvp\/(\d+)$/);
  if (m && req.method === 'PUT') {
    if (limited(clientIp(req))) return json(res, 429, { error: 'Trop de tentatives, merci de réessayer plus tard.' });
    const row = byId.get(Number(m[1]));
    const given = String(req.headers['x-edit-token'] || '');
    const ok = row && given.length === row.edit_token.length &&
      crypto.timingSafeEqual(Buffer.from(given), Buffer.from(row.edit_token));
    if (!ok) return json(res, 404, { error: 'Réponse introuvable.' });
    const body = await readJson(req);
    const v = validate(body);
    if (v.error) return json(res, 400, { error: v.error });
    update.run(v.value.name, v.value.email, v.value.attending, v.value.guests, v.value.notes, v.value.message, row.id);
    return json(res, 200, { id: row.id });
  }

  if ((p === '/api/rsvps' || p === '/api/rsvps.csv') && req.method === 'GET') {
    if (!authAdmin(req)) return json(res, 401, { error: 'Non autorisé.' });
    const rows = all.all();
    if (p === '/api/rsvps') return json(res, 200, rows.map((r) => ({ ...r, attending: !!r.attending })));
    const head = ['id', 'nom', 'email', 'présent', 'personnes', 'notes', 'message', 'créé_le', 'modifié_le'];
    const lines = [head.map(csvCell).join(',')].concat(
      rows.map((r) => [r.id, r.name, r.email, r.attending ? 'oui' : 'non', r.guests, r.notes, r.message, r.created_at, r.updated_at].map(csvCell).join(','))
    );
    return send(res, 200, '﻿' + lines.join('\r\n'), {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="rsvp.csv"',
      'Cache-Control': 'no-store'
    });
  }

  return json(res, 404, { error: 'Introuvable.' });
}

// ——— Fichiers statiques ———
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8'
};

function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Méthode non autorisée', { Allow: 'GET, HEAD' });
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { return send(res, 400, 'Requête invalide'); }
  if (rel.includes('\0')) return send(res, 400, 'Requête invalide');
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Interdit');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Page introuvable', { 'Content-Type': 'text/plain; charset=utf-8' });
    const ext = path.extname(file).toLowerCase();
    const cache = ext === '.html' ? 'no-cache' : (rel.startsWith('/img/') ? 'public, max-age=2592000' : 'public, max-age=3600');
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cache
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

// ——— Serveur ———
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    api(req, res, url).catch((e) => {
      if (e && e.status) return json(res, e.status, { error: e.message });
      console.error(e);
      json(res, 500, { error: 'Erreur interne.' });
    });
  } else {
    serveStatic(req, res, url);
  }
});
server.requestTimeout = 15_000;
server.listen(PORT, HOST, () => {
  console.log(`Site : http://${HOST}:${PORT}  —  base : ${DB_PATH}`);
  if (!ADMIN_TOKEN) console.log('ADMIN_TOKEN non défini : la consultation des réponses (/api/rsvps) est désactivée.');
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(); db.close(); process.exit(0); });
