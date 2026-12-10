/* سيرفر عرض محلي — بيقلّد واجهة Supabase (Auth + REST + Storage) بالظبط،
   عشان تشوف التطبيق شغال بالكامل على جهازك قبل ما تعمل أي حساب.
   ده للعرض بس. النشر الحقيقي على Supabase، والقواعد الحقيقية في schema.sql.

   التشغيل:  node demo/server.mjs      بعدين افتح http://127.0.0.1:8899 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.PORT || 8899);
const BUCKET = 'lectures';

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/* ---------------- التخزين ---------------- */

let db = { users: [], sessions: {}, lectures: [] };
if (fs.existsSync(DB_FILE)) {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function saveDb() {
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 1));
}

function hashPassword(password, salt) {
    return crypto.scryptSync(password, salt, 32).toString('hex');
}

function newId() {
    return crypto.randomUUID();
}

function makeSession(userId) {
    const access = crypto.randomBytes(24).toString('hex');
    const refresh = crypto.randomBytes(24).toString('hex');
    db.sessions[access] = { user_id: userId, kind: 'access' };
    db.sessions[refresh] = { user_id: userId, kind: 'refresh' };
    saveDb();
    return { access_token: access, refresh_token: refresh, token_type: 'bearer', expires_in: 3600 };
}

function userById(id) {
    return db.users.find(u => u.id === id) || null;
}

function publicUser(user) {
    return {
        id: user.id,
        email: user.email,
        user_metadata: { full_name: user.full_name },
        created_at: user.created_at
    };
}

function authUser(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const session = token ? db.sessions[token] : null;
    if (!session || session.kind !== 'access') return null;
    return userById(session.user_id);
}

function isAdmin(user) {
    return !!(user && user.role === 'admin');
}

/* ---------------- أدوات HTTP ---------------- */

function json(res, status, body) {
    const text = JSON.stringify(body === undefined ? null : body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(text);
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        req.on('data', c => chunks.push(c));
        req.on('end', () => resolve(Buffer.concat(chunks)));
        req.on('error', reject);
    });
}

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.png': 'image/png',
    '.pdf': 'application/pdf',
    '.mp3': 'audio/mpeg',
    '.mp4': 'video/mp4',
    '.svg': 'image/svg+xml'
};

const FILE_MIME = { pdf: 'application/pdf', mp3: 'audio/mpeg', mp4: 'video/mp4' };

/* ---------------- المصادقة ---------------- */

function handleAuth(req, res, url) {
    return (async () => {
        if (url.pathname === '/auth/v1/signup' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)).toString() || '{}');
            const email = String(body.email || '').trim().toLowerCase();
            const password = String(body.password || '');
            const fullName = String((body.data && body.data.full_name) || '').trim();
            if (!email || password.length < 6) return json(res, 400, { message: 'البريد أو كلمة السر قصيرة' });
            if (db.users.some(u => u.email === email)) {
                return json(res, 400, { message: 'البريد ده متسجّل قبل كده' });
            }
            const salt = crypto.randomBytes(16).toString('hex');
            const user = {
                id: newId(),
                email,
                salt,
                password_hash: hashPassword(password, salt),
                full_name: fullName || email.split('@')[0],
                role: 'member',
                created_at: new Date().toISOString()
            };
            db.users.push(user);
            saveDb();
            const session = makeSession(user.id);
            return json(res, 200, { ...session, user: publicUser(user) });
        }

        if (url.pathname === '/auth/v1/token' && req.method === 'POST') {
            const grant = url.searchParams.get('grant_type');
            const body = JSON.parse((await readBody(req)).toString() || '{}');

            if (grant === 'password') {
                const email = String(body.email || '').trim().toLowerCase();
                const user = db.users.find(u => u.email === email);
                if (!user || hashPassword(String(body.password || ''), user.salt) !== user.password_hash) {
                    return json(res, 400, { message: 'البريد أو كلمة السر غلط' });
                }
                const session = makeSession(user.id);
                return json(res, 200, { ...session, user: publicUser(user) });
            }

            if (grant === 'refresh_token') {
                const session = db.sessions[body.refresh_token];
                if (!session) return json(res, 400, { message: 'الجلسة انتهت' });
                const user = userById(session.user_id);
                const next = makeSession(user.id);
                return json(res, 200, { ...next, user: publicUser(user) });
            }
            return json(res, 400, { message: 'grant_type مش مدعوم' });
        }

        if (url.pathname === '/auth/v1/user' && req.method === 'GET') {
            const user = authUser(req);
            if (!user) return json(res, 401, { message: 'مش مسجّل دخول' });
            return json(res, 200, publicUser(user));
        }

        if (url.pathname === '/auth/v1/logout') {
            const header = req.headers.authorization || '';
            const token = header.startsWith('Bearer ') ? header.slice(7) : '';
            delete db.sessions[token];
            saveDb();
            res.writeHead(204).end();
            return;
        }

        return json(res, 404, { message: 'not found' });
    })().catch(err => json(res, 500, { message: String(err.message || err) }));
}

