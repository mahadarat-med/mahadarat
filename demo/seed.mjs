/* يجهّز بيانات العرض: ٣ حسابات + المحاضرات التجريبية المنشورة + طلب مرفوض.
   شغّله مرة واحدة:  node demo/seed.mjs  (بيستبدل demo/data/db.json) */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const DB_FILE = path.join(__dirname, 'data', 'db.json');

const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'lectures.json'), 'utf8'));
const subjectName = {};
data.subjects.forEach(s => { subjectName[s.id] = s.name; });

function makeUser(email, password, fullName, role) {
    const salt = crypto.randomBytes(16).toString('hex');
    return {
        id: crypto.randomUUID(),
        email,
        salt,
        password_hash: crypto.scryptSync(password, salt, 32).toString('hex'),
        full_name: fullName,
        role,
        created_at: new Date().toISOString()
    };
}

const admin = makeUser('admin@demo.test', 'demo1234', 'مشرف المكتبة', 'admin');
const sara = makeUser('sara@demo.test', 'demo1234', 'سارة عثمان', 'member');
const omar = makeUser('omar@demo.test', 'demo1234', 'عمر الطيب', 'member');

fs.rmSync(path.join(__dirname, 'uploads'), { recursive: true, force: true });
fs.mkdirSync(path.join(UPLOAD_DIR, 'seed'), { recursive: true });
fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });

const lectures = data.lectures.map((l, i) => {
    const ext = path.extname(l.file).slice(1);
    const storage_path = 'seed/' + l.id + '.' + ext;
    fs.copyFileSync(path.join(ROOT, l.file), path.join(UPLOAD_DIR, storage_path));
    return {
        id: crypto.randomUUID(),
        year: data.subjects.find(s => s.id === l.subject).year,
        subject: subjectName[l.subject],
        title: l.title,
        doctor: l.doctor,
        lecture_date: l.date,
        kind: l.type,
        storage_path,
        size_bytes: l.size,
        duration_seconds: l.duration,
        status: 'approved',
        submitted_by: admin.id,
        review_note: null,
        reviewed_by: admin.id,
        reviewed_at: new Date().toISOString(),
        created_at: new Date(Date.now() - (i + 1) * 3600 * 1000).toISOString(),
        updated_at: new Date().toISOString()
    };
});

// طلب مرفوض واحد، عشان تشوف شكل الرفض والسبب
const rejectedFile = 'seed/' + 'path2-01.pdf';
lectures.push({
    id: crypto.randomUUID(),
    year: 'y3',
    subject: 'الباثولوجي',
    title: 'ملزمة الباثولوجي — الفصل الرابع',
    doctor: 'د. أمل حسب الرسول',
    lecture_date: '2026-12-08',
    kind: 'pdf',
    storage_path: 'seed/path2-01.pdf',
    size_bytes: fs.statSync(path.join(UPLOAD_DIR, rejectedFile)).size,
    duration_seconds: null,
    status: 'rejected',
    submitted_by: omar.id,
    review_note: 'الملف ناقص: آخر صفحتين مش موجودين. ارفعه كامل ونعتمده.',
    reviewed_by: admin.id,
    reviewed_at: new Date().toISOString(),
    created_at: new Date(Date.now() - 7200 * 1000).toISOString(),
    updated_at: new Date().toISOString()
});

const db = { users: [admin, sara, omar], sessions: {}, lectures };
fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 1));

console.log('users:', db.users.map(u => u.email + ' (' + u.role + ')').join(', '));
console.log('lectures:', lectures.length, 'approved:', lectures.filter(l => l.status === 'approved').length);
