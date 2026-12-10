/* محاضرات كلية الطب — التطبيق (بدون أي مكتبة خارجية) */
(function () {
    'use strict';

    var CFG = window.APP_CONFIG || {};
    var TYPES = {
        pdf: { label: 'PDF', cls: 'pdf' },
        slides: { label: 'سلايدات', cls: 'slides' },
        audio: { label: 'صوت', cls: 'audio' },
        video: { label: 'فيديو', cls: 'video' }
    };
    var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    var FILES_CACHE = 'lecture-files-v2';
    var LIST_PREFIX = 'mt.list.';

    var state = {
        lectures: [],
        mine: [],
        queue: [],
        profiles: {},
        downloaded: new Set(),
        q: '',
        authMode: 'login',
        authError: '',
        authNotice: '',
        cachedList: false,
        byYear: {},
        bySubject: {}
    };

    var app = document.getElementById('app');
    var qInput = document.getElementById('q');
    var qClear = document.getElementById('q-clear');
    var sheet = document.getElementById('sheet');
    var sheetBody = document.getElementById('sheet-body');
    var toastEl = document.getElementById('toast');
    var tabsEl = document.getElementById('tabs');
    var topEl = document.getElementById('top');
    var searchbox = document.getElementById('searchbox');
    var installBtn = document.getElementById('install-btn');

    /* ------------------------- أدوات ------------------------- */

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function norm(s) {
        return String(s || '')
            .replace(/[\u064B-\u0652\u0670\u06D6-\u06ED]/g, '')
            .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
            .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
            .replace(/\s+/g, ' ').trim().toLowerCase();
    }

    function arNum(n) {
        return String(n).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[d]; });
    }

    function fmtDate(iso) {
        if (!iso) return '';
        var p = String(iso).slice(0, 10).split('-');
        if (p.length !== 3) return iso;
        return Number(p[2]) + ' ' + MONTHS[Number(p[1]) - 1] + ' ' + p[0];
    }

    function fmtSize(b) {
        if (!b) return '';
        if (b < 1024) return b + ' بايت';
        if (b < 1024 * 1024) return Math.round(b / 1024) + ' ك.ب';
        if (b < 1024 * 1024 * 1024) return (b / (1024 * 1024)).toFixed(b < 10 * 1024 * 1024 ? 1 : 0) + ' م.ب';
        return (b / (1024 * 1024 * 1024)).toFixed(1) + ' ج.ب';
    }

    function fmtDur(sec) {
        if (!sec) return '';
        var m = Math.round(sec / 60);
        if (m < 60) return m + ' دقيقة';
        return Math.floor(m / 60) + ' ساعة و' + (m % 60) + ' دقيقة';
    }

    function toast(msg) {
        toastEl.textContent = msg;
        toastEl.hidden = false;
        clearTimeout(toast._t);
        toast._t = setTimeout(function () { toastEl.hidden = true; }, 2800);
    }

    function uid() {
        if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
        return 'x' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    }

    function yearName(id) {
        var y = (CFG.YEARS || []).filter(function (item) { return item.id === id; })[0];
        return y ? y.name : id;
    }

    function subjectsOf(yearId) {
        return (CFG.SUBJECTS || []).filter(function (s) { return s.year === yearId; });
    }

    function keyFor(lecture) {
        return location.origin + '/__file/' + lecture.id;
    }

    function isDownloaded(lecture) {
        return state.downloaded.has(keyFor(lecture));
    }

    function statusBadge(lecture) {
        if (lecture.status === 'pending') return '<span class="chip pending">قيد المراجعة</span>';
        if (lecture.status === 'rejected') return '<span class="chip rejected">مرفوض</span>';
        return '';
    }

    /* ------------------------- التخزين المحلي ------------------------- */

    function cacheList(rows) {
        try {
            localStorage.setItem(LIST_PREFIX + (api.user ? api.user.id : 'anon'), JSON.stringify({
                at: Date.now(),
                rows: rows
            }));
        } catch (e) { /* مساحة ممتلئة أو تصفح خاص */ }
    }

    function readCachedList() {
        try {
            var raw = localStorage.getItem(LIST_PREFIX + (api.user ? api.user.id : 'anon'));
            if (!raw) return null;
            var parsed = JSON.parse(raw);
            return Array.isArray(parsed.rows) ? parsed.rows : null;
        } catch (e) { return null; }
    }

    async function refreshDownloaded() {
        if (!('caches' in window)) return;
        try {
            var cache = await caches.open(FILES_CACHE);
            var keys = await cache.keys();
            state.downloaded = new Set(keys.map(function (r) { return r.url; }));
        } catch (e) { /* التخزين مقفول */ }
    }

    async function saveFile(lecture, onProgress) {
        var blob = await api.downloadBlob(lecture.storage_path, onProgress);
        var cache = await caches.open(FILES_CACHE);
        await cache.put(keyFor(lecture), new Response(blob, {
            headers: { 'Content-Type': blob.type || 'application/octet-stream', 'Content-Length': String(blob.size) }
        }));
        state.downloaded.add(keyFor(lecture));
        return blob.size;
    }

    async function getBlob(lecture) {
        var cache = await caches.open(FILES_CACHE);
        var hit = await cache.match(keyFor(lecture));
        if (hit) return hit.blob();
        return api.downloadBlob(lecture.storage_path);
    }

    async function removeFile(lecture) {
        var cache = await caches.open(FILES_CACHE);
        await cache.delete(keyFor(lecture));
        state.downloaded.delete(keyFor(lecture));
    }

    async function clearAllFiles() {
        await caches.delete(FILES_CACHE);
        state.downloaded = new Set();
    }

    /* ------------------------- تحميل البيانات ------------------------- */

    function recompute() {
        state.byYear = {};
        state.bySubject = {};
        state.lectures.forEach(function (l) {
            state.byYear[l.year] = (state.byYear[l.year] || 0) + 1;
            var k = l.year + '|' + l.subject;
            state.bySubject[k] = (state.bySubject[k] || 0) + 1;
        });
    }

    async function loadAll() {
        state.cachedList = false;
        try {
            state.lectures = (await api.listApproved()) || [];
            cacheList(state.lectures);
        } catch (e) {
            var cached = readCachedList();
            state.lectures = cached || [];
            state.cachedList = !!cached;
        }
        try { state.mine = (await api.listMine()) || []; } catch (e) { state.mine = []; }
        if (api.isAdmin) {
            try { state.queue = (await api.listQueue()) || []; } catch (e) { state.queue = []; }
            try {
                var rows = (await api.listProfiles()) || [];
                state.profiles = {};
                rows.forEach(function (p) { state.profiles[p.id] = p.full_name || 'عضو'; });
            } catch (e) { state.profiles = {}; }
        } else {
            state.queue = [];
        }
        recompute();
        await refreshDownloaded();
    }

    /* ------------------------- شاشة الدخول ------------------------- */

    function viewAuth() {
        var signup = state.authMode === 'signup';
        var demoHint = api.mode === 'demo'
            ? '<div class="notice small"><span>وضع العرض المحلي: حساب المشرف admin@demo.test وكلمة السر demo1234، وحساب طالب sara@demo.test بنفس الكلمة.</span></div>'
            : '';
        return '<div class="auth">' +
            '<div class="auth-logo">' +
            '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M12 6.4C10.4 5 8.4 4.3 6.3 4.3c-.9 0-1.7.1-2.3.3v13.1c.6-.2 1.4-.3 2.3-.3 2.1 0 4.1.7 5.7 2.1"/>' +
            '<path d="M12 6.4c1.6-1.4 3.6-2.1 5.7-2.1.9 0 1.7.1 2.3.3v13.1c-.6-.2-1.4-.3-2.3-.3-2.1 0-4.1.7-5.7 2.1"/>' +
            '<path d="M12 6.4v13.1"/></svg></div>' +
            '<h1 class="page-title">محاضرات ' + esc(CFG.FACULTY_NAME || 'كلية الطب') + '</h1>' +
            '<p class="page-sub">مكتبة المحاضرات: أي عضو يضيف، والمنشور بيظهر بعد موافقة المشرف.</p>' +
            '<div class="seg">' +
            '<button class="seg-btn' + (signup ? '' : ' active') + '" data-auth-mode="login">دخول</button>' +
            '<button class="seg-btn' + (signup ? ' active' : '') + '" data-auth-mode="signup">حساب جديد</button>' +
            '</div>' +
            (signup ? '<div class="field"><label for="f-name">الاسم</label><input id="f-name" autocomplete="name" placeholder="اسمك الكامل"></div>' : '') +
            '<div class="field"><label for="f-email">البريد</label><input id="f-email" type="email" inputmode="email" autocomplete="email" dir="ltr" placeholder="name@example.com"></div>' +
            '<div class="field"><label for="f-pass">كلمة السر</label><input id="f-pass" type="password" autocomplete="current-password" dir="ltr" placeholder="••••••••"></div>' +
            (state.authError ? '<p class="form-error">' + esc(state.authError) + '</p>' : '') +
            (state.authNotice ? '<p class="form-ok">' + esc(state.authNotice) + '</p>' : '') +
            '<button class="btn primary block" data-auth-submit>' + (signup ? 'اعمل حساب' : 'دخول') + '</button>' +
            '<p class="muted small">المكتبة دي ' + esc(CFG.FACULTY_NAME || 'كلية الطب') + ' بس، والدخول بحساب الكلية.</p>' +
            demoHint +
            '</div>';
    }

    function viewUnconfigured() {
        return '<div class="auth">' +
            '<h1 class="page-title">التطبيق مش متظبّط</h1>' +
            '<p class="page-sub">لازم تحط رابط مشروع Supabase والمفتاح العام في ملف <b>config.js</b>، وتشغّل <b>schema.sql</b> في قاعدة البيانات. الخطوات كلها في ملف README.</p>' +
            '</div>';
    }

    /* ------------------------- الصفحات ------------------------- */

    function crumbs(items) {
        var out = '<div class="crumbs">';
        items.forEach(function (it, i) {
            if (i) out += '<span>/</span>';
            out += it.href ? '<a href="' + it.href + '">' + esc(it.label) + '</a>' : '<span>' + esc(it.label) + '</span>';
        });
        return out + '</div>';
    }

    function lectureRow(lecture, opts) {
        var t = TYPES[lecture.kind] || TYPES.pdf;
        var withSubject = opts && opts.subject;
        var meta = [fmtDate(lecture.lecture_date), withSubject ? lecture.subject : '', lecture.doctor,
            fmtSize(lecture.size_bytes), fmtDur(lecture.duration_seconds)].filter(Boolean).join(' · ');
        var action = (opts && opts.action === 'review')
            ? '<span class="state">' + (lecture.status === 'pending' ? 'بانتظار المراجعة' : '') + '</span>'
            : (isDownloaded(lecture) ? '<span class="state" aria-label="محفوظة">✓ محفوظة</span>' : '');
        return '<button class="row" data-lecture="' + esc(lecture.id) + '">' +
            '<span class="badge ' + t.cls + '">' + t.label + '</span>' +
            '<span class="t"><b>' + esc(lecture.title) + '</b><small>' + esc(meta) + '</small>' +
            statusBadge(lecture) + '</span>' + action + '</button>';
    }

    function yearCard(y) {
        var count = state.byYear[y.id] || 0;
        var subs = subjectsOf(y.id).length;
        var num = (CFG.YEARS || []).map(function (x) { return x.id; }).indexOf(y.id) + 1;
        return '<a class="year-card" href="#/y/' + y.id + '">' +
            '<span class="year-num">' + arNum(num) + '</span>' +
            '<span class="t"><b>' + esc(y.name) + '</b><small>' + subs + ' مواد · ' + count + ' محاضرة</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    function offlineNote() {
        if (!state.cachedList) return '';
        return '<div class="notice small"><span>مش شغال على الشبكة، فبنعرض آخر نسخة محفوظة من القائمة.</span></div>';
    }

    function viewHome() {
        var name = (api.user && (api.user.profile ? api.user.profile.full_name : api.user.user_metadata && api.user.user_metadata.full_name)) || '';
        var first = name.split(' ')[0] || '';
        var latest = state.lectures.slice(0, 6).map(function (l) { return lectureRow(l, { subject: true }); }).join('');
        var queueCard = (api.isAdmin && state.queue.length)
            ? '<a class="alert-card" href="#/review"><b>' + state.queue.length + ' محاضرة بتنتظر موافقتك</b><small>افتح المراجعة، شوف الملف، وبعدين اعتمد أو ارفض.</small></a>'
            : '';
        var mineCard = (!api.isAdmin && state.mine.filter(function (l) { return l.status === 'pending'; }).length)
            ? '<a class="alert-card soft" href="#/mine"><b>عندك طلبات قيد المراجعة</b><small>بتظهر للناس بعد موافقة المشرف بس.</small></a>'
            : '';
        return (api.mode === 'demo' ? '<div class="notice small"><span>وضع العرض المحلي: البيانات على جهازك، مافيش سيرفر ولا حساب حقيقي.</span></div>' : '') +
            offlineNote() +
            '<h1 class="page-title">' + (first ? 'أهلاً ' + esc(first) : 'المكتبة') + '</h1>' +
            '<p class="page-sub">' + state.lectures.length + ' محاضرة منشورة · ' + (CFG.SUBJECTS || []).length + ' مادة</p>' +
            queueCard + mineCard +
            '<div class="btn-row" style="margin:0 0 18px"><a class="btn primary block" href="#/add">أضف محاضرة للمكتبة</a></div>' +
            '<div class="section"><div class="section-head"><h2>السنين</h2></div><div class="grid">' +
            (CFG.YEARS || []).map(yearCard).join('') + '</div></div>' +
            (latest ? '<div class="section"><div class="section-head"><h2>أحدث المحاضرات</h2><a class="more" href="#/browse">الكل</a></div><div class="list">' + latest + '</div></div>' : '');
    }

    function viewBrowse() {
        var body = (CFG.YEARS || []).map(function (y) {
            var subs = subjectsOf(y.id).map(function (s) {
                var n = state.bySubject[y.id + '|' + s.name] || 0;
                return '<a class="subject-card" href="#/s/' + y.id + '/' + encodeURIComponent(s.name) + '">' +
                    '<span class="t"><b>' + esc(s.name) + '</b><small>' + n + ' محاضرة</small></span>' +
                    '<span class="count">' + n + '</span></a>';
            }).join('');
            return '<div class="section"><div class="section-head"><h2>' + esc(y.name) + '</h2>' +
                '<a class="more" href="#/y/' + y.id + '">المحاضرات</a></div><div class="grid">' + subs + '</div></div>';
        }).join('');
        return offlineNote() + '<h1 class="page-title">المواد بالسنة</h1><p class="page-sub">اختار سنتك، بعدين المادة.</p>' + body;
    }

    function viewYear(id) {
        var y = (CFG.YEARS || []).filter(function (item) { return item.id === id; })[0];
        if (!y) return notFound();
        var subs = subjectsOf(id).map(function (s) {
            var n = state.bySubject[id + '|' + s.name] || 0;
            return '<a class="subject-card" href="#/s/' + id + '/' + encodeURIComponent(s.name) + '">' +
                '<span class="t"><b>' + esc(s.name) + '</b><small>' + n + ' محاضرة</small></span>' +
                '<span class="count">' + n + '</span></a>';
        }).join('');
        return crumbs([{ label: 'السنين', href: '#/browse' }, { label: y.name }]) +
            '<h1 class="page-title">' + esc(y.name) + '</h1>' +
            '<p class="page-sub">' + subjectsOf(id).length + ' مواد</p><div class="grid">' + subs + '</div>';
    }

    function viewSubject(yearId, subject) {
        var list = state.lectures.filter(function (l) { return l.year === yearId && l.subject === subject; });
        return crumbs([
            { label: 'السنين', href: '#/browse' },
            { label: yearName(yearId), href: '#/y/' + yearId },
            { label: subject }
        ]) +
            '<h1 class="page-title">' + esc(subject) + '</h1>' +
            '<p class="page-sub">' + esc(yearName(yearId)) + ' · ' + list.length + ' محاضرة</p>' +
            (list.length
                ? '<div class="list">' + list.map(function (l) { return lectureRow(l); }).join('') + '</div>'
                : '<div class="empty"><b>ما في محاضرات منشورة للمادة دي لسع</b>لو عندك محاضرة، ضيفها وهيظهر بعد موافقة المشرف.</div>');
    }

    function viewAdd() {
        var years = (CFG.YEARS || []).map(function (y) {
            return '<option value="' + y.id + '">' + esc(y.name) + '</option>';
        }).join('');
        return '<h1 class="page-title">أضف محاضرة</h1>' +
            '<p class="page-sub">طلبك بيروح للمشرف. ما بيظهرش لحد غير بعد الموافقة.</p>' +
            '<div class="card">' +
            '<div class="field"><label for="a-year">السنة</label><select id="a-year">' + years + '</select></div>' +
            '<div class="field"><label for="a-subject">المادة</label><select id="a-subject"></select></div>' +
            '<div class="field"><label for="a-title">عنوان المحاضرة</label><input id="a-title" placeholder="مثال: الالتهاب: الأنواع والمراحل"></div>' +
            '<div class="field"><label for="a-doctor">اسم الدكتور</label><input id="a-doctor" placeholder="د. ..."></div>' +
            '<div class="row2">' +
            '<div class="field"><label for="a-date">التاريخ</label><input id="a-date" type="date"></div>' +
            '<div class="field"><label for="a-kind">النوع</label><select id="a-kind">' +
            '<option value="pdf">PDF / ملزمة</option><option value="slides">سلايدات</option>' +
            '<option value="audio">تسجيل صوتي</option><option value="video">فيديو</option></select></div>' +
            '</div>' +
            '<div class="field"><label for="a-file">الملف</label><input id="a-file" type="file" accept=".pdf,.mp3,.m4a,.mp4,.ppt,.pptx,.doc,.docx">' +
            '<p class="hintline" id="a-file-hint">أقصى حجم ' + (CFG.MAX_UPLOAD_MB || 50) + ' م.ب. الملازم والسلايدات تتصرّد PDF.</p></div>' +
            '<p class="form-error" id="a-error" hidden></p>' +
            '<button class="btn primary block" data-submit-lecture>أرسل للمراجعة</button>' +
            '<p class="hintline" id="a-progress"></p>' +
            '</div>' +
            '<p class="muted small">لو الملف ملك دكتور، لازم تكون خدت إذنه قبل ما ترفعه.</p>';
    }

    function viewMine() {
        var list = state.mine.slice();
        var body = list.length
            ? list.map(function (l) {
                return '<button class="row" data-lecture="' + esc(l.id) + '">' +
                    '<span class="badge ' + (TYPES[l.kind] || TYPES.pdf).cls + '">' + (TYPES[l.kind] || TYPES.pdf).label + '</span>' +
                    '<span class="t"><b>' + esc(l.title) + '</b><small>' + esc([l.subject, l.doctor, fmtDate(l.lecture_date)].filter(Boolean).join(' · ')) + '</small>' +
                    statusBadge(l) +
                    (l.status === 'rejected' && l.review_note ? '<small class="reject-note">سبب الرفض: ' + esc(l.review_note) + '</small>' : '') +
                    '</span></button>';
            }).join('')
            : '<div class="empty"><b>ما أرسلت شي لسع</b>اضغط «أضف» وارفع أول محاضرة.</div>';
        return '<h1 class="page-title">طلباتي</h1>' +
            '<p class="page-sub">كل اللي أرسلته وحالته. المرفوض بيظهر لك إنت والمشرف بس.</p>' +
            '<div class="list">' + body + '</div>';
    }

    function viewReview() {
        var list = state.queue;
        var body = list.length
            ? list.map(function (l) {
                var who = state.profiles[l.submitted_by] || 'عضو';
                return '<button class="row" data-review="' + esc(l.id) + '">' +
                    '<span class="badge ' + (TYPES[l.kind] || TYPES.pdf).cls + '">' + (TYPES[l.kind] || TYPES.pdf).label + '</span>' +
                    '<span class="t"><b>' + esc(l.title) + '</b><small>' + esc([l.subject, l.doctor, fmtDate(l.lecture_date)].filter(Boolean).join(' · ')) + '</small>' +
                    '<small>أضافها: ' + esc(who) + '</small></span></button>';
            }).join('')
            : '<div class="empty"><b>ما في طلبات بتنتظر</b>أول ما حد يرفع محاضرة بتظهر هنا.</div>';
        return '<h1 class="page-title">المراجعة</h1>' +
            '<p class="page-sub">' + list.length + ' طلب بانتظار قرارك. الملفات دي مش ظاهرة لحد لحد ما تعتمدها.</p>' +
            '<div class="list">' + body + '</div>';
    }

    function viewDownloads() {
        var saved = state.lectures.filter(isDownloaded).concat(state.mine.filter(isDownloaded));
        var seen = {};
        saved = saved.filter(function (l) { if (seen[l.id]) return false; seen[l.id] = 1; return true; });
        var total = saved.reduce(function (a, l) { return a + (Number(l.size_bytes) || 0); }, 0);
        var body = saved.length
            ? '<div class="list">' + saved.map(function (l) { return lectureRow(l, { subject: true }); }).join('') + '</div>' +
              '<div class="btn-row"><button class="btn danger block" data-clear-all>احذف كل التحميلات</button></div>'
            : '<div class="empty"><b>ما حمّلت شي لسع</b>افتح أي محاضرة واضغط «حمّل»، والملف بيفضل معاك بدون إنترنت.</div>';
        return '<h1 class="page-title">التحميلات</h1>' +
            '<p class="page-sub">المحاضرات المحفوظة على الجهاز، تشتغل بدون إنترنت.</p>' +
            '<div class="storage"><b>' + saved.length + ' محاضرة · ' + fmtSize(total) + '</b>' +
            '<small id="quota-line">بنحسب مساحة الجهاز…</small><div class="bar"><i id="quota-bar" style="width:0%"></i></div></div>' +
            body;
    }

    function viewAccount() {
        var profile = api.user && api.user.profile;
        var name = (profile && profile.full_name) || 'عضو';
        var role = api.isAdmin ? 'مشرف المكتبة' : 'عضو';
        var pending = state.mine.filter(function (l) { return l.status === 'pending'; }).length;
        return '<h1 class="page-title">حسابي</h1>' +
            '<div class="card"><h3>' + esc(name) + '</h3>' +
            '<p class="muted">' + esc((api.user && api.user.email) || '') + ' · ' + role + '</p>' +
            (api.mode === 'demo' ? '<p class="muted small">وضع العرض المحلي</p>' : '') +
            '</div>' +
            '<div class="grid">' +
            '<a class="year-card" href="#/mine"><span class="t"><b>طلباتي</b><small>' + state.mine.length + ' طلب · ' + pending + ' قيد المراجعة</small></span><span class="chev">›</span></a>' +
            '<a class="year-card" href="#/downloads"><span class="t"><b>التحميلات</b><small>' + state.downloaded.size + ' ملف محفوظ على الجهاز</small></span><span class="chev">›</span></a>' +
            (api.isAdmin ? '<a class="year-card" href="#/review"><span class="t"><b>المراجعة</b><small>' + state.queue.length + ' طلب بانتظارك</small></span><span class="chev">›</span></a>' : '') +
            '<a class="year-card" href="#/about"><span class="t"><b>عن المكتبة والحقوق</b><small>الإذن، النشر، وطلب الإزالة</small></span><span class="chev">›</span></a>' +
            '</div>' +
            '<div class="btn-row"><button class="btn block" data-install>تثبيت التطبيق على الشاشة</button></div>' +
            '<div class="btn-row"><button class="btn danger block" data-sign-out>تسجيل خروج</button></div>';
    }

    function viewAbout() {
        var contact = CFG.CONTACT_EMAIL || '';
        return '<h1 class="page-title">عن المكتبة</h1>' +
            '<p class="page-sub">' + esc(CFG.FACULTY_NAME || 'كلية الطب') + '</p>' +
            '<div class="card"><h3>إيه دي؟</h3>' +
            '<p>مكتبة محاضرات لكلية الطب: سلايدات وملازم وتسجيلات، أي عضو يقدر يضيف، والمشرف بيراجع قبل النشر. كل محاضرة مكتوب عليها اسم الدكتور وتاريخها.</p>' +
            '<p>بعد ما تحمّل المحاضرة مرة، بتفتحها بدون إنترنت.</p></div>' +
            '<div class="card"><h3>الحقوق والإزالة</h3>' +
            '<p>السلايدات والتسجيلات ملك الدكتور اللي عملها، وأحياناً ملك الكلية. اللي بيرفع محاضرة لازم يكون خد إذن صاحبها، واسم الدكتور بيظهر معاها دايماً.</p>' +
            '<p>لو انت الدكتور وطلبت إننا نشيل محاضرة، بنشيلها في نفس اليوم.</p>' +
            (contact
                ? '<div class="btn-row"><a class="btn" href="mailto:' + esc(contact) + '?subject=' + encodeURIComponent('طلب إزالة محتوى') + '">اطلب إزالة محتوى</a></div>'
                : '<p class="muted small">حط بريدك في <b>config.js</b> تحت <b>CONTACT_EMAIL</b> عشان يظهر زر طلب الإزالة.</p>') +
            '</div>' +
            '<div class="card"><h3>مين بيوافق؟</h3>' +
            '<p>المشرف بس، والصلاحية دي محفوظة في قاعدة البيانات نفسها مش في الواجهة. أي محاضرة حالتها «قيد المراجعة» أو «مرفوض» ميقدرش يشوفها غير اللي رفعها والمشرف.</p></div>';
    }

    function viewSearch() {
        var q = norm(state.q);
        var results = state.lectures.filter(function (l) {
            return norm([l.title, l.doctor, l.subject, yearName(l.year), (TYPES[l.kind] || {}).label].join(' ')).indexOf(q) !== -1;
        });
        return '<h1 class="page-title">نتيجة البحث</h1>' +
            '<p class="page-sub">«' + esc(state.q) + '» · ' + results.length + ' محاضرة</p>' +
            (results.length
                ? '<div class="list">' + results.map(function (l) { return lectureRow(l, { subject: true }); }).join('') + '</div>'
                : '<div class="empty"><b>ما لقينا حاجة</b>جرّب كلمة أقصر، أو اسم المادة.</div>');
    }

    function notFound() {
        return '<div class="empty"><b>الصفحة ما موجودة</b><a href="#/">ارجع للرئيسية</a></div>';
    }

    /* ------------------------- التنقل ------------------------- */

    function parseRoute() {
        return (location.hash || '#/').replace(/^#/, '').split('/').filter(Boolean);
    }

    function tabsFor(active) {
        var items = [
            { id: 'home', label: 'الرئيسية', href: '#/', icon: '<path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4v-5H9v5H5a1 1 0 0 1-1-1z"/>' },
            { id: 'browse', label: 'السنين', href: '#/browse', icon: '<path d="M4 6h16M4 12h16M4 18h10"/>' },
            { id: 'add', label: 'أضف', href: '#/add', icon: '<path d="M12 5v14M5 12h14"/>' }
        ];
        if (api.isAdmin) {
            items.push({
                id: 'review',
                label: 'المراجعة' + (state.queue.length ? ' (' + state.queue.length + ')' : ''),
                href: '#/review',
                icon: '<path d="M20 6 9 17l-5-5"/>'
            });
        } else {
            items.push({ id: 'mine', label: 'طلباتي', href: '#/mine', icon: '<path d="M12 7v5l3 2"/><circle cx="12" cy="12" r="8.5"/>' });
        }
        items.push({ id: 'account', label: 'حسابي', href: '#/account', icon: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5"/>' });
        return items.map(function (item) {
            return '<a href="' + item.href + '" data-tab="' + item.id + '"' + (item.id === active ? ' aria-current="page"' : '') + '>' +
                '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + item.icon + '</svg>' +
                '<span>' + esc(item.label) + '</span></a>';
        }).join('');
    }

    function render() {
        var signedIn = api.isSignedIn;
        topEl.hidden = !signedIn;
        searchbox.hidden = !signedIn;
        tabsEl.hidden = !signedIn;
        document.getElementById('brand-title').textContent = 'محاضرات ' + (CFG.FACULTY_NAME || 'كلية الطب');
        document.getElementById('brand-sub').textContent = state.lectures.length + ' محاضرة منشورة';

        if (api.mode === 'unconfigured') { app.innerHTML = viewUnconfigured(); return; }
        if (!signedIn) { app.innerHTML = viewAuth(); return; }

        var parts = parseRoute();
        var html = '';
        var active = 'home';

        if (state.q.trim()) {
            html = viewSearch();
        } else if (!parts.length) {
            html = viewHome();
        } else if (parts[0] === 'browse') {
            html = viewBrowse(); active = 'browse';
        } else if (parts[0] === 'y') {
            html = viewYear(parts[1]); active = 'browse';
        } else if (parts[0] === 's') {
            html = viewSubject(parts[1], decodeURIComponent(parts[2] || '')); active = 'browse';
        } else if (parts[0] === 'add') {
            html = viewAdd(); active = 'add';
        } else if (parts[0] === 'mine') {
            html = viewMine(); active = 'mine';
        } else if (parts[0] === 'review') {
            html = api.isAdmin ? viewReview() : notFound(); active = 'review';
        } else if (parts[0] === 'downloads') {
            html = viewDownloads(); active = 'account';
        } else if (parts[0] === 'about') {
            html = viewAbout(); active = 'account';
        } else if (parts[0] === 'account') {
            html = viewAccount(); active = 'account';
        } else {
            html = notFound();
        }

        app.innerHTML = html;
        tabsEl.innerHTML = tabsFor(active);
        qClear.hidden = !qInput.value;

        if (parts[0] === 'add') wireAddForm();
        if (parts[0] === 'downloads') updateQuota();
        window.scrollTo(0, 0);
    }

    async function updateQuota() {
        var line = document.getElementById('quota-line');
        var bar = document.getElementById('quota-bar');
        if (!line || !navigator.storage || !navigator.storage.estimate) return;
        try {
            var est = await navigator.storage.estimate();
            line.textContent = 'المستخدم من مساحة التطبيق: ' + fmtSize(est.usage || 0) + (est.quota ? ' من ' + fmtSize(est.quota) : '');
            if (bar) bar.style.width = Math.max(1, Math.round(((est.usage || 0) / (est.quota || 1)) * 100)) + '%';
        } catch (e) { line.textContent = ''; }
    }

    /* ------------------------- نموذج الإضافة ------------------------- */

    function fillSubjectSelect() {
        var yearSel = document.getElementById('a-year');
        var subSel = document.getElementById('a-subject');
        if (!yearSel || !subSel) return;
        subSel.innerHTML = subjectsOf(yearSel.value).map(function (s) {
            return '<option value="' + esc(s.name) + '">' + esc(s.name) + '</option>';
        }).join('');
    }

    function wireAddForm() {
        var yearSel = document.getElementById('a-year');
        var dateEl = document.getElementById('a-date');
        var fileEl = document.getElementById('a-file');
        var hint = document.getElementById('a-file-hint');
        if (dateEl) dateEl.value = new Date().toISOString().slice(0, 10);
        fillSubjectSelect();
        if (yearSel) yearSel.addEventListener('change', fillSubjectSelect);
        if (fileEl) fileEl.addEventListener('change', function () {
            var f = fileEl.files && fileEl.files[0];
            if (!f) return;
            hint.textContent = f.name + ' · ' + fmtSize(f.size);
            if (f.size > (CFG.MAX_UPLOAD_MB || 50) * 1024 * 1024) {
                hint.textContent += ' — أكبر من الحد. اضغطه الأول.';
            }
        });
    }

    async function submitLecture() {
        var err = document.getElementById('a-error');
        var progress = document.getElementById('a-progress');
        var btn = document.querySelector('[data-submit-lecture]');
        var file = (document.getElementById('a-file').files || [])[0];
        var title = document.getElementById('a-title').value.trim();
        var doctor = document.getElementById('a-doctor').value.trim();
        var year = document.getElementById('a-year').value;
        var subject = document.getElementById('a-subject').value;
        var date = document.getElementById('a-date').value || new Date().toISOString().slice(0, 10);
        var kind = document.getElementById('a-kind').value;

        function fail(msg) {
            err.hidden = false;
            err.textContent = msg;
            if (btn) btn.disabled = false;
        }

        err.hidden = true;
        if (!file) return fail('اختار الملف الأول.');
        if (!title) return fail('اكتب عنوان المحاضرة.');
        if (!doctor) return fail('اكتب اسم الدكتور.');
        if (file.size > (CFG.MAX_UPLOAD_MB || 50) * 1024 * 1024) {
            return fail('الملف أكبر من ' + (CFG.MAX_UPLOAD_MB || 50) + ' م.ب. اضغطه أو قسّمه.');
        }

        var ext = (file.name.match(/\.([a-z0-9]+)$/i) || [null, 'pdf'])[1].toLowerCase();
        var path = api.user.id + '/' + uid() + '.' + ext;
        btn.disabled = true;

        try {
            await api.upload(path, file, function (p) {
                progress.textContent = 'بنرفع… ' + Math.round(p * 100) + '%';
            });
            progress.textContent = 'بنحفظ الطلب…';
            await api.createLecture({
                year: year,
                subject: subject,
                title: title,
                doctor: doctor,
                lecture_date: date,
                kind: kind,
                storage_path: path,
                size_bytes: file.size,
                status: 'pending'
            });
            progress.textContent = '';
            toast('اترسل. بيظهر بعد موافقة المشرف.');
            await loadAll();
            location.hash = '#/mine';
            render();
        } catch (e) {
            progress.textContent = '';
            fail(e.message || 'ما قدرنا نرسل الطلب.');
        }
    }

    /* ------------------------- ورقة التفاصيل ------------------------- */

    function findLecture(id) {
        var all = state.lectures.concat(state.mine, state.queue);
        for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
        return null;
    }

    function openSheet(lecture, mode) {
        var t = TYPES[lecture.kind] || TYPES.pdf;
        var saved = isDownloaded(lecture);
        var isMedia = lecture.kind === 'audio' || lecture.kind === 'video';
        var html = '<h3 id="sheet-title">' + esc(lecture.title) + '</h3>' +
            '<p class="meta">' + esc(lecture.subject) + ' · ' + esc(yearName(lecture.year)) + '</p>' +
            '<dl class="kv">' +
            '<dt>الدكتور</dt><dd>' + esc(lecture.doctor) + '</dd>' +
            '<dt>التاريخ</dt><dd>' + esc(fmtDate(lecture.lecture_date)) + '</dd>' +
            '<dt>النوع</dt><dd>' + t.label + '</dd>' +
            '<dt>الحجم</dt><dd>' + esc(fmtSize(lecture.size_bytes)) + '</dd>' +
            (lecture.duration_seconds ? '<dt>المدة</dt><dd>' + esc(fmtDur(lecture.duration_seconds)) + '</dd>' : '') +
            (mode === 'review' ? '<dt>أضافها</dt><dd>' + esc(state.profiles[lecture.submitted_by] || 'عضو') + '</dd>' : '') +
            '</dl>' +
            '<div id="sheet-media"></div>' +
            '<div class="btn-row">' +
            '<button class="btn" data-preview="' + esc(lecture.id) + '">' + (isMedia ? 'شغّل' : 'افتح') + '</button>' +
            (mode === 'review'
                ? ''
                : '<button class="btn primary" data-download="' + esc(lecture.id) + '">' + (saved ? 'محفوظة ✓' : 'حمّل للجهاز') + '</button>' +
                  (saved ? '<button class="btn ghost" data-remove="' + esc(lecture.id) + '">احذف التحميل</button>' : '')) +
            '</div>' +
            '<p class="hint">' + (mode === 'review'
                ? 'ده الملف زي ما هيظهر للناس بعد الموافقة. راجعه قبل ما تعتمد.'
                : (saved ? 'الملف محفوظ على جهازك، بيفتح بدون إنترنت.' : 'لو حمّلته مرة، بيفتح بدون إنترنت بعد كده.')) + '</p>';

        if (mode === 'review') {
            var yearOpts = (CFG.YEARS || []).map(function (y) {
                return '<option value="' + y.id + '"' + (y.id === lecture.year ? ' selected' : '') + '>' + esc(y.name) + '</option>';
            }).join('');
            var subOpts = subjectsOf(lecture.year).map(function (s) {
                return '<option value="' + esc(s.name) + '"' + (s.name === lecture.subject ? ' selected' : '') + '>' + esc(s.name) + '</option>';
            }).join('');
            html += '<hr class="rule">' +
                '<div class="field"><label for="ed-title">العنوان</label><input id="ed-title" value="' + esc(lecture.title) + '"></div>' +
                '<div class="field"><label for="ed-doctor">الدكتور</label><input id="ed-doctor" value="' + esc(lecture.doctor) + '"></div>' +
                '<div class="row2">' +
                '<div class="field"><label for="ed-year">السنة</label><select id="ed-year">' + yearOpts + '</select></div>' +
                '<div class="field"><label for="ed-subject">المادة</label><select id="ed-subject">' + subOpts + '</select></div>' +
                '</div>' +
                '<div class="row2">' +
                '<div class="field"><label for="ed-date">التاريخ</label><input id="ed-date" type="date" value="' + esc(String(lecture.lecture_date).slice(0, 10)) + '"></div>' +
                '<div class="field"><label for="ed-kind">النوع</label><select id="ed-kind">' +
                ['pdf', 'slides', 'audio', 'video'].map(function (k) {
                    return '<option value="' + k + '"' + (k === lecture.kind ? ' selected' : '') + '>' + TYPES[k].label + '</option>';
                }).join('') + '</select></div>' +
                '</div>' +
                '<div class="field"><label for="ed-note">سبب الرفض (لو هترفض)</label><textarea id="ed-note" placeholder="مثال: الملف مقطوع، أو الاسم غلط"></textarea></div>' +
                '<p class="form-error" id="ed-error" hidden></p>' +
                '<div class="btn-row">' +
                '<button class="btn primary" data-approve="' + esc(lecture.id) + '">اعتمد وانشر</button>' +
                '<button class="btn danger" data-reject="' + esc(lecture.id) + '">ارفض</button>' +
                '</div>';
            html += '<p class="hint">التعديل هنا بيتحفظ مع الموافقة، فتقدر تصلّح الاسم أو المادة قبل النشر.</p>';
        }

        sheetBody.innerHTML = html;
        sheet.hidden = false;
        document.body.style.overflow = 'hidden';

        var yearSel = document.getElementById('ed-year');
        if (yearSel) {
            yearSel.addEventListener('change', function () {
                var subSel = document.getElementById('ed-subject');
                subSel.innerHTML = subjectsOf(yearSel.value).map(function (s) {
                    return '<option value="' + esc(s.name) + '">' + esc(s.name) + '</option>';
                }).join('');
            });
        }
    }

    function closeSheet() {
        sheet.hidden = true;
        document.body.style.overflow = '';
        if (state.objectUrl) { URL.revokeObjectURL(state.objectUrl); state.objectUrl = null; }
        sheetBody.innerHTML = '';
    }

    async function previewLecture(lecture) {
        var holder = document.getElementById('sheet-media');
        var isMedia = lecture.kind === 'audio' || lecture.kind === 'video';
        if (holder) holder.innerHTML = '<p class="hint">بنجهّز الملف…</p>';
        try {
            var blob = await getBlob(lecture);
            if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
            state.objectUrl = URL.createObjectURL(blob);
            if (isMedia && holder) {
                holder.innerHTML = lecture.kind === 'audio'
                    ? '<audio class="player" controls autoplay src="' + state.objectUrl + '"></audio>'
                    : '<video class="player" controls autoplay playsinline src="' + state.objectUrl + '"></video>';
            } else {
                var a = document.createElement('a');
                a.href = state.objectUrl;
                a.target = '_blank';
                a.rel = 'noopener';
                document.body.appendChild(a);
                a.click();
                a.remove();
            }
        } catch (e) {
            if (holder) holder.textContent = '';
            toast(e.message || 'ما قدرنا نفتح الملف');
        }
    }

    /* ------------------------- المراجعة ------------------------- */

    async function approve(lecture) {
        var btn = document.querySelector('[data-approve]');
        if (btn) btn.disabled = true;
        try {
            await api.updateLecture(lecture.id, {
                title: document.getElementById('ed-title').value.trim(),
                doctor: document.getElementById('ed-doctor').value.trim(),
                year: document.getElementById('ed-year').value,
                subject: document.getElementById('ed-subject').value,
                lecture_date: document.getElementById('ed-date').value,
                kind: document.getElementById('ed-kind').value,
                status: 'approved',
                reviewed_by: api.user.id,
                reviewed_at: new Date().toISOString(),
                review_note: null
            });
            closeSheet();
            toast('اتنشرت ✓ بقت ظاهرة للكل');
            await loadAll();
            render();
        } catch (e) {
            toast(e.message || 'ما قدرنا نعتمد الطلب');
            if (btn) btn.disabled = false;
        }
    }

    async function reject(lecture) {
        var note = (document.getElementById('ed-note').value || '').trim();
        var err = document.getElementById('ed-error');
        if (!note) {
            err.hidden = false;
            err.textContent = 'اكتب سبب الرفض، عشان اللي رفعها يعرف يعمل إيه.';
            return;
        }
        try {
            await api.updateLecture(lecture.id, {
                status: 'rejected',
                review_note: note,
                reviewed_by: api.user.id,
                reviewed_at: new Date().toISOString()
            });
            closeSheet();
            toast('اترفض، وصاحبه بيشوف السبب');
            await loadAll();
            render();
        } catch (e) {
            err.hidden = false;
            err.textContent = e.message || 'ما قدرنا نرفض الطلب';
        }
    }

    /* ------------------------- الأحداث ------------------------- */

    document.addEventListener('click', async function (ev) {
        var target = ev.target;

        if (target.closest('[data-close]')) { closeSheet(); return; }

        var modeBtn = target.closest('[data-auth-mode]');
        if (modeBtn) {
            state.authMode = modeBtn.getAttribute('data-auth-mode');
            state.authError = '';
            state.authNotice = '';
            render();
            return;
        }

        if (target.closest('[data-auth-submit]')) {
            var email = document.getElementById('f-email').value.trim();
            var pass = document.getElementById('f-pass').value;
            var nameEl = document.getElementById('f-name');
            var btn = target.closest('[data-auth-submit]');
            state.authError = '';
            state.authNotice = '';
            if (!email || !pass) { state.authError = 'اكتب البريد وكلمة السر.'; render(); return; }
            if (state.authMode === 'signup' && nameEl && !nameEl.value.trim()) {
                state.authError = 'اكتب اسمك.'; render(); return;
            }
            btn.disabled = true;
            btn.textContent = 'لحظة…';
            try {
                if (state.authMode === 'signup') {
                    var res = await api.signUp(email, pass, nameEl.value.trim());
                    if (!res.signedIn) {
                        state.authMode = 'login';
                        state.authNotice = 'اتعمل حسابك. لو مطلوب تأكيد البريد، افتح الرسالة وأكّد، بعدين سجّل دخول.';
                        render();
                        return;
                    }
                } else {
                    await api.signIn(email, pass);
                }
                await boot();
            } catch (e) {
                state.authError = e.message || 'ما قدرنا ندخّل. راجع البريد وكلمة السر.';
                render();
            }
            return;
        }

        if (target.closest('[data-sign-out]')) {
            await api.signOut();
            state.lectures = []; state.mine = []; state.queue = [];
            render();
            return;
        }

        if (target.closest('[data-submit-lecture]')) { submitLecture(); return; }

        var reviewEl = target.closest('[data-review]');
        if (reviewEl) {
            var lec = findLecture(reviewEl.getAttribute('data-review'));
            if (lec) openSheet(lec, 'review');
            return;
        }

        var rowEl = target.closest('[data-lecture]');
        if (rowEl) {
            var lec2 = findLecture(rowEl.getAttribute('data-lecture'));
            if (lec2) openSheet(lec2, lec2.status === 'pending' || lec2.status === 'rejected' ? 'review' : 'view');
            return;
        }

        var previewBtn = target.closest('[data-preview]');
        if (previewBtn) {
            var lec3 = findLecture(previewBtn.getAttribute('data-preview'));
            if (lec3) previewLecture(lec3);
            return;
        }

        var approveBtn = target.closest('[data-approve]');
        if (approveBtn) {
            var lec4 = findLecture(approveBtn.getAttribute('data-approve'));
            if (lec4) approve(lec4);
            return;
        }

        var rejectBtn = target.closest('[data-reject]');
        if (rejectBtn) {
            var lec5 = findLecture(rejectBtn.getAttribute('data-reject'));
            if (lec5) reject(lec5);
            return;
        }

        var dlBtn = target.closest('[data-download]');
        if (dlBtn) {
            var lec6 = findLecture(dlBtn.getAttribute('data-download'));
            if (!lec6) return;
            var label = dlBtn.textContent;
            dlBtn.disabled = true;
            dlBtn.textContent = 'بينزل…';
            try {
                await saveFile(lec6, function (p) { dlBtn.textContent = 'بينزل… ' + Math.round(p * 100) + '%'; });
                toast('تم التحميل. بيفتح بدون إنترنت.');
                closeSheet(); render();
            } catch (e) {
                dlBtn.disabled = false;
                dlBtn.textContent = label;
                toast(e.message || 'التحميل فشل');
            }
            return;
        }

        var rmBtn = target.closest('[data-remove]');
        if (rmBtn) {
            var lec7 = findLecture(rmBtn.getAttribute('data-remove'));
            if (!lec7) return;
            await removeFile(lec7);
            toast('اتحذفت من الجهاز');
            closeSheet(); render();
            return;
        }

        var clearBtn = target.closest('[data-clear-all]');
        if (clearBtn) {
            if (!confirm('تحذف كل المحاضرات المحفوظة من الجهاز؟')) return;
            await clearAllFiles();
            toast('اتحذف كل شي');
            render();
            return;
        }

        if (target.closest('[data-install]')) { promptInstall(); return; }
    });

    document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && !sheet.hidden) closeSheet();
    });

    var qTimer;
    qInput.addEventListener('input', function () {
        state.q = qInput.value;
        qClear.hidden = !qInput.value;
        clearTimeout(qTimer);
        qTimer = setTimeout(render, 110);
    });
    qClear.addEventListener('click', function () {
        qInput.value = ''; state.q = ''; qClear.hidden = true; render(); qInput.focus();
    });

    window.addEventListener('hashchange', function () {
        if (!sheet.hidden) closeSheet();
        if (state.q) { state.q = ''; qInput.value = ''; qClear.hidden = true; }
        render();
    });

    function updateNet() {
        document.getElementById('net-bar').hidden = navigator.onLine;
    }
    window.addEventListener('online', function () { updateNet(); if (api.isSignedIn) loadAll().then(render); });
    window.addEventListener('offline', updateNet);

    /* ------------------------- التثبيت ------------------------- */

    function promptInstall() {
        if (state.deferredPrompt) {
            state.deferredPrompt.prompt();
            state.deferredPrompt.userChoice.then(function () {
                state.deferredPrompt = null;
                installBtn.hidden = true;
            });
            return;
        }
        var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
        sheetBody.innerHTML = '<h3 id="sheet-title">تثبيت التطبيق</h3><p class="meta">' +
            esc(isIOS
                ? 'في الآيفون: افتح الصفحة في سفاري، اضغط زر المشاركة، بعدين «إضافة إلى الشاشة الرئيسية».'
                : 'من قائمة كروم (النقط التلاتة) اختار «تثبيت التطبيق».') +
            '</p><div class="btn-row"><button class="btn primary block" data-close>تمام</button></div>';
        sheet.hidden = false;
    }

    window.addEventListener('beforeinstallprompt', function (ev) {
        ev.preventDefault();
        state.deferredPrompt = ev;
        installBtn.hidden = false;
    });
    window.addEventListener('appinstalled', function () {
        installBtn.hidden = true;
        toast('اتثبّت التطبيق ✓');
    });

    /* ------------------------- التشغيل ------------------------- */

    async function boot() {
        updateNet();
        if (api.mode === 'unconfigured') { render(); return; }
        if (api.isSignedIn) {
            try { await api.loadProfile(); } catch (e) { /* نكمّل بالبيانات اللي معانا */ }
            await loadAll();
        }
        render();
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('sw.js').catch(function () { /* بدون أوفلاين */ });
        }
    }

    boot();
})();