/* ---------------- REST (زي PostgREST) ---------------- */

function matches(row, params) {
    for (const [key, raw] of params.entries()) {
        if (['select', 'order', 'limit', 'offset'].includes(key)) continue;
        const value = raw.startsWith('eq.') ? raw.slice(3) : raw;
        if (String(row[key]) !== String(value)) return false;
    }
    return true;
}

function handleRest(req, res, url) {
    return (async () => {
        const user = authUser(req);
        if (!user) return json(res, 401, { message: 'مش مسجّل دخول' });

        if (url.pathname === '/rest/v1/profiles' && req.method === 'GET') {
            const params = url.searchParams;
            let rows = db.users.map(u => ({ id: u.id, full_name: u.full_name, role: u.role }));
            rows = rows.filter(r => matches(r, params));
            if (!isAdmin(user)) rows = rows.filter(r => r.id === user.id);
            return json(res, 200, rows);
        }

        if (url.pathname === '/rest/v1/lectures') {
            const params = url.searchParams;

            if (req.method === 'GET') {
                let rows = db.lectures.slice();
                // نفس قواعد RLS: المنشور للكل، والطلب لصاحبه والأدمن بس
                rows = rows.filter(l => l.status === 'approved' || l.submitted_by === user.id || isAdmin(user));
                rows = rows.filter(l => matches(l, params));

                const order = params.get('order');
                if (order) {
                    const [field, dir] = order.split('.');
                    rows.sort((a, b) => {
                        const av = a[field] || '';
                        const bv = b[field] || '';
                        if (av === bv) return 0;
                        return (av > bv ? 1 : -1) * (dir === 'asc' ? 1 : -1);
                    });
                }
                const limit = Number(params.get('limit') || 0);
                if (limit) rows = rows.slice(0, limit);
                return json(res, 200, rows);
            }

            if (req.method === 'POST') {
                const body = JSON.parse((await readBody(req)).toString() || '{}');
                const row = {
                    id: newId(),
                    year: String(body.year || ''),
                    subject: String(body.subject || ''),
                    title: String(body.title || ''),
                    doctor: String(body.doctor || ''),
                    lecture_date: String(body.lecture_date || new Date().toISOString().slice(0, 10)),
                    kind: String(body.kind || 'pdf'),
                    storage_path: String(body.storage_path || ''),
                    size_bytes: Number(body.size_bytes || 0),
                    duration_seconds: body.duration_seconds || null,
                    // نفس قيد الـ insert policy: الطلب بحالته pending وباسم اللي بيرفع
                    status: 'pending',
                    submitted_by: user.id,
                    review_note: null,
                    reviewed_by: null,
                    reviewed_at: null,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                };
                db.lectures.push(row);
                saveDb();
                return json(res, 201, [row]);
            }

            if (req.method === 'PATCH') {
                if (!isAdmin(user)) return json(res, 403, { message: 'الموافقة للمشرف بس' });
                const id = (params.get('id') || '').replace(/^eq\./, '');
                const row = db.lectures.find(l => l.id === id);
                if (!row) return json(res, 404, { message: 'الطلب مش موجود' });
                const patch = JSON.parse((await readBody(req)).toString() || '{}');
                delete patch.id;
                delete patch.submitted_by;
                Object.assign(row, patch, { updated_at: new Date().toISOString() });
                saveDb();
                return json(res, 200, [row]);
            }
        }

        return json(res, 404, { message: 'not found' });
    })().catch(err => json(res, 500, { message: String(err.message || err) }));
}

