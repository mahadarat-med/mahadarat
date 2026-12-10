/* محاضرات كلية الطب — التطبيق (بدون أي مكتبة خارجية) */
(function () {
    'use strict';

    var CFG = window.APP_CONFIG || {};

    /* أندرويد 15 مع targetSdk 35 بيمدّ نافذة التطبيق تحت شريط الحالة،
       وبعض إصدارات كروم ما بتبعتش قياس الشريط للصفحة (env بيرجع صفر).
       هنا بنكتشف الحالة دي ونفعّل احتياطي بمقاس شريط الحالة في CSS. */
    function detectEdgeToEdge() {
        try {
            var mq = window.matchMedia;
            if (!mq) return;
            var standalone = mq('(display-mode: standalone)').matches ||
                mq('(display-mode: fullscreen)').matches ||
                mq('(display-mode: minimal-ui)').matches;
            if (!standalone) return;
            var ua = navigator.userAgentData;
            if (!ua || ua.platform !== 'Android' || !ua.getHighEntropyValues) return;
            ua.getHighEntropyValues(['platformVersion']).then(function (v) {
                var major = parseInt(String(v.platformVersion || '0').split('.')[0], 10) || 0;
                if (major >= 15) document.documentElement.classList.add('e2e');
            }).catch(function () { });
        } catch (e) { }
    }
    detectEdgeToEdge();
    var TYPES = {
        pdf: { label: 'PDF', cls: 'pdf' },
        slides: { label: 'سلايدات', cls: 'slides' },
        audio: { label: 'صوت', cls: 'audio' },
        video: { label: 'فيديو', cls: 'video' },
        image: { label: 'صورة', cls: 'pdf' }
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
        textHits: [],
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
    var fabEl = document.getElementById('fab');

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
        var nb = '\u00A0';   // مسافة غير قابلة للقطع: الرقم ووحدته يفضلوا مع بعض
        if (b < 1024) return b + nb + 'بايت';
        if (b < 1024 * 1024) return Math.round(b / 1024) + nb + 'ك.ب';
        if (b < 1024 * 1024 * 1024) return (b / (1024 * 1024)).toFixed(b < 10 * 1024 * 1024 ? 1 : 0) + nb + 'م.ب';
        return (b / (1024 * 1024 * 1024)).toFixed(1) + nb + 'ج.ب';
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
        toastEl.classList.remove('show');
        requestAnimationFrame(function () { toastEl.classList.add('show'); });
        clearTimeout(toast._t);
        toast._t = setTimeout(function () {
            toastEl.classList.remove('show');
            setTimeout(function () { toastEl.hidden = true; }, 240);
        }, 2800);
    }

    function uid() {
        if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
        return 'x' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    }

    function subjectsOf() {
        return (CFG.SUBJECTS || []);
    }

    function keyFor(lecture) {
        return location.origin + '/__file/' + lecture.id;
    }

    function textKeyFor(lecture) {
        return location.origin + '/__text/' + lecture.id;
    }

    function visualKeyFor(lecture, no) {
        return location.origin + '/__visual/' + lecture.id + '/' + no;
    }

    function isDownloaded(lecture) {
        return state.downloaded.has(lecture.id);
    }

    function hasText(lecture) {
        return (Number(lecture.text_pages) || 0) > 0;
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
            var ids = new Set();
            keys.forEach(function (r) {
                var m = r.url.match(/\/__(?:file|text|visual)\/([0-9a-f-]{36})/i);
                if (m) ids.add(m[1]);
            });
            state.downloaded = ids;
        } catch (e) { /* التخزين مقفول */ }
    }

    // نص المحاضرة: من الكاش لو محفوظ، وإلا من الداتابيز وبيتحفظ على الجهاز
    async function getPages(lecture) {
        try {
            var cache = await caches.open(FILES_CACHE);
            var hit = await cache.match(textKeyFor(lecture));
            if (hit) return await hit.json();
        } catch (e) { }
        var rows = await api.getPages(lecture.id);
        var pages = (rows || []).map(function (r) {
            return { no: r.page_no, text: r.text, source: r.source, conf: r.ocr_conf, visual: r.visual_path };
        });
        try {
            var c2 = await caches.open(FILES_CACHE);
            await c2.put(textKeyFor(lecture), new Response(JSON.stringify(pages), {
                headers: { 'Content-Type': 'application/json' }
            }));
        } catch (e) { }
        return pages;
    }

    // صورة صفحة فيها رسومات: بتتحفظ على الجهاز أول مرة تفتحها
    async function getVisual(lecture, page) {
        if (!page || !page.visual) return null;
        try {
            var cache = await caches.open(FILES_CACHE);
            var hit = await cache.match(visualKeyFor(lecture, page.no));
            if (hit) return await hit.blob();
            var blob = await api.fetchBlob(page.visual);
            await cache.put(visualKeyFor(lecture, page.no), new Response(blob, {
                headers: { 'Content-Type': blob.type || 'image/webp' }
            }));
            return blob;
        } catch (e) { return null; }
    }

    async function saveFile(lecture, onProgress) {
        var blob = await api.downloadBlob(lecture.storage_path, onProgress);
        var cache = await caches.open(FILES_CACHE);
        await cache.put(keyFor(lecture), new Response(blob, {
            headers: { 'Content-Type': blob.type || 'application/octet-stream', 'Content-Length': String(blob.size) }
        }));
        state.downloaded.add(lecture.id);
        return blob.size;
    }

    // تحميل المحاضرة للجهاز: النص + صور الصفحات، والملف الأصلي لو موجود
    async function saveLecture(lecture, onProgress) {
        var pages = await getPages(lecture);
        var withVisual = pages.filter(function (p) { return p.visual; });
        for (var i = 0; i < withVisual.length; i++) {
            if (onProgress) onProgress((i + 1) / (withVisual.length + 1));
            await getVisual(lecture, withVisual[i]);
        }
        if (lecture.keep_original && lecture.storage_path) await saveFile(lecture);
        state.downloaded.add(lecture.id);
        return pages.length;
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
        await cache.delete(textKeyFor(lecture));
        var pages = [];
        try { pages = await getPages(lecture); } catch (e) { }
        for (var i = 0; i < pages.length; i++) {
            if (pages[i].visual) await cache.delete(visualKeyFor(lecture, pages[i].no));
        }
        state.downloaded.delete(lecture.id);
    }

    async function clearAllFiles() {
        await caches.delete(FILES_CACHE);
        state.downloaded = new Set();
    }

    /* ------------------------- تحميل البيانات ------------------------- */

    function recompute() {
        state.bySubject = {};
        state.lectures.forEach(function (l) {
            state.bySubject[l.subject] = (state.bySubject[l.subject] || 0) + 1;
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
            '<div class="auth-logo"><img src="icons/mark-96.png" alt="Medoria" width="64" height="64"></div>' +
            '<h1 class="page-title">Medoria</h1>' +
            '<p class="page-sub">الحقيبة الطبية — محاضرات ' + esc(CFG.FACULTY_NAME || 'كلية الطب') + '</p>' +
            '<p class="page-sub">أي عضو يضيف، والمنشور بيظهر بعد موافقة المشرف.</p>' +
            '<div class="seg">' +
            '<button class="seg-btn' + (signup ? '' : ' active') + '" data-auth-mode="login">دخول</button>' +
            '<button class="seg-btn' + (signup ? ' active' : '') + '" data-auth-mode="signup">حساب جديد</button>' +
            '</div>' +
            (signup ? '<div class="field"><label for="f-name">الاسم</label><input id="f-name" autocomplete="name" placeholder="اسمك الكامل"></div>' : '') +
            '<div class="field"><label for="f-email">البريد أو اسم المستخدم</label>' +
            '<input id="f-email" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" dir="ltr" placeholder="name@example.com أو اسم المستخدم">' +
            '<p class="hintline">تقدر تدخل بالبريد الإلكتروني أو باسم المستخدم، وكلمة السر زي ما هي.</p></div>' +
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

    var EYE = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 12S5.6 5.8 12 5.8 21.8 12 21.8 12 18.4 18.2 12 18.2 2.2 12 2.2 12z"/><circle cx="12" cy="12" r="3.1"/></svg>';

    function subjectMeta(name) {
        var list = CFG.SUBJECTS || [];
        for (var i = 0; i < list.length; i++) if (list[i].name === name) return list[i];
        return { name: name, en: '' };
    }

    function subjectFull(name) {
        var m = subjectMeta(name);
        return m.en ? m.name + ' — ' + m.en : m.name;
    }

    function viewsBadge(l) {
        return '<span class="views" title="مرات الفتح" aria-label="مرات الفتح">' + EYE +
            '<span>' + (Number(l.view_count) || 0) + '</span></span>';
    }

    /* ---------- عدّاد الفتح: ما بيمنعش الفتح لو فشل ---------- */
    function viewStoreKey(prefix) {
        return prefix + ((api.user && api.user.id) || 'anon');
    }
    function readStore(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } }
    function writeStore(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }

    function recordView(lecture) {
        try {
            if (!lecture || lecture.status !== 'approved') return;
            lecture.view_count = (Number(lecture.view_count) || 0) + 1;
            try {
                var nodes = document.querySelectorAll('[data-lecture="' + lecture.id + '"] .views span:last-child');
                for (var i = 0; i < nodes.length; i++) nodes[i].textContent = lecture.view_count;
            } catch (e2) { }
            Promise.resolve(api.recordView(lecture.id)).catch(function () {
                var q = readStore(viewStoreKey('md_viewq_'), []);
                q.push(lecture.id);
                writeStore(viewStoreKey('md_viewq_'), q);
            });
        } catch (e) { /* العدّاد ما بيمنعش فتح المحاضرة */ }
    }

    async function flushViews() {
        try {
            if (!api.isSignedIn || !navigator.onLine) return;
            var q = readStore(viewStoreKey('md_viewq_'), []);
            if (!q.length) return;
            var left = [];
            for (var i = 0; i < q.length; i++) {
                try { await api.recordView(q[i]); } catch (e) { left.push(q[i]); }
            }
            writeStore(viewStoreKey('md_viewq_'), left);
        } catch (e) { }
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
            statusBadge(lecture) + '</span>' + viewsBadge(lecture) + action + '</button>';
    }

    function subjectChips(active) {
        var out = '<div class="chip-set" role="list">' +
            '<a role="listitem" href="#/browse"' + (!active ? ' aria-current="true"' : '') + '>كل المواد</a>';
        subjectsOf().forEach(function (s) {
            out += '<a role="listitem" href="#/s/' + encodeURIComponent(s.name) + '"' +
                (s.name === active ? ' aria-current="true"' : '') + '>' + esc(s.name) +
                '<span class="n">' + (state.bySubject[s.name] || 0) + '</span></a>';
        });
        return out + '</div>';
    }

    function subjectCard(s) {
        var count = state.bySubject[s.name] || 0;
        return '<a class="year-card subject-tile" href="#/s/' + encodeURIComponent(s.name) + '">' +
            '<span class="year-num">' + (s.icon
                ? '<span class="ms-icon" aria-hidden="true">' + s.icon + '</span>'
                : esc(s.short || s.name.charAt(0))) + '</span>' +
            '<span class="t"><b>' + esc(s.name) + '</b><small>' + (s.en ? esc(s.en) + ' · ' : '') + count + ' محاضرة</small></span>' +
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
            '<p class="page-sub">' + state.lectures.length + ' محاضرة منشورة في ' + (CFG.SUBJECTS || []).length + ' مواد</p>' +
            recentSection() +
            subjectChips('') +
            queueCard + mineCard +
            '<div class="section"><div class="section-head"><h2>المواد</h2><a class="more" href="#/browse">الكل</a></div><div class="grid">' +
            (CFG.SUBJECTS || []).map(subjectCard).join('') + '</div></div>' +
            (latest ? '<div class="section"><div class="section-head"><h2>أحدث المحاضرات</h2><a class="more" href="#/browse">الكل</a></div><div class="list">' + latest + '</div></div>' : '');
    }

    function viewBrowse() {
        return offlineNote() +
            '<h1 class="page-title">المواد</h1>' +
            '<p class="page-sub">' + (CFG.SUBJECTS || []).length + ' مواد سريرية</p>' +
            subjectChips('') +
            '<div class="grid">' + (CFG.SUBJECTS || []).map(subjectCard).join('') + '</div>';
    }

    function viewSubject(subject) {
        var list = state.lectures.filter(function (l) { return l.subject === subject; });
        return crumbs([
            { label: 'المواد', href: '#/browse' },
            { label: subject }
        ]) +
            '<h1 class="page-title">' + esc(subject) + '</h1>' +
            '<p class="page-sub">' + (subjectMeta(subject).en ? esc(subjectMeta(subject).en) + ' · ' : '') + list.length + ' محاضرة</p>' +
            subjectChips(subject) +
            (list.length
                ? '<div class="list">' + list.map(function (l) { return lectureRow(l); }).join('') + '</div>'
                : '<div class="empty"><b>ما في محاضرات منشورة للمادة دي بعد</b>لو عندك محاضرة، ضيفها وهيظهر بعد موافقة المشرف.</div>');
    }

    function viewAdd() {
        return '<h1 class="page-title">أضف محاضرة</h1>' +
            '<p class="page-sub">طلبك بيروح للمشرف. ما بيظهرش لحد غير بعد الموافقة.</p>' +
            '<div class="card">' +
            '<div class="field"><label for="a-subject">المادة</label><select id="a-subject"></select></div>' +
            '<div class="field"><label for="a-title">عنوان المحاضرة</label><input id="a-title" placeholder="العنوان بالإنجليزي زي ما الدكتور كتبه">' +
            '<p class="hintline">مثال: <bdi dir="ltr">Hypertension: Classification and Management</bdi></p></div>' +
            '<div class="field"><label for="a-doctor">اسم الدكتور</label><input id="a-doctor" placeholder="Dr. ..."></div>' +
            '<div class="row2">' +
            '<div class="field"><label for="a-date">التاريخ</label><input id="a-date" type="date"></div>' +
            '<div class="field"><label for="a-kind">النوع</label><select id="a-kind">' +
            '<option value="pdf">PDF / ملزمة</option><option value="slides">سلايدات</option>' +
            '<option value="image">صورة / تصوير موبايل</option>' +
            '<option value="audio">تسجيل صوتي</option><option value="video">فيديو</option></select></div>' +
            '</div>' +
            '<div class="field"><label for="a-file">الملف</label><input id="a-file" type="file" accept=".pdf,application/pdf,image/*,.mp3,.m4a,.mp4,.ppt,.pptx,.doc,.docx">' +
            '<p class="hintline" id="a-file-hint">PDF أو صورة أو PowerPoint (pptx). بنقرا النص على جهازك، والملف نفسه مش لازم يترفع.</p></div>' +
            '<div class="field" id="a-pdf-wrap" hidden>' +
            '<label for="a-pdf">نسخة PDF من نفس السلايدات (اختياري)</label>' +
            '<input id="a-pdf" type="file" accept=".pdf,application/pdf">' +
            '<p class="hintline">في بوربوينت: ملف ← حفظ باسم ← PDF.</p></div>' +
            '<label class="check"><input type="checkbox" id="a-keep"> احفظ الملف الأصلي كمان</label>' +
            '<p class="hintline">بدون الملف الأصلي: بتوفّر مساحة كبيرة، والنص والصور بتشتغل عادي وتتحمّل للجهاز. اللي بتخسره: شكل الدكتور الأصلي بالظبط، ولو النص فيه غلطة (خصوصاً لو مقروء آلياً) تبقى هي النسخة الوحيدة.</p>' +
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
            : '<div class="empty"><b>ما أرسلت شي بعد</b>اضغط «أضف» وارفع أول محاضرة.</div>';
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
        var total = saved.reduce(function (a, l) {
            return a + (Number(l.text_bytes) || 0) + (Number(l.visual_bytes) || 0) +
                (l.keep_original ? (Number(l.size_bytes) || 0) : 0);
        }, 0);
        var body = saved.length
            ? '<div class="list">' + saved.map(function (l) { return lectureRow(l, { subject: true }); }).join('') + '</div>' +
              '<div class="btn-row"><button class="btn danger block" data-clear-all>احذف كل التحميلات</button></div>'
            : '<div class="empty"><b>ما حمّلت شي بعد</b>افتح أي محاضرة واضغط «حمّل»، والملف بيفضل معاك بدون إنترنت.</div>';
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
            usernameBlock() +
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

    function usernameBlock() {
        var u = (api.user && api.user.profile && api.user.profile.username) || '';
        return '<div class="username-box">' +
            '<p class="muted small">اسم المستخدم</p>' +
            (u
                ? '<p class="uname">' + esc(u) + '</p><p class="muted small">تقدر تدخل بيه بدل البريد.</p>'
                : '<div class="field"><label for="u-name">اختار اسم مستخدم</label>' +
                  '<input id="u-name" dir="ltr" autocapitalize="none" spellcheck="false" placeholder="example_name">' +
                  '<p class="hintline">حروف إنجليزي صغيرة وأرقام و _ أو . بس، من 3 لـ 30 حرف. بعدها تدخل بيه أو ببريدك.</p></div>' +
                  '<button class="btn block" data-save-username>احفظ اسم المستخدم</button>') +
            '<p class="form-error" id="u-error" hidden></p>' +
            '</div>';
    }

    async function saveUsername() {
        var input = document.getElementById('u-name');
        var err = document.getElementById('u-error');
        var btn = document.querySelector('[data-save-username]');
        if (!input) return;
        var value = (input.value || '').trim().toLowerCase();
        err.hidden = true;
        if (!value) { err.hidden = false; err.textContent = 'اكتب اسم المستخدم الأول.'; return; }
        if (btn) { btn.disabled = true; btn.textContent = 'بنحفظ…'; }
        try {
            await api.setUsername(value);
            await api.loadProfile();
            toast('اتحفظ. تقدر تدخل باسم المستخدم ده.');
            render();
        } catch (e) {
            var msg = String((e && e.message) || '');
            if (msg.indexOf('TAKEN') !== -1) err.textContent = 'الاسم ده محجوز، جرّب غيره.';
            else if (msg.indexOf('username_format') !== -1 || msg.indexOf('check constraint') !== -1) err.textContent = 'الاسم مش مسموح: حروف إنجليزي صغيرة وأرقام و _ أو . بس، من 3 لـ 30 حرف، وبدون أسماء محجوزة.';
            else err.textContent = 'ما قدرنا نحفظ الاسم. جرّب تاني.';
            err.hidden = false;
            if (btn) { btn.disabled = false; btn.textContent = 'احفظ اسم المستخدم'; }
        }
    }

    function viewAbout() {
        var contact = CFG.CONTACT_EMAIL || '';
        return '<h1 class="page-title">Medoria — الحقيبة الطبية</h1>' +
            '<p class="page-sub">' + esc(CFG.FACULTY_NAME || 'كلية الطب') + '</p>' +
            '<div class="card"><h3>إيه دي؟</h3>' +
            '<p>Medoria الحقيبة الطبية: مكتبة محاضرات كلية الطب والجراحة (الباطنية، الأطفال، النساء والتوليد، الجراحة العامة): سلايدات وملازم وتسجيلات، أي عضو يقدر يضيف، والمشرف بيراجع قبل النشر. كل محاضرة مكتوب عليها اسم الدكتور وتاريخها.</p>' +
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
            return norm([l.title, l.doctor, l.subject, subjectMeta(l.subject).en, (TYPES[l.kind] || {}).label].join(' ')).indexOf(q) !== -1;
        });
        var byId = {};
        state.lectures.concat(state.mine, state.queue).forEach(function (l) { byId[l.id] = l; });
        var hits = (state.textHits || []).filter(function (h) { return byId[h.lecture_id]; });
        var hitHtml = hits.map(function (h) {
            var l = byId[h.lecture_id];
            return '<button class="row hit" data-read="' + esc(l.id) + '" data-page="' + h.page_no + '">' +
                '<span class="badge pdf">' + arNum(h.page_no) + '</span>' +
                '<span class="t"><b>' + esc(l.title) + '</b><small class="snippet">' + esc(h.snippet || '') + '</small></span></button>';
        }).join('');
        return '<h1 class="page-title">نتيجة البحث</h1>' +
            '<p class="page-sub">«' + esc(state.q) + '» · ' + results.length + ' محاضرة' +
            (hits.length ? ' · ' + hits.length + ' صفحة جوّا النص' : '') + '</p>' +
            (results.length
                ? '<div class="list">' + results.map(function (l) { return lectureRow(l, { subject: true }); }).join('') + '</div>'
                : (hits.length ? '' : '<div class="empty"><b>ما لقينا حاجة</b>جرّب كلمة أقصر، أو اسم المادة.</div>')) +
            (hits.length
                ? '<h2 class="sec-title">جوّا نصوص المحاضرات</h2><div class="list">' + hitHtml + '</div>'
                : '');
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
            { id: 'browse', label: 'المواد', href: '#/browse', icon: '<path d="M4 6h16M4 12h16M4 18h10"/>' },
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
                '<span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + item.icon + '</svg></span>' +
                '<span>' + esc(item.label) + '</span></a>';
        }).join('');
    }

    /* ---------- تأكيد بشكل ورقة سفلية بدل نافذة المتصفح ---------- */
    function askSheet(title, body, okLabel, danger) {
        return new Promise(function (resolve) {
            var done = false;
            function finish(v) {
                if (done) return;
                done = true;
                closeSheet();
                resolve(v);
            }
            sheetBody.innerHTML = '<h3 id="sheet-title">' + esc(title) + '</h3>' +
                '<p class="meta">' + esc(body) + '</p>' +
                '<div class="btn-row">' +
                '<button class="btn ' + (danger ? 'danger' : 'primary') + ' block" data-ask-ok>' + esc(okLabel) + '</button>' +
                '<button class="btn ghost block" data-ask-no>رجّعني</button>' +
                '</div>';
            sheet.hidden = false;
            sheet.classList.remove('open');
            requestAnimationFrame(function () { sheet.classList.add('open'); });
            document.body.style.overflow = 'hidden';
            sheetBody.addEventListener('click', function onPick(ev2) {
                if (ev2.target.closest('[data-ask-ok]')) { sheetBody.removeEventListener('click', onPick); finish(true); }
                else if (ev2.target.closest('[data-ask-no]')) { sheetBody.removeEventListener('click', onPick); finish(false); }
            });
        });
    }

    /* ---------- ورقة القياس: الحجم الحقيقي قبل الإرسال ---------- */
    function sizeSheet(info) {
        return new Promise(function (resolve) {
            var done = false;
            function finish(v) {
                if (done) return;
                done = true;
                sheetBody.removeEventListener('click', onPick);
                closeSheet();
                resolve(v);
            }
            var withoutOriginal = (info.textBytes || 0) + (info.visualBytes || 0);
            var withOriginal = withoutOriginal + (info.originalBytes || 0);
            var saved = info.originalBytes ? Math.round((1 - withoutOriginal / info.originalBytes) * 100) : 0;
            var rows = [
                ['نص المحاضرة', fmtSize(info.textBytes || 0)],
                ['صور الصفحات', info.visualBytes ? fmtSize(info.visualBytes) + ' (' + (info.visualPages || 0) + ' صورة)' : 'ما في'],
                ['الملف الأصلي', fmtSize(info.originalBytes || 0)]
            ].map(function (r) {
                return '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>';
            }).join('');
            sheetBody.innerHTML = '<h3 id="sheet-title">قبل ما نرسل: الحجم</h3>' +
                '<p class="meta">' + arNum(info.pages || 0) + ' صفحة اتقرت على جهازك</p>' +
                '<dl class="kv">' + rows +
                '<dt>المحفوظ بدون الأصلي</dt><dd>' + esc(fmtSize(withoutOriginal)) + (saved > 0 ? ' <span class="chip approved">أقل ' + saved + '٪</span>' : '') + '</dd>' +
                '<dt>المحفوظ مع الأصلي</dt><dd>' + esc(fmtSize(withOriginal)) + '</dd>' +
                '</dl>' +
                '<p class="hint">بدون الملف الأصلي بتوفّر مساحة كبيرة، والنص وصور الصفحات بتشتغل عادي وتتحمّل للجهاز. اللي بتخسره: شكل الدكتور الأصلي بالظبط.</p>' +
                '<div class="btn-row">' +
                '<button class="btn primary block" data-size-ok="0">أرسل بدون الملف الأصلي</button>' +
                '<button class="btn tonal block" data-size-ok="1">أرسل واحفظ الأصلي كمان</button>' +
                '<button class="btn ghost block" data-size-cancel>رجّعني</button>' +
                '</div>';
            sheet.hidden = false;
            sheet.classList.remove('open');
            requestAnimationFrame(function () { sheet.classList.add('open'); });
            document.body.style.overflow = 'hidden';
            function onPick(ev) {
                var ok = ev.target.closest('[data-size-ok]');
                if (ok) { finish({ keep: ok.getAttribute('data-size-ok') === '1' }); return; }
                if (ev.target.closest('[data-size-cancel]')) finish(null);
            }
            sheetBody.addEventListener('click', onPick);
        });
    }

    /* ---------- رايبل Material على كل حاجة بتتضغط ---------- */
    var RIPPLE_SEL = '.row,.year-card,.subject-card,.btn,.tabbar a,.chip-set a,.fab,.install,.seg-btn,.sheet-close,.reader-close,.q-clear,.more,.alert-card,details.q summary,[data-ripple]';

    document.addEventListener('pointerdown', function (ev) {
        var host = ev.target.closest ? ev.target.closest(RIPPLE_SEL) : null;
        if (!host || host.hasAttribute('disabled')) return;
        var r = host.getBoundingClientRect();
        var size = Math.max(r.width, r.height) * 1.15;
        var span = document.createElement('span');
        span.className = 'md-ripple';
        span.style.width = span.style.height = size + 'px';
        span.style.left = (ev.clientX - r.left - size / 2) + 'px';
        span.style.top = (ev.clientY - r.top - size / 2) + 'px';
        host.appendChild(span);
        setTimeout(function () { if (span.parentNode) span.parentNode.removeChild(span); }, 340);
    }, { passive: true });

    /* ---------- حفظ مكان القراءة وأنا بمرّر، وعند الخروج من التطبيق ---------- */
    document.addEventListener('scroll', function (ev) {
        var el = ev.target;
        if (!el || el.id !== 'reader-body') return;
        clearTimeout(readerTimer);
        readerTimer = setTimeout(rememberHere, 500);
    }, true);

    function flushReading() { clearTimeout(readerTimer); rememberHere(); }
    document.addEventListener('visibilitychange', function () { if (document.hidden) flushReading(); });
    window.addEventListener('pagehide', flushReading);
    window.addEventListener('blur', flushReading);

    /* ---------- شريط علوي وسفلي بيتحرّكوا مع التمرير ---------- */
    var scrollTick = false;
    window.addEventListener('scroll', function () {
        if (scrollTick) return;
        scrollTick = true;
        requestAnimationFrame(function () {
            var on = window.scrollY > 6;
            topEl.classList.toggle('scrolled', on);
            tabsEl.classList.toggle('scrolled', on);
            scrollTick = false;
        });
    }, { passive: true });

    function render() {
        var signedIn = api.isSignedIn;
        topEl.hidden = !signedIn;
        searchbox.hidden = !signedIn;
        tabsEl.hidden = !signedIn;
        document.getElementById('brand-title').innerHTML = 'Medoria <span class="brand-ar">الحقيبة الطبية</span>';
        document.getElementById('brand-sub').textContent = 'محاضرات ' + (CFG.FACULTY_NAME || 'كلية الطب والجراحة') + ' · ' + state.lectures.length + ' محاضرة';

        if (api.mode === 'unconfigured') { app.innerHTML = viewUnconfigured(); if (fabEl) fabEl.hidden = true; return; }
        if (!signedIn) { app.innerHTML = viewAuth(); if (fabEl) fabEl.hidden = true; return; }

        var parts = parseRoute();
        var html = '';
        var active = 'home';

        if (state.q.trim()) {
            html = viewSearch();
        } else if (!parts.length) {
            html = viewHome();
        } else if (parts[0] === 'browse') {
            html = viewBrowse(); active = 'browse';
        } else if (parts[0] === 's') {
            html = viewSubject(decodeURIComponent(parts[1] || '')); active = 'browse';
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
        if (fabEl) fabEl.hidden = (parts[0] === 'add');

        var routeKey = location.hash + (state.q ? '|q' : '');
        if (routeKey !== state._routeKey) {
            state._routeKey = routeKey;
            app.classList.remove('page-in');
            void app.offsetWidth;
            app.classList.add('page-in');
            window.scrollTo(0, 0);
        }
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
        var subSel = document.getElementById('a-subject');
        if (!subSel) return;
        subSel.innerHTML = subjectsOf().map(function (s) {
            return '<option value="' + esc(s.name) + '">' + esc(s.name) + '</option>';
        }).join('');
    }

    function guessKind(file) {
        var ext = (String(file.name).match(/\.([a-z0-9]+)$/i) || [null, ''])[1].toLowerCase();
        if (ext === 'pdf') return 'pdf';
        if (ext === 'ppt' || ext === 'pptx' || ext === 'key') return 'slides';
        if (ext === 'mp3' || ext === 'm4a' || ext === 'wav' || ext === 'ogg' || ext === 'aac') return 'audio';
        if (ext === 'mp4' || ext === 'mov' || ext === 'webm' || ext === 'mkv') return 'video';
        if (/^image\//.test(file.type) || ['jpg', 'jpeg', 'png', 'webp', 'heic'].indexOf(ext) !== -1) return 'image';
        return 'pdf';
    }

    function wireAddForm() {
        var dateEl = document.getElementById('a-date');
        var fileEl = document.getElementById('a-file');
        var kindEl = document.getElementById('a-kind');
        var hint = document.getElementById('a-file-hint');
        if (dateEl) dateEl.value = new Date().toISOString().slice(0, 10);
        fillSubjectSelect();
        if (fileEl) fileEl.addEventListener('change', function () {
            var f = fileEl.files && fileEl.files[0];
            if (!f) return;
            hint.textContent = f.name + ' · ' + fmtSize(f.size);
            var kind = guessKind(f);
            if (kindEl) kindEl.value = kind;
            if (window.MDAI && !MDAI.supported(f) && (kind === 'audio' || kind === 'video' || kind === 'slides')) {
                hint.textContent += ' — الملف ده مش PDF ولا صورة، فما بنقدرش نطلع منه نص. علّم «احفظ الملف الأصلي» عشان يترفع زي ما هو.';
            } else {
                hint.textContent += ' — بنقرا النص على جهازك.';
            var wrap = document.getElementById('a-pdf-wrap');
            var isPptx = /\.pptx$/i.test(f.name);
            if (wrap) wrap.hidden = !isPptx;
            if (isPptx) hint.textContent = f.name + ' · ' + fmtSize(f.size) + ' — ده بوربوينت. لو معاك نسخة PDF من نفس السلايدات حطها تحت، عشان الجداول والرسومات تنزل زي ما هي.';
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
        var subject = document.getElementById('a-subject').value;
        var date = document.getElementById('a-date').value || new Date().toISOString().slice(0, 10);
        var keepEl = document.getElementById('a-keep');
        var keep = !!(keepEl && keepEl.checked);

        function fail(msg) {
            err.hidden = false;
            err.textContent = msg;
            if (btn) btn.disabled = false;
            if (progress) progress.textContent = '';
        }

        err.hidden = true;
        if (!file) return fail('اختار الملف الأول.');
        if (!title) return fail('اكتب عنوان المحاضرة.');
        if (!doctor) return fail('اكتب اسم الدكتور.');

        var ext = (file.name.match(/\.([a-z0-9]+)$/i) || [null, 'pdf'])[1].toLowerCase();
        var kind = guessKind(file);
        var readable = !!(window.MDAI && MDAI.supported(file));
        var limit = (CFG.MAX_UPLOAD_MB || 50) * 1024 * 1024;

        if (!readable && !keep) {
            return fail('الملف ده (' + ext + ') مش PDF ولا صورة، فما بنقدرش نطلع منه نص. علّم «احفظ الملف الأصلي» عشان يترفع زي ما هو، أو حوّله PDF.');
        }
        if (keep && file.size > limit) {
            return fail('الملف أكبر من ' + (CFG.MAX_UPLOAD_MB || 50) + ' م.ب. شيل علامة حفظ الملف الأصلي، والنص والصور هيتحفظوا عادي.');
        }

        btn.disabled = true;
        try {
            var res = null;
            var pdfEl = document.getElementById('a-pdf');
            var pdfFile = pdfEl && pdfEl.files ? pdfEl.files[0] : null;
            var isPptx = /\.pptx$/i.test(file.name);
            var onProg = function (s) {
                if (s.stage === 'read') progress.textContent = 'بنقرا الصفحة ' + s.page + ' من ' + s.pages + '…';
                else if (s.stage === 'ocr') progress.textContent = 'بنقرا صورة صفحة ' + s.page + ' آلياً (أبطأ شوية)…';
                else if (s.stage === 'visuals') progress.textContent = 'بنضغط صور الصفحات… ' + s.page + '/' + s.pages;
            };
            if (readable) {
                progress.textContent = 'بنقرا الملف على جهازك…';
                if (isPptx && pdfFile) {
                    progress.textContent = 'بنطابق السلايدات مع الـPDF…';
                    try {
                        res = await MDAI.readPptxWithPdf(file, pdfFile, { onProgress: onProg });
                        toast('السلايدات اتطابقت مع الـPDF: ' + res.paired.matched + ' من ' + res.paired.slides);
                    } catch (pairErr) {
                        var goOn = await askSheet('ما قدرنا نطابق الـPDF',
                            String(pairErr.message || '') + ' نكمل بالسلايدات لوحدها؟ النص والبحث بيشتغلوا، بس الجداول والرسومات مش هتظهر.',
                            'كمّل بالسلايدات', false);
                        if (!goOn) { btn.disabled = false; progress.textContent = ''; return; }
                        res = await MDAI.run(file, { keepOriginal: keep, onProgress: onProg });
                    }
                } else {
                    res = await MDAI.run(file, { keepOriginal: keep, onProgress: onProg });
                }
                var anyVisual = res.pages.some(function (p) { return !!p.visual; });
                if (!res.textChars && !anyVisual) {
                    return fail('ما قدرنا نطلع أي نص من الملف ده. جرّب نسخة أوضح أو PDF.');
                }

                // الحجم الحقيقي قدام العضو قبل ما يرسل، وهو اللي يختار
                progress.textContent = '';
                var pick = await sizeSheet({
                    pages: res.pages.length,
                    textBytes: res.textBytes,
                    visualBytes: res.visualBytes,
                    visualPages: res.pages.filter(function (p) { return !!p.visual; }).length,
                    originalBytes: file.size
                });
                if (!pick) { btn.disabled = false; return; }
                keep = pick.keep;
                progress.textContent = 'بنحفظ الطلب…';
            }

            progress.textContent = 'بنحفظ الطلب…';
            var path = keep ? api.user.id + '/' + uid() + '.' + ext : '';
            var textPageCount = res ? res.pages.filter(function (p) { return p.text; }).length : 0;
            var lecture = await api.createLecture({
                year: 'clinical',
                subject: subject,
                title: title,
                doctor: doctor,
                lecture_date: date,
                kind: kind,
                storage_path: path,
                size_bytes: file.size,
                original_bytes: keep ? file.size : 0,
                keep_original: keep,
                status: 'pending',
                text_status: res ? res.status : 'none',
                text_pages: textPageCount,
                text_chars: res ? res.textChars : 0,
                text_bytes: res ? res.textBytes : 0,
                visual_pages: res ? res.pages.filter(function (p) { return !!p.visual; }).length : 0,
                visual_bytes: res ? res.visualBytes : 0
            });

            if (res) {
                var visuals = res.pages.filter(function (p) { return !!p.visual; });
                var vbytes = 0;
                for (var i = 0; i < visuals.length; i++) {
                    var vpath = api.user.id + '/visuals/' + lecture.id + '/' + visuals[i].no + '.webp';
                    progress.textContent = 'بنرفع صور الصفحات… ' + (i + 1) + ' من ' + visuals.length;
                    await api.upload(vpath, visuals[i].visual.blob, null, false);
                    visuals[i].visualPath = vpath;
                    vbytes += visuals[i].visual.blob.size;
                }
                progress.textContent = 'بنحفظ النص…';
                await api.savePages(lecture.id, res.pages.map(function (p) {
                    return {
                        page_no: p.no,
                        text: p.text || '',
                        text_norm: window.MDCore ? MDCore.normSearch(p.text || '') : '',
                        source: p.source,
                        ocr_conf: p.conf,
                        visual_path: p.visualPath || null
                    };
                }));
            }

            if (keep) {
                progress.textContent = 'بنرفع الملف الأصلي…';
                await api.upload(path, file, function (p) {
                    progress.textContent = 'بنرفع الملف الأصلي… ' + Math.round(p * 100) + '%';
                });
            }

            progress.textContent = '';
            var summary = res
                ? (res.pages.length + ' صفحة · نص ' + fmtSize(res.textBytes) + (res.visualBytes ? ' · صور ' + fmtSize(res.visualBytes) : ''))
                : ('ملف ' + fmtSize(file.size));
            toast('اترسل — ' + summary + '. بيظهر بعد موافقة المشرف.');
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
        if (mode !== 'review') recordView(lecture);
        var t = TYPES[lecture.kind] || TYPES.pdf;
        var saved = isDownloaded(lecture);
        var isMedia = lecture.kind === 'audio' || lecture.kind === 'video';
        var pageCount = Number(lecture.text_pages) || 0;
        var hasT = pageCount > 0;
        var hasOriginal = !!lecture.storage_path;
        var html = '<h3 id="sheet-title">' + esc(lecture.title) + '</h3>' +
            '<p class="meta">' + esc(subjectFull(lecture.subject)) + '</p>' +
            '<dl class="kv">' +
            '<dt>الدكتور</dt><dd>' + esc(lecture.doctor) + '</dd>' +
            '<dt>التاريخ</dt><dd>' + esc(fmtDate(lecture.lecture_date)) + '</dd>' +
            '<dt>النوع</dt><dd>' + t.label + '</dd>' +
            (hasT ? '<dt>النص</dt><dd>' + arNum(pageCount) + ' صفحة · ' + esc(fmtSize(Number(lecture.text_bytes) || 0)) +
                (Number(lecture.visual_pages) ? ' · ' + arNum(Number(lecture.visual_pages)) + ' صورة' : '') + '</dd>' : '') +
            '<dt>الملف الأصلي</dt><dd>' + (hasOriginal ? esc(fmtSize(lecture.size_bytes)) : 'مش محفوظ (مساحة أقل)') + '</dd>' +
            '<dt>مرات الفتح</dt><dd>' + viewsBadge(lecture) + '</dd>' +
            (lecture.duration_seconds ? '<dt>المدة</dt><dd>' + esc(fmtDur(lecture.duration_seconds)) + '</dd>' : '') +
            (mode === 'review' ? '<dt>أضافها</dt><dd>' + esc(state.profiles[lecture.submitted_by] || 'عضو') + '</dd>' : '') +
            '</dl>' +
            '<div id="sheet-media"></div>' +
            '<div class="btn-row">' +
            (hasT ? '<button class="btn primary" data-read="' + esc(lecture.id) + '">اقرأ المحاضرة</button>' : '') +
            (hasOriginal ? '<button class="btn' + (hasT ? '' : ' primary') + '" data-preview="' + esc(lecture.id) + '">' + (isMedia ? 'شغّل' : 'الملف الأصلي') + '</button>' : '') +
            (mode === 'review'
                ? ''
                : '<button class="btn" data-download="' + esc(lecture.id) + '">' + (saved ? 'محفوظة ✓' : 'حمّل للجهاز') + '</button>' +
                  (saved ? '<button class="btn ghost" data-remove="' + esc(lecture.id) + '">احذف التحميل</button>' : '')) +
            '</div>' +
            '<p class="hint">' + (mode === 'review'
                ? 'ده المحتوى زي ما هيظهر للناس بعد الموافقة. اقراه قبل ما تعتمد.'
                : (saved ? 'المحاضرة محفوظة على جهازك، بتفتح بدون إنترنت.' : 'لو حمّلتها مرة، بتفتح بدون إنترنت بعدها.')) + '</p>';

        if (mode === 'review') {
            var subOpts = subjectsOf().map(function (s) {
                return '<option value="' + esc(s.name) + '"' + (s.name === lecture.subject ? ' selected' : '') + '>' + esc(s.name) + '</option>';
            }).join('');
            html += '<hr class="rule">' +
                '<div class="field"><label for="ed-title">العنوان</label><input id="ed-title" value="' + esc(lecture.title) + '"></div>' +
                '<div class="field"><label for="ed-doctor">الدكتور</label><input id="ed-doctor" value="' + esc(lecture.doctor) + '"></div>' +
                '<div class="field"><label for="ed-subject">المادة</label><select id="ed-subject">' + subOpts + '</select></div>' +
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
        sheet.classList.remove('open');
        requestAnimationFrame(function () { sheet.classList.add('open'); });
        document.body.style.overflow = 'hidden';

    }

    function closeSheet() {
        sheet.classList.remove('open');
        var closing = sheet;
        setTimeout(function () { if (!closing.classList.contains('open')) closing.hidden = true; }, 260);
        document.body.style.overflow = '';
        if (state.objectUrl) { URL.revokeObjectURL(state.objectUrl); state.objectUrl = null; }
        sheetBody.innerHTML = '';
    }

    async function previewLecture(lecture) {
        if (!lecture.storage_path) { openReader(lecture); return; }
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

    /* ------------------------- قراءة المحاضرة كنص ------------------------- */

    var readerUrls = [], readerObs = null, readerSweep = null;

    function textStatusNote(lecture, pages) {
        var st = lecture.text_status || 'text';
        var ocr = pages.filter(function (p) { return p.source === 'ocr'; }).length;
        if (st === 'ocr') return '<div class="notice warn"><span>النص ده اتقرا آلياً من صور الصفحات، فممكن فيه أخطاء. صورة الصفحة الأصلية موجودة تحت كل صفحة — راجعها لو الرقم أو الجرعة مهمة.</span></div>';
        if (st === 'damaged') return '<div class="notice warn"><span>نص الملف الأصلي نفسه فيه مشاكل (حروف مقلوبة أو مقطوعة). صورة الصفحة تحت كل جزء هي الأدق.</span></div>';
        if (st === 'mixed' || ocr) return '<div class="notice"><span>' + (ocr ? arNum(ocr) + ' صفحة اتقرات آلياً من صور' : 'بعض الصفحات مقروءة آلياً') + ' — الصفحات دي متعلّمة، وصورة الصفحة الأصلية جنبها.</span></div>';
        return '';
    }

    // سطر شكله عنوان؟ (قصير، مش جملة كاملة، أو مرقّم)
    var BULLET_RE = /^\s*[•\-–*❖●▪]\s+/;
    var NUM_RE = /^\s*([0-9٠-٩]+|[IVXivx]+)[.)\-–]\s*\S/;

    function looksHeading(line, next, prev) {
        var t = String(line || '').trim();
        if (!t || t.length > 80) return false;
        if (BULLET_RE.test(t)) return false;                 // سطر في قائمة، مش عنوان
        if (/[.،,;]$/.test(t)) return false;                  // جملة كاملة
        if (NUM_RE.test(t)) {                                 // مرقّم: عنوان لو قبله مش مرقّم
            if (t.length > 62) return false;
            if (/:$/.test(t)) return true;
            return !(prev && NUM_RE.test(String(prev).trim()));
        }
        if (/:$/.test(t) && t.length < 62) return true;
        if (/^[A-Z][A-Z\s&:()\/-]{3,}$/.test(t) && t.length < 62) return true;
        if (t.length < 46 && next && String(next).trim().length > t.length * 1.9) return true;
        return false;
    }

    var PAGE_NO_RE = /^\s*(page|صفحة|p\.)\s*[0-9٠-٩]+\s*(of|\/|من|\-|–)\s*[0-9٠-٩]+\s*$/i;

    function pageBlock(p, total) {
        var head = '<div class="pg-head"><span>صفحة ' + arNum(p.no) + (total ? ' من ' + arNum(total) : '') + '</span>' +
            (p.source === 'ocr' ? '<span class="chip ocr">مقروء آلياً' + (p.conf ? ' · ' + Math.round(p.conf) + '٪' : '') + '</span>' : '') +
            '</div>';
        var lines = String(p.text || '').split('\n').filter(function (l) {
            return l.trim() && !PAGE_NO_RE.test(l);   // «Page 1 of 5» مش نص المحاضرة
        });
        var txt = lines.length
            ? lines.map(function (line, i) {
                var rtl = /[\u0600-\u06FF]/.test(line);
                var isH = looksHeading(line, lines[i + 1], lines[i - 1]);
                return '<p dir="' + (rtl ? 'rtl' : 'ltr') + '"' + (isH ? ' class="h"' : '') + '>' + esc(line) + '</p>';
            }).join('')
            : '<p class="muted small">ما في نص في الصفحة دي.</p>';
        var vis = p.visual
            ? '<figure class="pg-visual" data-visual="' + p.no + '"><div class="ph">بنحمّل صورة الصفحة…</div></figure>'
            : '';
        return '<section class="pg" data-page="' + p.no + '">' + head + '<div class="pg-text">' + txt + '</div>' + vis + '</section>';
    }

    /* ---------- أسئلة مرشحة من نص المحاضرة نفسه ---------- */

    function splitSentences(t) {
        var out = [], cur = '';
        for (var i = 0; i < t.length; i++) {
            cur += t[i];
            if ('.!?؟'.indexOf(t[i]) !== -1 && (i + 1 >= t.length || /\s/.test(t[i + 1]))) {
                if (cur.trim()) out.push(cur.trim());
                cur = '';
            }
        }
        if (cur.trim()) out.push(cur.trim());
        return out;
    }

    function buildQuestions(pages) {
        var qs = [], seen = {};
        function push(q, a, page) {
            var k = norm(q).slice(0, 40);
            if (!a || a.length < 14 || seen[k]) return;
            seen[k] = 1;
            qs.push({ q: q, a: a, page: page });
        }
        pages.forEach(function (p) {
            var text = String(p.text || '');
            if (!text) return;
            var sentences = splitSentences(text.replace(/\n+/g, ' '));
            sentences.forEach(function (s) {
                var m = s.match(/^(.{5,90}?)\s+(is defined as|refers to|is a |is an |means |هو |هي |يعني |عبارة عن)\s*(.{15,220})$/i);
                if (m) push('عرّف: ' + m[1].trim() + '؟', s, p.no);
                var c = s.match(/^(.{5,80}?)\s+(is caused by|are caused by|causes |cause |due to|نتيجة |بسبب |أسباب )\s*(.{12,220})$/i);
                if (c) push('شنو سبب/أسباب: ' + c[1].trim() + '؟', s, p.no);
                var k2 = s.match(/^(.{5,80}?)\s+(is classified into|are classified into|types of|classified as|أنواع |يقسم |تنقسم |تصنيف )\s*(.{12,220})$/i);
                if (k2) push('اذكر أنواع/تصنيف: ' + k2[1].trim() + '؟', s, p.no);
            });
            var lines = text.split('\n');
            var heading = '';
            for (var h = 0; h < lines.length; h++) {
                if (looksHeading(lines[h], lines[h + 1])) { heading = lines[h].trim(); break; }
            }
            var group = [];
            function flush() {
                if (group.length >= 3) {
                    push(heading ? ('اذكر النقاط اللي تحت عنوان ' + heading) : ('اذكر ' + arNum(group.length) + ' نقط من صفحة ' + arNum(p.no)),
                        group.join(' · '), p.no);
                }
                group = [];
            }
            lines.forEach(function (ln) {
                if (/^\s*([0-9٠-٩]+|[•\-–*])[.)\-–]?\s+\S/.test(ln)) {
                    group.push(ln.replace(/^\s*([0-9٠-٩]+|[•\-–*])[.)\-–]?\s+/, '').trim());
                } else flush();
            });
            flush();
        });
        return qs.slice(0, 12);
    }

    function questionsBlock(pages) {
        var qs = buildQuestions(pages);
        if (!qs.length) return '';
        return '<section class="pg qs"><div class="pg-head"><span>أسئلة مرشحة</span><span class="chip ocr">من نص المحاضرة</span></div>' +
            '<p class="hintline">الأسئلة دي متولّدة من نص المحاضرة نفسه على جهازك — مش من الدكتور، ومش توقّع حقيقي للامتحان. استخدمها للمراجعة، والإجابة ورقم صفحتها تحت كل سؤال.</p>' +
            qs.map(function (x, i) {
                return '<details class="q"><summary><span class="qn">' + arNum(i + 1) + '</span>' + esc(x.q) + '</summary>' +
                    '<div class="qa"><p>' + esc(x.a) + '</p><small>صفحة ' + arNum(x.page) + '</small></div></details>';
            }).join('') + '</section>';
    }

    /* ---------- «كمّل قراءتك»: آخر ٣ محاضرات ومكان الوقوف ---------- */
    var RECENT_KEY = 'md_recent_v1';
    var RECENT_MAX = 3;

    function readRecent() {
        try {
            var raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
            if (!Array.isArray(raw)) return [];
            return raw.filter(function (r) { return r && r.id; }).slice(0, RECENT_MAX);
        } catch (e) { return []; }
    }

    function writeRecent(list) {
        try { localStorage.setItem(RECENT_KEY, JSON.stringify((list || []).slice(0, RECENT_MAX))); } catch (e) { }
    }

    function recentFor(id) {
        var list = readRecent();
        for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
        return null;
    }

    function saveReading(lecture, page, offset) {
        if (!lecture || !lecture.id || !page) return;
        var list = readRecent().filter(function (r) { return r.id !== lecture.id; });
        list.unshift({
            id: lecture.id, title: lecture.title, subject: lecture.subject,
            doctor: lecture.doctor, page: Number(page),
            offset: Math.max(0, Math.round(offset || 0)), at: Date.now()
        });
        writeRecent(list);
    }

    function dropRecent(id) {
        writeRecent(readRecent().filter(function (r) { return r.id !== id; }));
    }

    var readerLecture = null, readerTimer = null;

    function readerPos() {
        var body = document.getElementById('reader-body');
        if (!body) return null;
        var blocks = body.querySelectorAll('.pg[data-page]');
        if (!blocks.length) return null;
        var bodyTop = body.getBoundingClientRect().top;
        var best = blocks[0], bestTop = 0;
        for (var i = 0; i < blocks.length; i++) {
            var t = blocks[i].getBoundingClientRect().top - bodyTop + body.scrollTop;
            if (t <= body.scrollTop + 12) { best = blocks[i]; bestTop = t; }
            else break;
        }
        return { page: Number(best.getAttribute('data-page')), offset: body.scrollTop - bestTop };
    }

    function rememberHere() {
        if (!readerLecture) return;
        var pos = readerPos();
        if (pos) saveReading(readerLecture, pos.page, pos.offset);
    }

    function recentSection() {
        var list = readRecent();
        if (!list.length) return '';
        var cards = list.map(function (r) {
            var meta = [r.subject, 'صفحة ' + arNum(r.page)].filter(Boolean).join(' · ');
            return '<button class="row recent" data-resume="' + esc(r.id) + '">' +
                '<span class="t"><b>' + esc(r.title) + '</b><small>' + esc(meta) + '</small></span>' +
                '<span class="resume-chip">كمّل</span></button>';
        }).join('');
        return '<div class="section recent-sec">' +
            '<div class="section-head"><h2>كمّل قراءتك</h2>' +
            '<button class="more" data-clear-recent>مسح</button></div>' +
            '<div class="list">' + cards + '</div></div>';
    }

    async function openReader(lecture, pageNo, offset) {
        var el = document.getElementById('reader');
        if (!el) return;
        readerUrls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) { } });
        readerUrls = [];
        if (readerObs) { readerObs.disconnect(); readerObs = null; }
        if (readerSweep) {
            var oldBody = document.getElementById('reader-body');
            if (oldBody) oldBody.removeEventListener('scroll', readerSweep);
            readerSweep = null;
        }
        el.hidden = false;
        el.classList.remove('open');
        requestAnimationFrame(function () { el.classList.add('open'); });
        document.body.style.overflow = 'hidden';
        readerLecture = lecture;
        var resume = (pageNo || offset) ? null : recentFor(lecture.id);
        if (resume && !pageNo) { pageNo = resume.page; offset = resume.offset; }
        document.getElementById('reader-title').textContent = lecture.title;
        document.getElementById('reader-sub').textContent = subjectFull(lecture.subject) + ' · ' + lecture.doctor;
        var body = document.getElementById('reader-body');
        body.innerHTML = '<p class="hint">بنحمّل النص…</p>';
        var pages;
        try {
            pages = await getPages(lecture);
        } catch (e) {
            body.innerHTML = '<div class="empty"><b>ما قدرنا نجيب النص</b>' + esc(e.message || 'الشبكة قطعت') + '</div>';
            return;
        }
        if (!pages.length) {
            body.innerHTML = '<div class="empty"><b>ما في نص محفوظ للمحاضرة دي</b>لو فيها ملف أصلي، افتحه من الورقة.</div>';
            return;
        }
        body.innerHTML = textStatusNote(lecture, pages) + pages.map(function (pg) { return pageBlock(pg, pages.length); }).join('') + questionsBlock(pages);
        body.scrollTop = 0;
        lazyVisuals(lecture, body, pages);
        if (pageNo) {
            var target = body.querySelector('[data-page="' + pageNo + '"]');
            if (target) {
                var bodyTop = body.getBoundingClientRect().top;
                var pageTop = target.getBoundingClientRect().top - bodyTop + body.scrollTop;
                body.scrollTop = Math.max(0, pageTop + (Number(offset) || 0));
            }
        }
        saveReading(lecture, pageNo || 1, offset || 0);
    }

    function lazyVisuals(lecture, root, pages) {
        var figs = root.querySelectorAll('[data-visual]');
        if (!figs.length) return;
        var byNo = {};
        pages.forEach(function (p) { byNo[p.no] = p; });
        function fill(fig) {
            if (fig.getAttribute('data-done')) return;
            fig.setAttribute('data-done', '1');
            var no = Number(fig.getAttribute('data-visual'));
            getVisual(lecture, byNo[no]).then(function (blob) {
                if (!blob) { fig.innerHTML = '<div class="ph">الصورة مش موجودة</div>'; return; }
                var url = URL.createObjectURL(blob);
                readerUrls.push(url);
                fig.innerHTML = '<img alt="صفحة ' + no + '" src="' + url + '">';
            });
        }
        // احتياطي: أي صورة قريبة من الشاشة بتتحمّل مع التمرير، حتى لو المتصفح ما نبّهش
        function sweep() {
            var box = root.getBoundingClientRect();
            var lo = box.top - 600, hi = box.top + root.clientHeight + 600;
            for (var i = 0; i < figs.length; i++) {
                if (figs[i].getAttribute('data-done')) continue;
                var r = figs[i].getBoundingClientRect();
                if (r.top < hi && r.bottom > lo) fill(figs[i]);
            }
        }
        readerSweep = sweep;
        root.addEventListener('scroll', sweep, { passive: true });
        if ('IntersectionObserver' in window) {
            readerObs = new IntersectionObserver(function (entries) {
                entries.forEach(function (en) {
                    if (en.isIntersecting) { fill(en.target); readerObs.unobserve(en.target); }
                });
            }, { rootMargin: '500px' });
            for (var i = 0; i < figs.length; i++) readerObs.observe(figs[i]);
        }
        sweep();
    }

    function closeReader() {
        var el = document.getElementById('reader');
        if (!el) return;
        rememberHere();
        readerLecture = null;
        el.classList.remove('open');
        setTimeout(function () { if (!el.classList.contains('open')) el.hidden = true; }, 280);
        document.body.style.overflow = '';
        if (readerObs) { readerObs.disconnect(); readerObs = null; }
        if (readerSweep) {
            var rb = document.getElementById('reader-body');
            if (rb) rb.removeEventListener('scroll', readerSweep);
            readerSweep = null;
        }
        readerUrls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) { } });
        readerUrls = [];
        document.getElementById('reader-body').innerHTML = '';
    }

    /* بحث جوّا نصوص المحاضرات: المحفوظ على الجهاز أول، وبعدين السيرفر */
    async function runTextSearch(q) {
        var nq = window.MDCore ? MDCore.normSearch(q) : '';
        if (nq.length < 3) { state.textHits = []; return; }
        var hits = [], seen = {};
        for (var i = 0; i < state.lectures.length; i++) {
            var l = state.lectures[i];
            if (!isDownloaded(l) || !hasText(l)) continue;
            var pages = [];
            try { pages = await getPages(l); } catch (e) { continue; }
            for (var j = 0; j < pages.length; j++) {
                var normText = MDCore.normSearch(pages[j].text);
                var at = normText.indexOf(nq);
                if (at === -1) continue;
                var k = l.id + ':' + pages[j].no;
                if (seen[k]) continue;
                seen[k] = 1;
                hits.push({
                    lecture_id: l.id, page_no: pages[j].no,
                    snippet: normText.slice(Math.max(0, at - 50), at + nq.length + 90)
                });
            }
        }
        if (navigator.onLine && api.isSignedIn) {
            try {
                var rows = await api.searchPages(q);
                (rows || []).forEach(function (r) {
                    var k2 = r.lecture_id + ':' + r.page_no;
                    if (seen[k2]) return;
                    seen[k2] = 1;
                    hits.push({ lecture_id: r.lecture_id, page_no: r.page_no, snippet: r.snippet });
                });
            } catch (e) { /* بنكمل بالمحفوظ */ }
        }
        state.textHits = hits.slice(0, 40);
    }

    /* ------------------------- المراجعة ------------------------- */

    async function approve(lecture) {
        var btn = document.querySelector('[data-approve]');
        if (btn) btn.disabled = true;
        try {
            await api.updateLecture(lecture.id, {
                title: document.getElementById('ed-title').value.trim(),
                doctor: document.getElementById('ed-doctor').value.trim(),
                year: lecture.year || 'clinical',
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

        if (target.closest('[data-reader-close]')) { closeReader(); return; }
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
                    var loginEmail = email;
                    if (email.indexOf('@') === -1) {
                        btn.textContent = 'بنتأكد…';
                        loginEmail = await api.resolveLogin(email, pass);
                        if (!loginEmail) {
                            state.authError = 'اسم المستخدم أو كلمة السر غلط.';
                            render();
                            return;
                        }
                    }
                    await api.signIn(loginEmail, pass);
                }
                await boot();
                if (state.authMode === 'signup' && api.isSignedIn && !(api.user.profile && api.user.profile.username)) {
                    location.hash = '#/account';
                    toast('حسابك جاهز. اختار اسم مستخدم تقدر تدخل بيه بعدين.');
                }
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

        var readBtn = target.closest('[data-read]');
        if (readBtn) {
            var lecR = findLecture(readBtn.getAttribute('data-read'));
            if (lecR) {
                var pg = Number(readBtn.getAttribute('data-page')) || 0;
                if (!sheet.hidden) closeSheet();
                openReader(lecR, pg);
            }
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
                await saveLecture(lec6, function (p) { dlBtn.textContent = 'بينزل… ' + Math.round(p * 100) + '%'; });
                toast('تم التحميل. بتفتح بدون إنترنت.');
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
            var sure = await askSheet('تحذف كل التحميلات؟', 'كل المحاضرات المحفوظة على الجهاز بتتشال. تقدر تنزّلها تاني في أي وقت.', 'احذف', true);
            if (!sure) return;
            await clearAllFiles();
            toast('اتحذف كل شي');
            render();
            return;
        }

        if (target.closest('[data-save-username]')) { saveUsername(); return; }

        if (target.closest('[data-install]')) { promptInstall(); return; }

        if (target.closest('[data-fab-add]')) { location.hash = '#/add'; return; }

        if (target.closest('[data-clear-recent]')) {
            writeRecent([]);
            render();
            toast('اتمسح. أول ما تفتح محاضرة بترجع هنا.');
            return;
        }

        var resumeBtn = target.closest('[data-resume]');
        if (resumeBtn) {
            var rid = resumeBtn.getAttribute('data-resume');
            var rlec = findLecture(rid);
            if (!rlec) {
                dropRecent(rid);
                render();
                toast('المحاضرة دي مش متاحة هسع.');
                return;
            }
            openReader(rlec);
            return;
        }
    });

    document.addEventListener('keydown', function (ev) {
        if (ev.key !== 'Escape') return;
        var rd = document.getElementById('reader');
        if (rd && !rd.hidden) { closeReader(); return; }
        if (!sheet.hidden) closeSheet();
    });

    var qTimer, qTextTimer;
    qInput.addEventListener('input', function () {
        state.q = qInput.value;
        qClear.hidden = !qInput.value;
        clearTimeout(qTimer);
        qTimer = setTimeout(render, 110);
        clearTimeout(qTextTimer);
        var q = state.q.trim();
        if (q.length < 3) { state.textHits = []; return; }
        qTextTimer = setTimeout(function () {
            runTextSearch(q).then(function () {
                if (state.q.trim() === q) render();
            });
        }, 550);
    });
    qClear.addEventListener('click', function () {
        qInput.value = ''; state.q = ''; state.textHits = []; qClear.hidden = true; render(); qInput.focus();
    });

    window.addEventListener('hashchange', function () {
        if (!sheet.hidden) closeSheet();
        if (state.q) { state.q = ''; qInput.value = ''; qClear.hidden = true; }
        render();
    });

    function updateNet() {
        document.getElementById('net-bar').hidden = navigator.onLine;
    }
    window.addEventListener('online', function () { updateNet(); flushViews(); if (api.isSignedIn) loadAll().then(render); });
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

    var SPLASH_AT = Date.now();          // شاشة البداية تفضل ظاهرة شوية بدل ما ترمش
    function hideSplash() {
        var el = document.getElementById('splash');
        if (!el) return;
        var wait = Math.max(0, 750 - (Date.now() - SPLASH_AT));
        setTimeout(function () {
            requestAnimationFrame(function () {
                el.classList.add('gone');
                setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 450);
            });
        }, wait);
    }

    async function boot() {
        detectEdgeToEdge();
        updateNet();
        if (api.mode === 'unconfigured') { render(); return; }
        if (api.isSignedIn) {
            try { await api.loadProfile(); } catch (e) { /* نكمّل بالبيانات اللي معانا */ }
            await loadAll();
        }
        render();
        flushViews();
        hideSplash();
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('sw.js').catch(function () { /* بدون أوفلاين */ });
        }
    }

    boot();
})();