/* ---------------- Storage ---------------- */

function canReadPath(user, objectPath) {
    if (isAdmin(user)) return true;
    if (objectPath.startsWith(user.id + '/')) return true;
    return db.lectures.some(l => l.storage_path === objectPath && l.status === 'approved');
}

function handleStorage(req, res, url) {
    return (async () => {
        const user = authUser(req);
        if (!user) return json(res, 401, { message: 'مش مسجّل دخول' });

        const prefix = `/storage/v1/object/`;
        if (!url.pathname.startsWith(prefix)) return json(res, 404, { message: 'not found' });
        let rest = decodeURIComponent(url.pathname.slice(prefix.length));
        const authenticated = rest.startsWith('authenticated/');
        if (authenticated) rest = rest.slice('authenticated/'.length);

        const bucketPrefix = BUCKET + '/';
        if (!rest.startsWith(bucketPrefix)) return json(res, 400, { message: 'باكت غلط' });
        const objectPath = rest.slice(bucketPrefix.length);
        const diskPath = path.join(UPLOAD_DIR, objectPath);

        if (!diskPath.startsWith(UPLOAD_DIR)) return json(res, 400, { message: 'مسار غلط' });

        if (req.method === 'POST' || req.method === 'PUT') {
            // نفس سياسة الرفع: كل واحد يرفع جوّا مجلده هو
            if (!objectPath.startsWith(user.id + '/')) {
                return json(res, 403, { message: 'تقدر ترفع في مجلدك بس' });
            }
            const body = await readBody(req);
            fs.mkdirSync(path.dirname(diskPath), { recursive: true });
            fs.writeFileSync(diskPath, body);
            return json(res, 200, { Key: objectPath });
        }

        if (req.method === 'GET') {
            if (!canReadPath(user, objectPath)) return json(res, 403, { message: 'مش مسموح تقرأ الملف ده' });
            if (!fs.existsSync(diskPath)) return json(res, 404, { message: 'الملف مش موجود' });
            const ext = path.extname(diskPath).slice(1).toLowerCase();
            const type = FILE_MIME[ext] || 'application/octet-stream';
            const stat = fs.statSync(diskPath);
            res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Cache-Control': 'no-store' });
            fs.createReadStream(diskPath).pipe(res);
            return;
        }

        return json(res, 405, { message: 'method' });
    })().catch(err => json(res, 500, { message: String(err.message || err) }));
}

/* ---------------- الملفات الثابتة ---------------- */

function serveStatic(req, res, url) {
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    if (rel.startsWith('/demo')) return json(res, 404, { message: 'not found' });
    const filePath = path.join(ROOT, rel);
    if (!filePath.startsWith(ROOT)) return json(res, 403, { message: 'forbidden' });
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404');
        return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=60' });
    fs.createReadStream(filePath).pipe(res);
}

/* ---------------- السيرفر ---------------- */

const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/auth/v1')) return handleAuth(req, res, url);
    if (url.pathname.startsWith('/rest/v1')) return handleRest(req, res, url);
    if (url.pathname.startsWith('/storage/v1')) return handleStorage(req, res, url);
    return serveStatic(req, res, url);
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`سيرفر العرض شغال على http://127.0.0.1:${PORT}`);
    console.log('مشرف: admin@demo.test / demo1234 · طالبة: sara@demo.test / demo1234');
});
