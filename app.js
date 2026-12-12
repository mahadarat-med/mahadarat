/* محاضرات كلية الطب — التطبيق (بدون أي مكتبة خارجية) */
(function () {
    'use strict';

    window.__MEDORIA_BUILD = 'v81';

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
        image: { label: 'صورة', cls: 'pdf' },
        sheet: { label: 'شيت', cls: 'slides' }
    };

    /* الشيت مش محاضرة: ما بيتحسبش في عدّاد المحاضرات ولا في قوائم الدكاترة */
    function isSheet(l) { return String((l && l.kind) || '').toLowerCase() === 'sheet'; }
    /* ملفات أقسام الحالات (زي Obse and Gyne) مش محاضرات: ما بتتحسبش في العدد ولا في «ملفات أخرى» */
    function isCaseDoc(l) { return !!(l && String(l.section || '').trim()); }
    var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    var FILES_CACHE = 'lecture-files-v2';
    var LIST_PREFIX = 'mt.list.';

    /* لو الجلسة انتهت في نص الشغل (توكن قديم وتجديده فشل): بنرجّع شاشة الدخول
       على طول، وما بنسيبش المكتبة تعرض قائمة قديمة كأنها الحقيقية. */
    if (window.api) {
        window.api.onExpired = function () {
            state.authMode = 'login';
            state.authNotice = 'انتهت جلستك. سجّل الدخول تاني عشان المكتبة ترجع.';
            state.lectures = [];
            state.cachedList = false;
            state.queue = [];
            state.mine = [];
            try { render(); } catch (e) { /* بنكمل */ }
        };
    }

    /* أسماء الأقسام بالإنجليزي — مكان واحد، أي تغيير هنا بيمشي على كل الشاشات */
    var CASE_LABEL = 'Cases & Problems';
    var SEC_EN = { materials: 'Medical Materials', cases: CASE_LABEL };
    var SEC_LABEL = { materials: 'المواد الطبية', cases: CASE_LABEL };
    /* وصف قسم Cases & Problems — مكان واحد */
    var CASE_DESC = 'حالات سريرية ومشكلات طبية يدرسها الطلاب والأطباء ويناقشونها للوصول إلى التشخيص ووضع الخطة العلاجية.';
    /* نصوص مكان الكتابة في فورم الحالة — مكان واحد */
    var CASE_PH = {
        title: 'مثال: ألم أسفل البطن الحاد',
        body: 'وصف الحالة السريرية'
    };

    var state = {
        lectures: [],
        mine: [],
        queue: [],
        profiles: {},
        broadcast: null,
        downloaded: new Set(),
        q: '',
        authMode: 'login',
        authError: '',
        authNotice: '',
        resetEmail: '',
        recoveryActive: false,
        favs: new Set(),
        trending: [],
        cases: [],
        cachedList: false,
        textHits: [],
        byYear: {},
        bySubject: {},
        saved: new Set(),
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
    var updEl = document.getElementById('updbar');
    var updBtn = document.getElementById('upd-btn');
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
        /* أرقام لاتينية في كل العدادات: ٣٨ كانت بتتقري غلط، فبقينا نكتب 38 */
        return String(n);
    }

    /* كلمة المعدود بالعربي: مفرد / مثنى / جمع — عشان «٢ مواد» ما تطلع */
    function arWord(n, one, two, few) {
        if (n === 1) return one;
        if (n === 2) return two;
        return few;
    }
    function subjWord(n) { return arWord(n, 'مادة', 'مادتين', 'مواد'); }
    /* عدد المحاضرات المنشورة (بدون المخفية) — نفس الرقم اللي بيشوفه الطالب */
    function visibleCount() {
        var n = 0;
        for (var i = 0; i < state.lectures.length; i++) {
            var l = state.lectures[i];
            if (!l.hidden && !isSheet(l) && !isCaseDoc(l)) n++;
        }
        return n;
    }
    function visibleOf(list) {
        return (list || []).filter(function (l) { return !l.hidden; });
    }
    /* عدد المواد اللي فيها محاضرات منشورة فعلاً */
    function subjectsWithContent() {
        return (CFG.SUBJECTS || []).filter(function (s) { return (state.bySubject[s.name] || 0) > 0; }).length;
    }
    function subjPhrase(n) {
        if (n === 1) return 'في مادة واحدة';
        if (n === 2) return 'في مادتين';
        return 'في ' + arNum(n) + ' مواد';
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

    // رقم إصدار كاش المحتوى: أي تغيير في شكل أو معنى المخزّن لازم يزيد الرقم ده،
    // عشان أي محاضرة محفوظة بنسخة قديمة تتجاهل وتتجاب من جديد.
    var TEXT_VER = 3;

    function textKeyFor(lecture) {
        return location.origin + '/__text' + TEXT_VER + '/' + lecture.id;
    }

    function visualKeyFor(lecture, no) {
        return location.origin + '/__visual' + TEXT_VER + '/' + lecture.id + '/' + no;
    }

    // بصمة محتوى المحاضرة: بتتغيّر في الداتابيز كل مرة صفحات المحاضرة تتغيّر
    function stampOf(lecture) {
        if (!lecture) return '';
        if (lecture.pages_version) return String(lecture.pages_version);
        return [lecture.text_pages || 0, lecture.visual_pages || 0, lecture.text_chars || 0].join('/');
    }

    // صف من الداتابيز -> صفحة في القارئ. النوع الافتراضي نص، والصورة بس لما النوع image.
    function pageFromRow(r) {
        if (!r) return null;
        var no = Number(r.page_no != null ? r.page_no : r.no);
        if (!no) return null;
        var src = String(r.source || 'text').toLowerCase();
        var text = String(r.text || '');
        // أي صفحة عندها صورة (سلايد) بنعرضها كالصفحة الأساسية، والنص بيفضل تحتها
        var visual = r.visual_path || r.visual || null;
        if (!visual && !text.trim()) return null;
        return { no: no, text: text, source: src, visual: visual };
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

    /* علامة «محفوظة» في القائمة من غير ما نعيد رسم الشاشة */
    function markRowSaved(id) {
        try {
            var row = document.querySelector('[data-lecture="' + id + '"]');
            if (!row || row.querySelector('.off-badge')) return;
            var span = document.createElement('span');
            span.className = 'off-badge';
            span.title = 'محفوظة — بتفتح بدون إنترنت';
            span.setAttribute('aria-label', 'محفوظة — بتفتح بدون إنترنت');
            span.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 20h14"/></svg>';
            var fav = row.querySelector('.fav');
            if (fav && fav.parentNode === row) row.insertBefore(span, fav); else row.appendChild(span);
        } catch (e) { /* بنكمل */ }
    }

    /* المحاضرات اللي نصها محفوظ على الجهاز — للعلامة الصغيرة في القائمة */
    async function refreshSavedText() {
        if (!('caches' in window)) return;
        try {
            var cache = await caches.open(FILES_CACHE);
            var keys = await cache.keys();
            var ids = new Set();
            var stale = [];
            keys.forEach(function (r) {
                var m = r.url.match(new RegExp('/__text' + TEXT_VER + '/([0-9a-f-]{36})', 'i'));
                if (m) { ids.add(m[1]); return; }
                // مخزّن من نسخة قديمة: بنشيله عشان ما يتقدّمش لمحاضرة بصفحات قديمة
                if (/\/__(text|visual)\//i.test(r.url)) stale.push(r);
            });
            state.saved = ids;
            for (var i = 0; i < stale.length; i++) { try { await cache.delete(stale[i]); } catch (e) { } }
        } catch (e) { /* التخزين مقفول */ }
    }

    // نص المحاضرة: من الكاش لو محفوظ، وإلا من الداتابيز وبيتحفظ على الجهاز
    async function getPages(lecture) {
        var stamp = stampOf(lecture);
        var cached = null;
        try {
            var cache = await caches.open(FILES_CACHE);
            var hit = await cache.match(textKeyFor(lecture));
            if (hit) {
                var payload = await hit.json();
                if (payload && payload.v === TEXT_VER && Array.isArray(payload.pages)) {
                    cached = payload.pages.map(pageFromRow).filter(Boolean);
                    if (payload.stamp && payload.stamp === stamp) return cached;   // نفس المحتوى
                }
            }
        } catch (e) { }
        var rows;
        try {
            rows = await api.getPages(lecture.id);
        } catch (e) {
            if (cached) return cached;      // بدون إنترنت: بنستخدم اللي على الجهاز
            throw e;
        }
        var pages = (rows || []).map(pageFromRow).filter(Boolean);
        try {
            var c2 = await caches.open(FILES_CACHE);
            await c2.put(textKeyFor(lecture), new Response(JSON.stringify({ v: TEXT_VER, stamp: stamp, pages: pages }), {
                headers: { 'Content-Type': 'application/json' }
            }));
            state.saved.add(lecture.id);
            markRowSaved(lecture.id);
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
            var url = /^https?:/i.test(page.visual) ? page.visual : new URL(page.visual, location.href).href;
            var res = await fetch(url, { credentials: 'omit' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            var blob = await res.blob();
            await cache.put(visualKeyFor(lecture, page.no), new Response(blob, {
                headers: { 'Content-Type': blob.type || 'image/jpeg' }
            }));
            return blob;
        } catch (e) { return null; }
    }

    // بنحمّل صور المحاضرة كلها في الخلفية بعد ما تفتح، عشان تشتغل كاملة بدون إنترنت
    var prefetching = {};
    function prefetchVisuals(lecture, pages) {
        var list = (pages || []).filter(function (p) { return p.visual; });
        if (!list.length || prefetching[lecture.id]) return;
        prefetching[lecture.id] = true;
        var i = 0;
        function step() {
            if (i >= list.length || !navigator.onLine) { delete prefetching[lecture.id]; return; }
            var pg = list[i++];
            getVisual(lecture, pg).then(function () { setTimeout(step, 80); }, function () { setTimeout(step, 80); });
        }
        setTimeout(step, 900);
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
            if (l.hidden || isSheet(l)) return;
            if (!isCaseDoc(l)) state.bySubject[l.subject] = (state.bySubject[l.subject] || 0) + 1;
        });
    }

    async function loadAll() {
        state.cachedList = false;
        try {
            state.lectures = (await api.listApproved()) || [];
            cacheList(state.lectures);
        } catch (e) {
            if (e && e.auth) {
                // الجلسة انتهت: ما بنعرضش قائمة قديمة كأنها المكتبة الحقيقية.
                // بنرجّع شاشة الدخول ورسالة واضحة.
                state.lectures = [];
                state.cachedList = false;
                state.authMode = 'login';
                state.authNotice = 'انتهت جلستك. سجّل الدخول تاني عشان المكتبة ترجع.';
            } else {
                var cached = readCachedList();
                state.lectures = cached || [];
                state.cachedList = !!cached;
            }
        }
        try { state.mine = (await api.listMine()) || []; } catch (e) { state.mine = []; }
        try { state.favs = new Set((await api.myFavorites()) || []); } catch (e) { state.favs = new Set(); }
        try { state.trending = (await api.trending(8)) || []; } catch (e) { state.trending = []; }
        try { state.cases = (await api.listCases()) || []; } catch (e) { state.cases = []; }
        try { state.doctors = (await api.listDoctors()) || []; } catch (e) { state.doctors = []; }
        if (api.isAdmin) {
            try { state.queue = (await api.listQueue()) || []; } catch (e) { state.queue = []; }
            try { state.users = (await api.listUsers()) || []; } catch (e) { state.users = []; }
        } else {
            state.queue = [];
        }
        // أسماء اللي أضافوا المحاضرات — بتظهر لكل الأعضاء مش للمشرف بس
        try {
            var rows = (await api.listProfiles()) || [];
            state.profiles = {};
            rows.forEach(function (p) { state.profiles[p.id] = p.full_name || 'عضو'; });
            try { localStorage.setItem('mt.profiles', JSON.stringify(state.profiles)); } catch (e2) { }
        } catch (e) {
            try { state.profiles = JSON.parse(localStorage.getItem('mt.profiles') || '{}'); } catch (e3) { state.profiles = {}; }
        }
        // آخر رسالة من المشرف (بتظهر جوّا التطبيق كمان لو الإشعارات مقفولة)
        try {
            var bcs = (await api.latestBroadcast()) || [];
            state.broadcast = bcs[0] || null;
        } catch (e) { state.broadcast = null; }
        recompute();
        await refreshDownloaded();
    }

    /* ------------------------- شاشة الدخول ------------------------- */

    /* أيقونات العين (Material Symbols/Icons الرسمية) */
    var EYE_ON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M12 6c-3.79 0-7.17 2.13-8.82 5.5 1.65 3.37 5.03 5.5 8.82 5.5s7.17-2.13 8.82-5.5C19.17 8.13 15.79 6 12 6zm0 9.5c-2.21 0-4-1.79-4-4s1.79-4 4-4 4 1.79 4 4-1.79 4-4 4zm0-6.5c-1.38 0-2.5 1.12-2.5 2.5s1.12 2.5 2.5 2.5 2.5-1.12 2.5-2.5-1.12-2.5-2.5-2.5z"/></svg>';
    var EYE_OFF = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"/></svg>';

    function viewAuth() {
        var signup = state.authMode === 'signup';
        if (state.authMode === 'forgot' || state.authMode === 'forgot-sent') return viewForgot();
        var demoHint = api.mode === 'demo'
            ? '<div class="notice small"><span>وضع العرض المحلي: حساب المشرف admin@demo.test وكلمة السر demo1234، وحساب طالب sara@demo.test بنفس الكلمة.</span></div>'
            : '';
        return '<div class="auth">' +
            '<div class="auth-head">' +
            '<div class="auth-logo"><img src="icons/mark-96.png" alt="Medoria" width="64" height="64"></div>' +
            '<h1 class="page-title">Medoria</h1>' +
            '<p class="page-sub">الحقيبة الطبية — محاضرات ' + esc(CFG.FACULTY_NAME || 'كلية الطب') + '</p>' +
            '</div>' +
            '<div class="auth-card">' +
            '<div class="seg">' +
            '<button class="seg-btn' + (signup ? '' : ' active') + '" data-auth-mode="login">دخول</button>' +
            '<button class="seg-btn' + (signup ? ' active' : '') + '" data-auth-mode="signup">حساب جديد</button>' +
            '</div>' +
            (signup ? '<div class="field"><label for="f-name">الاسم</label><input id="f-name" autocomplete="name" placeholder="اسمك الكامل"></div>' : '') +
            '<div class="field"><label for="f-email">البريد أو اسم المستخدم</label>' +
            '<input id="f-email" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" dir="ltr" placeholder="name@example.com">' +
            '<p class="hintline">بالبريد أو باسم المستخدم.</p></div>' +
            '<div class="field pw-field"><label for="f-pass">كلمة السر</label>' +
            '<input id="f-pass" type="password" autocomplete="current-password" dir="ltr" placeholder="••••••••">' +
            '<button type="button" class="pw-eye" data-pw-eye aria-label="إظهار كلمة السر" aria-pressed="false">' +
            '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M12 6c-3.79 0-7.17 2.13-8.82 5.5 1.65 3.37 5.03 5.5 8.82 5.5s7.17-2.13 8.82-5.5C19.17 8.13 15.79 6 12 6zm0 9.5c-2.21 0-4-1.79-4-4s1.79-4 4-4 4 1.79 4 4-1.79 4-4 4zm0-6.5c-1.38 0-2.5 1.12-2.5 2.5s1.12 2.5 2.5 2.5 2.5-1.12 2.5-2.5-1.12-2.5-2.5-2.5z"/></svg>' +
            '</button></div>' +
            '<div class="auth-row"><button type="button" class="auth-link" data-forgot>نسيت كلمة المرور؟</button></div>' +
            (state.authError ? '<p class="form-error">' + esc(state.authError) + '</p>' : '') +
            (state.authNotice ? '<p class="form-ok">' + esc(state.authNotice) + '</p>' : '') +
            '<button class="btn primary block" data-auth-submit>' + (signup ? 'اعمل حساب' : 'دخول') + '</button>' +
            '<p class="auth-foot">الدخول بحساب ' + esc(CFG.FACULTY_NAME || 'كلية الطب') + ' بس.</p>' +
            '</div>' +
            demoHint +
            '</div>';
    }

    /* نسيت كلمة المرور: نطلب البريد، والخادم يبعت رابط. ما بنقول لو البريد
       مسجل ولا لا — نفس الرد في الحالتين. */
    function viewForgot() {
        var sent = state.authMode === 'forgot-sent';
        return '<div class="auth">' +
            '<div class="auth-head">' +
            '<div class="auth-logo"><img src="icons/mark-96.png" alt="Medoria" width="64" height="64"></div>' +
            '<h1 class="page-title">نسيت كلمة المرور</h1>' +
            '<p class="page-sub">بنبعت ليك رابط على بريدك، تفتحه وتحط كلمة سر جديدة.</p>' +
            '</div>' +
            '<div class="auth-card">' +
            (sent
                ? '<p class="auth-lead">لو البريد دا مسجل عندنا، وصلك رابط فيه زر «استعادة كلمة السر». افتحه من نفس التلفون دا وكمّل.</p>' +
                '<div class="notice small"><span>ما لقيت الرسالة؟ شوف مجلد الـspam، أو جرّب تاني بعد شوية. لو حسابك مسجل ببريد ما بتقدر تفتحه، كلّم مشرف المكتبة.</span></div>' +
                '<button class="btn block" data-back-login>رجوع للدخول</button>'
                : '<div class="field"><label for="f-reset-email">البريد اللي سجلت بيه</label>' +
                '<input id="f-reset-email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" dir="ltr" placeholder="name@example.com" value="' + esc(state.resetEmail || '') + '">' +
                '<p class="hintline">حتى لو بتدخل باسم مستخدم، اكتب البريد اللي سجلت بيه الحساب.</p></div>' +
                (state.authError ? '<p class="form-error">' + esc(state.authError) + '</p>' : '') +
                '<button class="btn primary block" data-send-reset>ابعت لي الرابط</button>' +
                '<p class="hintline" style="margin-top:10px;text-align:center">لو الرسالة ما ظهرت، شوف الـSpam.</p>' +
                '<button class="btn block" data-back-login>رجوع للدخول</button>') +
            '</div>' +
            '</div>';
    }

    /* شاشة كلمة السر الجديدة — بتفتح بس من رابط الاستعادة. */
    function viewResetPassword() {
        return '<h1 class="page-title">كلمة سر جديدة</h1>' +
            '<p class="page-sub">اختار كلمة سر جديدة لحسابك. بعد الحفظ، القديمة ما بتشتغل.</p>' +
            '<div class="card">' +
            '<div class="field"><label for="np-1">كلمة السر الجديدة</label>' +
            '<input id="np-1" type="password" autocomplete="new-password">' +
            '<p class="hintline" id="np-hint">٨ حروف على الأقل.</p></div>' +
            '<div class="field"><label for="np-2">كرّرها</label>' +
            '<input id="np-2" type="password" autocomplete="new-password"></div>' +
            '<p class="form-error" id="np-error" hidden></p>' +
            '<button class="btn primary block" data-save-newpass>احفظ كلمة السر</button></div>' +
            '<p class="muted small">لو دا ما حسابك، <button type="button" class="auth-link inline" data-sign-out>اخرج من هنا</button>.</p>';
    }

    async function saveNewPassword() {
        var a = document.getElementById('np-1');
        var b = document.getElementById('np-2');
        var btn = document.querySelector('[data-save-newpass]');
        var hint = document.getElementById('np-hint');
        var err = document.getElementById('np-error');
        if (!a || !b) return;
        var next = a.value || '';
        if (err) err.hidden = true;
        if (hint) hint.hidden = false;
        function fail(msg) {
            if (hint) hint.hidden = true;
            if (err) { err.hidden = false; err.textContent = msg; }
        }
        if (next.length < 8) { fail('كلمة السر قصيرة: ٨ حروف على الأقل.'); return; }
        if (next !== b.value) { fail('كلمتين السر ما متطابقتين.'); return; }
        if (btn) { btn.disabled = true; btn.textContent = 'بنحفظ…'; }
        try {
            await api.setNewPassword(next);
            state.recoveryActive = false;
            toast('كلمة السر اتغيرت. استخدمها من بعد دا.');
            location.hash = '#/';
            await boot();
        } catch (e) {
            var msg = String(e && e.message || '');
            if (/expired|invalid|jwt/i.test(msg)) msg = 'الرابط دا انتهى. اطلب رابط جديد من شاشة الدخول.';
            else if (/short|at least/i.test(msg)) msg = 'كلمة السر قصيرة: ٨ حروف على الأقل.';
            fail(msg || 'ما قدرنا نحفظ كلمة السر. جرّب تاني.');
            if (btn) { btn.disabled = false; btn.textContent = 'احفظ كلمة السر'; }
        }
    }

    function viewUnconfigured() {
        return '<div class="auth">' +
            '<h1 class="page-title">التطبيق ما متظبّط</h1>' +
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
            '<span>' + arNum(Number(l.view_count) || 0) + '</span></span>';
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

    var HEART_ON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';
    var HEART_OFF = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55l-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z"/></svg>';

    function favButton(id) {
        var on = state.favs.has(id);
        return '<span class="fav' + (on ? ' on' : '') + '" role="button" tabindex="0" data-fav="' + esc(id) + '"' +
            ' aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + (on ? 'شيلها من المفضلة' : 'ضيفها للمفضلة') + '">' +
            (on ? HEART_ON : HEART_OFF) + '</span>';
    }

    /* رائج الآن: نفس المحاضرات المنشورة، مرتّبة بدرجة = مرات الفتح + ٣ × القلوب. */
    function trendingRows() {
        return (state.trending || []).map(function (t) {
            var l = findLecture(t.lecture_id);
            if (!l) return '';
            return lectureRow(l, { subject: true, hearts: Number(t.hearts) || 0 });
        }).join('');
    }

    function trendingSection() {
        var rows = trendingRows();
        if (!rows) return '';
        return '<div class="section"><div class="section-head"><h2>رائج الآن</h2><a class="more" href="#/favorites">المفضلة</a></div>' +
            '<div class="list">' + rows + '</div></div>';
    }

    function lectureRow(lecture, opts) {
        var t = TYPES[lecture.kind] || TYPES.pdf;
        var withSubject = opts && opts.subject;
        var meta = [fmtDate(lecture.lecture_date), withSubject ? lecture.subject : '', (opts && opts.noDoctor) ? '' : doctorName(lecture),
            fmtSize(lecture.size_bytes), fmtDur(lecture.duration_seconds)].filter(Boolean).join(' · ');
        if (opts && opts.hearts) meta += ' · ' + arNum(opts.hearts) + ' قلب';
        var action = (opts && opts.action === 'review')
            ? '<span class="state">' + (lecture.status === 'pending' ? 'بانتظار المراجعة' : '') + '</span>'
            : '';
        return '<button class="row' + (lecture.hidden ? ' is-hidden' : '') + '" data-lecture="' + esc(lecture.id) + '">' +
            '<span class="badge ' + t.cls + '">' + t.label + '</span>' +
            '<span class="t"><b>' + esc(lecture.title) + '</b><small>' + esc(meta) + '</small>' +
            ((opts && opts.hideUploader) || uploaderHidden(lecture) ? '' : '<small class="byline">أضافها: ' + esc(state.profiles[lecture.submitted_by] || 'عضو') + '</small>') +
            statusBadge(lecture) + (lecture.hidden ? '<span class="chip hidden-chip">مخفية</span>' : '') + '</span>' +
            (state.saved && state.saved.has(lecture.id)
                ? '<span class="off-badge" title="محفوظة — بتفتح بدون إنترنت" aria-label="محفوظة — بتفتح بدون إنترنت">' +
                  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 20h14"/></svg></span>'
                : '') +
            viewsBadge(lecture) + favButton(lecture.id) + action + '</button>';
    }

    function subjectChips(active) {
        var out = '<div class="chip-set" role="list">' +
            '<a role="listitem" href="#/browse"' + (!active ? ' aria-current="true"' : '') + '>كل المواد</a>';
        subjectsOf().forEach(function (s) {
            out += '<a role="listitem" href="#/s/' + encodeURIComponent(s.name) + '"' +
                (s.name === active ? ' aria-current="true"' : '') + '>' + esc(s.name) +
                '<span class="n">' + arNum(state.bySubject[s.name] || 0) + '</span></a>';
        });
        return out + '</div>';
    }

    /* زر قسم كبير: أيقونة + اسم عربي/إنجليزي + عدّاد */
    function secBtn(kind, href, title, sub) {
        /* أيقونات Material Symbols Rounded الرسمية: auto_stories و stethoscope */
        var icons = {
            materials: 'M480-178q-11 0-21.5-3t-19.5-8q-41-25-86-38t-93-13q-42 0-82.5 11T100-198q-21 11-40.5-1T40-234v-482q0-11 5.5-21T62-752q46-24 96-36t102-12q58 0 113.5 15T480-740v484q51-32 107-48t113-16q36 0 70.5 6t69.5 18v-480q15 5 29.5 10.5T898-752q11 5 16.5 15t5.5 21v482q0 23-19.5 35t-40.5 1q-37-20-77.5-31T700-240q-48 0-93 13t-86 38q-9 5-19.5 8t-21.5 3Zm113-212q-10 9-21.5 3.5T560-405v-327q0-4 1.5-7.5t4.5-6.5l160-160q10-10 22-5t12 19v343q0 5-2 8.5t-5 6.5L593-390Zm-193 95v-396q-33-14-68.5-21.5T260-720q-37 0-72 7t-68 21v397q35-13 69.5-19t70.5-6q36 0 70.5 6t69.5 19Zm0 0v-396 396Z',
            cases: 'M540-80q-108 0-184-76t-76-184v-23q-86-14-143-80.5T80-600v-200q0-17 11.5-28.5T120-840h80q0-17 11.5-28.5T240-880q17 0 28.5 11.5T280-840v80q0 17-11.5 28.5T240-720q-17 0-28.5-11.5T200-760h-40v160q0 66 47 113t113 47q66 0 113-47t47-113v-160h-40q0 17-11.5 28.5T400-720q-17 0-28.5-11.5T360-760v-80q0-17 11.5-28.5T400-880q17 0 28.5 11.5T440-840h80q17 0 28.5 11.5T560-800v200q0 90-57 156.5T360-363v23q0 75 52.5 127.5T540-160q75 0 127.5-52.5T720-340v-67q-35-13-57.5-43.5T640-520q0-50 35-85t85-35q50 0 85 35t35 85q0 39-22.5 69.5T800-407v67q0 108-76 184T540-80Zm220-400q17 0 28.5-11.5T800-520q0-17-11.5-28.5T760-560q-17 0-28.5 11.5T720-520q0 17 11.5 28.5T760-480Zm0-40Z'
        };
        return '<a class="sec-tile ' + kind + '" href="' + href + '">' +
            '<span class="ico" aria-hidden="true"><svg viewBox="0 -960 960 960" fill="currentColor"><path d="' + icons[kind] + '"/></svg></span>' +
            '<b>' + title + '</b>' +
            '<small>' + sub + '</small>' +
            '</a>';
    }

    function sectionButtons() {
        var nSub = subjectsWithContent();
        var nLec = visibleCount();
        var nCases = casesOf('').length;
        var matSub = arNum(nLec) + ' محاضرة' + (nSub ? ' ' + subjPhrase(nSub) : '');
        return '<div class="section sec-pair">' +
            secBtn('materials', '#/browse', esc(SEC_EN.materials),
                esc('المواد الطبية') + ' · ' + matSub) +
            secBtn('cases', '#/cases', esc(SEC_EN.cases),
                arNum(nCases) + ' حالة') +
            '</div>';
    }


    /* «عن المكتبة»: بطاقة في الرئيسية + ورقة فيها نبذة وطرق التواصل. */
    var ABOUT_BIO = 'أنا المقداد إبراهيم، طبيب سوداني وكاتب. عملت Medoria عشان طالب الطب يلقى محاضراته ومواده في مكان واحد، من غير تعقيد ومن غير ما يدفع حاجة. المحاضرة بتتحفظ على جهازك فتفتح بعدها بدون إنترنت، وفي قسم Cases & Problems حالات ومشكلات طبية تناقشها وتوصل بيها للتشخيص والخطة العلاجية. هدفي إن كل طالب طب في أي مكان يدرس بنفس الجودة اللي بيدرس بيها غيره.';
    var ABOUT_FB = 'https://www.facebook.com/share/1FHNk7dksX/';
    var ABOUT_WA = 'https://wa.me/249928822158';
    var ABOUT_ICON = '<svg viewBox="0 -960 960 960" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M480-280q17 0 28.5-11.5T520-320v-160q0-17-11.5-28.5T480-520q-17 0-28.5 11.5T440-480v160q0 17 11.5 28.5T480-280Zm0-320q17 0 28.5-11.5T520-640q0-17-11.5-28.5T480-680q-17 0-28.5 11.5T440-640q0 17 11.5 28.5T480-600Zm0 520q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Z"/></svg>';
    var ABOUT_FB_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M22 12.06C22 6.5 17.52 2 12 2S2 6.5 2 12.06c0 5 3.66 9.15 8.44 9.94v-7.03H7.9v-2.9h2.54V9.85c0-2.5 1.49-3.89 3.77-3.89 1.09 0 2.24.2 2.24.2v2.46h-1.26c-1.24 0-1.63.77-1.63 1.56v1.88h2.78l-.45 2.9h-2.33V22c4.78-.79 8.44-4.94 8.44-9.94Z"/></svg>';
    var ABOUT_WA_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38c1.45.79 3.08 1.21 4.79 1.21 5.46 0 9.91-4.45 9.91-9.91S17.5 2 12.04 2Zm0 18.15c-1.55 0-3.07-.42-4.39-1.2l-.31-.19-3.12.82.83-3.04-.2-.32a8.2 8.2 0 0 1-1.26-4.36c0-4.54 3.7-8.23 8.24-8.23 4.54 0 8.23 3.69 8.23 8.23 0 4.54-3.69 8.24-8.23 8.24Zm4.13-5.77c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.78-1.47-1.75-1.64-2.05-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.61-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.01-1.04 2.47s1.06 2.86 1.21 3.06c.15.2 2.09 3.2 5.07 4.49.71.31 1.26.49 1.69.63.71.23 1.36.19 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.42-.07-.13-.27-.2-.57-.35Z"/></svg>';

    function aboutSection() {
        return '<div class="section"><div class="list">' +
            '<button type="button" class="row about-row" data-about>' +
            '<span class="t"><b>عن المكتبة</b><small>د. المقداد إبراهيم · تواصل ومتابعة</small></span>' +
            '<span class="about-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg></span>' +
            '</button></div></div>';
    }

    function openAbout() {
        sheetBody.innerHTML = '<h3 id="sheet-title">عن المكتبة</h3>' +
            '<p class="meta">د. المقداد إبراهيم · طبيب سوداني وكاتب</p>' +
            '<p class="about-bio">' + esc(ABOUT_BIO) + '</p>' +
            '<div class="list">' +
            '<a class="row contact-row" href="' + ABOUT_FB + '" target="_blank" rel="noopener">' +
            '<span class="ico fb" aria-hidden="true">' + ABOUT_FB_ICON + '</span>' +
            '<span class="t"><b>صفحة الفيسبوك</b><small>تابع آخر المنشورات</small></span>' +
            '<span class="chev" aria-hidden="true">›</span></a>' +
            '<a class="row contact-row" href="' + ABOUT_WA + '" target="_blank" rel="noopener">' +
            '<span class="ico wa" aria-hidden="true">' + ABOUT_WA_ICON + '</span>' +
            '<span class="t"><b>واتساب مباشر</b><small class="ltr">+249 92 882 2158</small></span>' +
            '<span class="chev" aria-hidden="true">›</span></a>' +
            '</div>';
        sheet.hidden = false;
        sheet.classList.remove('open');
        requestAnimationFrame(function () { sheet.classList.add('open'); });
        document.body.style.overflow = 'hidden';
    }

    function subjectCard(s) {
        var count = state.bySubject[s.name] || 0;
        return '<a class="year-card subject-tile" href="#/s/' + encodeURIComponent(s.name) + '">' +
            '<span class="year-num">' + (s.icon
                ? '<span class="ms-icon" aria-hidden="true">' + s.icon + '</span>'
                : esc(s.short || s.name.charAt(0))) + '</span>' +
            '<span class="t"><b>' + esc(s.name) + '</b><small>' + (s.en ? esc(s.en) + ' · ' : '') + arNum(count) + ' محاضرة</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    function offlineNote() {
        if (!state.cachedList) return '';
        return '<div class="notice small"><span>ما شغال على الشبكة، فبنعرض آخر نسخة محفوظة من القائمة.</span></div>';
    }

    function viewHome() {
        var name = (api.user && (api.user.profile ? api.user.profile.full_name : api.user.user_metadata && api.user.user_metadata.full_name)) || '';
        var first = name.split(' ')[0] || '';
        var latest = state.lectures.filter(function (l) { return !isSheet(l) && !isCaseDoc(l); }).slice(0, 6).map(function (l) { return lectureRow(l, { subject: true }); }).join('');
        var queueCard = (api.isAdmin && state.queue.length)
            ? '<a class="alert-card" href="#/review"><b>' + arNum(state.queue.length) + ' محاضرة بتنتظر موافقتك</b><small>افتح المراجعة، شوف الملف، وبعدين اعتمد أو ارفض.</small></a>'
            : '';
        var mineCard = (!api.isAdmin && state.mine.filter(function (l) { return l.status === 'pending'; }).length)
            ? '<a class="alert-card soft" href="#/mine"><b>عندك طلبات قيد المراجعة</b><small>بتظهر للناس بعد موافقة المشرف بس.</small></a>'
            : '';
        return (api.mode === 'demo' ? '<div class="notice small"><span>وضع العرض المحلي: البيانات على جهازك، ما في سيرفر ولا حساب حقيقي.</span></div>' : '') +
            offlineNote() +
            broadcastCard() +
            '<h1 class="page-title">' + (first ? 'أهلاً ' + esc(first) : 'المكتبة') + '</h1>' +
            '<p class="page-sub">' + arNum(visibleCount()) + ' محاضرة منشورة' + (visibleCount() && subjectsWithContent() ? ' ' + subjPhrase(subjectsWithContent()) : '') + '</p>' +
            recentSection() +
            queueCard + mineCard +
            sectionButtons() +
            trendingSection() +
            (latest ? '<div class="section"><div class="section-head"><h2>أحدث المحاضرات</h2><a class="more" href="#/browse">الكل</a></div><div class="list">' + latest + '</div></div>' : '') +
            aboutSection();
    }

    function viewBrowse() {
        return offlineNote() +
            '<h1 class="page-title">المواد الطبية</h1>' +
            '<p class="page-sub">' + arNum((CFG.SUBJECTS || []).length) + ' ' + subjWord((CFG.SUBJECTS || []).length) + ' سريرية في كلية الطب والجراحة · ' + arNum(subjectsWithContent()) + ' فيها محاضرات</p>' +
            subjectChips('') +
            '<div class="grid">' + (CFG.SUBJECTS || []).map(subjectCard).join('') + '</div>';
    }

    /* ---------------- الدكاترة جوه المادة ---------------- */

    function doctorsOf(subject) {
        return (state.doctors || []).filter(function (d) { return d.subject === subject; });
    }

    function doctorName(lecture) {
        if (!lecture) return '';
        if (lecture.doctor) return lecture.doctor;
        var d = (state.doctors || []).filter(function (x) { return x.id === lecture.doctor_id; })[0];
        return d ? d.name : '';
    }

    function lecturesOfDoctor(id) {
        return state.lectures.filter(function (l) { return l.doctor_id === id && !isSheet(l); });
    }

    /* ---------- قسم التسجيلات الصوتية ---------- */
    function isAudio(l) { return String((l && l.kind) || '').toLowerCase() === 'audio'; }

    function audioOfDoctor(id) {
        return state.lectures.filter(function (l) { return l.doctor_id === id && isAudio(l); });
    }

    function audioOfSubject(subject) {
        return state.lectures.filter(function (l) { return l.subject === subject && isAudio(l) && !isCaseDoc(l); });
    }

    /* الدكاترة اللي عندهم تسجيلات في المادة — بيشتغل مع دكتور واحد أو عشرة */
    function audioDoctorsOf(subject) {
        var out = [];
        (state.doctors || []).forEach(function (d) {
            if (d.subject !== subject) return;
            var n = visibleOf(audioOfDoctor(d.id)).length;
            if (n) out.push({ doctor: d, count: n });
        });
        return out;
    }

    /* أيقونة سماعة: التسجيلات الصوتية */
    var AUDIO_ICON = '<svg class="doc-ic" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
        '<path d="M12 3a9 9 0 0 0-9 9v3h2.4v-3a6.6 6.6 0 0 1 13.2 0v3H21v-3a9 9 0 0 0-9-9z"/>' +
        '<rect x="2.6" y="13.2" width="4.2" height="7.2" rx="2.1"/>' +
        '<rect x="17.2" y="13.2" width="4.2" height="7.2" rx="2.1"/>' +
        '</svg>';

    function audioCard(subject) {
        var n = visibleOf(audioOfSubject(subject)).length;
        if (!n) return '';
        return '<a class="year-card subject-tile" href="#/audio/' + encodeURIComponent(subject) + '">' +
            '<span class="year-num">' + AUDIO_ICON + '</span>' +
            '<span class="t"><b>التسجيلات الصوتية</b><small>' + esc(subject) + ' · ' + arNum(n) + ' تسجيل</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    function viewAudio(subject) {
        var groups = audioDoctorsOf(subject);
        var total = visibleOf(audioOfSubject(subject)).length;
        var body = groups.map(function (g) {
            return '<div class="section-head"><h2>' + esc(g.doctor.name) + '</h2></div>' +
                '<div class="list">' + audioOfDoctor(g.doctor.id).map(function (l) {
                    return lectureRow(l, { noDoctor: true });
                }).join('') + '</div>';
        }).join('');
        return crumbs([
            { label: 'المواد', href: '#/browse' },
            { label: subject, href: '#/s/' + encodeURIComponent(subject) },
            { label: 'التسجيلات الصوتية' }
        ]) +
            '<h1 class="page-title">التسجيلات الصوتية</h1>' +
            '<p class="page-sub">' + esc(subject) + ' · ' + arNum(total) + ' تسجيل</p>' +
            (groups.length
                ? body
                : '<div class="empty"><b>ما في تسجيلات هنا بعد</b>أول ما تنزل تسجيلات صوتية للمادة دي بتظهر هنا.</div>');
    }

    function doctorCard(d) {
        var n = visibleOf(lecturesOfDoctor(d.id)).length;
        return '<a class="year-card subject-tile" href="#/d/' + encodeURIComponent(d.id) + '">' +
            '<span class="year-num"><svg class="doc-ic" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="' + 'M480-480q-66 0-113-47t-47-113q0-66 47-113t113-47q66 0 113 47t47 113q0 66-47 113t-113 47ZM160-240v-32q0-34 17.5-62.5T224-378q62-31 126-46.5T480-440q66 0 130 15.5T736-378q29 15 46.5 43.5T800-272v32q0 33-23.5 56.5T720-160H240q-33 0-56.5-23.5T160-240Zm80 0h480v-32q0-11-5.5-20T700-306q-54-27-109-40.5T480-360q-56 0-111 13.5T260-306q-9 5-14.5 14t-5.5 20v32Zm240-320q33 0 56.5-23.5T560-640q0-33-23.5-56.5T480-720q-33 0-56.5 23.5T400-640q0 33 23.5 56.5T480-560Zm0-80Zm0 400Z' + '"/></svg></span>' +
            '<span class="t"><b>' + esc(d.name) + '</b><small>' + esc(d.subject) + ' · ' + arNum(n) + ' محاضرة</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    // ملفات ما تابعة لدكتور معيّن
    function otherFiles(subject) {
        return state.lectures.filter(function (l) { return l.subject === subject && !l.doctor_id && !isSheet(l) && !isCaseDoc(l); });
    }

    function otherCard(subject) {
        var n = visibleOf(otherFiles(subject)).length;
        return '<a class="year-card subject-tile" href="#/other/' + encodeURIComponent(subject) + '">' +
            '<span class="year-num"><svg class="doc-ic" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true">' +
            '<path d="M160-240q-33 0-56.5-23.5T80-320v-320q0-33 23.5-56.5T160-720h200l80 80h360q33 0 56.5 23.5T880-560v240q0 33-23.5 56.5T800-240H160Z"/></svg></span>' +
            '<span class="t"><b>ملفات أخرى</b><small>' + esc(subject) + ' · ' + arNum(n) + ' ملف</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    // شيتات: قسم رابع جوه كل مادة، لوحده جنب الدكاترة و«ملفات أخرى»
    function sheetsOf(subject) {
        return state.lectures.filter(function (l) {
            return l.subject === subject && String(l.kind || '').toLowerCase() === 'sheet';
        });
    }

    function sheetsCard(subject) {
        var n = visibleOf(sheetsOf(subject)).length;
        return '<a class="year-card subject-tile" href="#/sheets/' + encodeURIComponent(subject) + '">' +
            '<span class="year-num"><svg class="doc-ic" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true">' +
            '<path d="M320-240h320v-80H320v80Zm0-160h320v-80H320v80ZM240-80q-33 0-56.5-23.5T160-160v-640q0-33 23.5-56.5T240-880h320l240 240v480q0 33-23.5 56.5T720-80H240Zm280-520v-200H240v640h480v-440H520Z"/></svg></span>' +
            '<span class="t"><b>شيتات</b><small>' + esc(subject) + ' · ' + arNum(n) + ' شيت</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    // كلامه هو عن فايدة الشيتات — بيتكتب زي ما هو، من غير أي تعديل
    var SHEETS_INTRO = {
        lead: 'شيت دكتور مجاهد في الجراحة فائدته الأساسية إنو بيساعدك تراجع مادة الـ Surgery بصورة مختصرة ومنظمة.',
        sub: 'غالباً بتستفيد منو في:',
        items: [
            'تلخيص المواضيع الجراحية المهمة.',
            'تثبيت المعلومات الأساسية والـ Clinical points.',
            'مراجعة التشخيص والأعراض والعلامات (Signs & Symptoms).',
            'فهم خطوات التعامل مع الحالات الجراحية.',
            'التحضير للإمتحانات والأسئلة السريرية والـ OSCE.'
        ]
    };

    function sheetsIntroCard() {
        return '<div class="card intro-card">' +
            '<p>' + esc(SHEETS_INTRO.lead) + '</p>' +
            '<p>' + esc(SHEETS_INTRO.sub) + '</p>' +
            SHEETS_INTRO.items.map(function (t) { return '<p class="intro-li">• ' + esc(t) + '</p>'; }).join('') +
            '</div>';
    }

    function viewSheets(subject) {
        var list = sheetsOf(subject);
        return crumbs([
            { label: 'المواد', href: '#/browse' },
            { label: subject, href: '#/s/' + encodeURIComponent(subject) },
            { label: 'شيتات' }
        ]) +
            '<h1 class="page-title">شيتات</h1>' +
            '<p class="page-sub">' + esc(subject) + ' · ' + arNum(visibleOf(list).length) + ' شيت</p>' +
            sheetsIntroCard() +
            (list.length
                ? '<div class="list">' + list.map(function (l) { return lectureRow(l, { noDoctor: true }); }).join('') + '</div>'
                : '<div class="empty"><b>ما في شيتات هنا بعد</b>أول ما تنزل شيتات للمادة دي بتظهر هنا.</div>');
    }

    function viewOther(subject) {
        var list = otherFiles(subject);
        return crumbs([
            { label: 'المواد', href: '#/browse' },
            { label: subject, href: '#/s/' + encodeURIComponent(subject) },
            { label: 'ملفات أخرى' }
        ]) +
            '<h1 class="page-title">ملفات أخرى</h1>' +
            '<p class="page-sub">' + esc(subject) + ' · ' + arNum(visibleOf(list).length) + ' ملف</p>' +
            (list.length
                ? '<div class="list">' + list.map(function (l) { return lectureRow(l, { noDoctor: true }); }).join('') + '</div>'
                : '<div class="empty"><b>ما في ملفات هنا بعد</b>أي ملف ما تابع لدكتور معيّن بيظهر في المكان دا.</div>');
    }

    function viewDoctor(id) {
        var d = (state.doctors || []).filter(function (x) { return x.id === id; })[0];
        if (!d) return notFound();
        var list = lecturesOfDoctor(id);
        return crumbs([
            { label: 'المواد', href: '#/browse' },
            { label: d.subject, href: '#/s/' + encodeURIComponent(d.subject) },
            { label: d.name }
        ]) +
            '<h1 class="page-title">' + esc(d.name) + '</h1>' +
            '<p class="page-sub">' + esc(d.subject) + ' · ' + arNum(visibleOf(list).length) + ' محاضرة</p>' +
            (list.length
                ? '<div class="list">' + list.map(function (l) { return lectureRow(l, { noDoctor: true }); }).join('') + '</div>'
                : '<div class="empty"><b>ما في محاضرات للدكتور دا بعد</b>أول ما تنزل محاضراته بتظهر هنا.</div>');
    }

    function viewSubject(subject) {
        var list = state.lectures.filter(function (l) { return l.subject === subject && !isSheet(l); });
        var docs = doctorsOf(subject);
        return crumbs([
            { label: 'المواد', href: '#/browse' },
            { label: subject }
        ]) +
            '<h1 class="page-title">' + esc(subject) + '</h1>' +
            '<p class="page-sub">' + (subjectMeta(subject).en ? esc(subjectMeta(subject).en) + ' · ' : '') + arNum(visibleOf(list).length) + ' محاضرة</p>' +
            subjectChips(subject) +
            (docs.length
                ? '<div class="list">' + docs.map(doctorCard).join('') + audioCard(subject) + otherCard(subject) + sheetsCard(subject) + '</div>'
                : (list.length
                    ? '<div class="list">' + list.map(function (l) { return lectureRow(l); }).join('') + '</div>'
                    : '<div class="empty"><b>ما في محاضرات منشورة للمادة دي بعد</b>لو عندك محاضرة، ضيفها وبتظهر بعد موافقة المشرف.</div>'));
    }

    async function toggleFav(id) {
        var wasOn = state.favs.has(id);
        if (wasOn) state.favs.delete(id); else state.favs.add(id);
        var t = (state.trending || []).filter(function (x) { return x.lecture_id === id; })[0];
        if (t) {
            t.hearts = Math.max(0, (Number(t.hearts) || 0) + (wasOn ? -1 : 1));
            t.score = (Number(t.views) || 0) + 3 * t.hearts;
            state.trending.sort(function (a, b) { return (Number(b.score) || 0) - (Number(a.score) || 0); });
        }
        render();
        try {
            if (wasOn) await api.removeFavorite(id);
            else await api.addFavorite(id);
        } catch (e) {
            if (wasOn) state.favs.add(id); else state.favs.delete(id);
            render();
            toast('ما قدرنا نحفظ المفضلة. جرّب تاني.');
        }
    }

    /* ---------------- الحالات (Cases) ---------------- */

    function casesOf(subject) {
        return (state.cases || []).filter(function (c) { return !subject || c.subject === subject; });
    }

    /* أقسام الحالات جوّه المادة: من الإعدادات + أي قسم مستخدم في الحالات المنشورة */
    function caseSections(subject) {
        var cfg = (CFG.CASE_SECTIONS || {})[subject] || [];
        var seen = {}, out = [];
        cfg.forEach(function (s) { if (s && !seen[s]) { seen[s] = 1; out.push(s); } });
        (state.cases || []).forEach(function (c) {
            if (c.subject !== subject) return;
            var s = String(c.section || '').trim();
            if (s && !seen[s]) { seen[s] = 1; out.push(s); }
        });
        (state.lectures || []).forEach(function (l) {
            if (l.subject !== subject || l.hidden) return;
            var s = String(l.section || '').trim();
            if (s && !seen[s]) { seen[s] = 1; out.push(s); }
        });
        return out;
    }

    /* محاضرات/ملفات القسم */
    function docsInSection(subject, section) {
        return (state.lectures || []).filter(function (l) {
            return l.subject === subject && !l.hidden && String(l.section || '').trim() === section;
        });
    }

    function casesInSection(subject, section) {
        return (state.cases || []).filter(function (c) {
            return c.subject === subject && String(c.section || '').trim() === section;
        });
    }

    function casesWithoutSection(subject) {
        return (state.cases || []).filter(function (c) {
            return c.subject === subject && !String(c.section || '').trim();
        });
    }

    function caseSubjectCard(s) {
        var n = casesOf(s.name).length;
        return '<a class="year-card subject-tile" href="#/cases/' + encodeURIComponent(s.name) + '">' +
            '<span class="year-num">' + (s.icon
                ? '<span class="ms-icon" aria-hidden="true">' + s.icon + '</span>'
                : esc(s.short || s.name.charAt(0))) + '</span>' +
            '<span class="t"><b>' + esc(s.name) + '</b><small>' + (s.en ? esc(s.en) + ' · ' : '') + arNum(n) + ' حالة</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    function casesSection() {
        return '<div class="section"><div class="section-head"><h2>' + esc(CASE_LABEL) + '</h2><a class="more" href="#/cases">الكل</a></div>' +
            '<div class="grid">' + (CFG.SUBJECTS || []).map(caseSubjectCard).join('') + '</div></div>';
    }

    function viewCasesBrowse() {
        var total = casesOf('').length;
        return '<h1 class="page-title">' + esc(CASE_LABEL) + '</h1>' +
            '<p class="page-sub">' + esc(CASE_DESC) + '</p>' +
            '<p class="muted small">' + arNum(total) + ' حالة منشورة</p>' +
            '<div class="grid">' + (CFG.SUBJECTS || []).map(caseSubjectCard).join('') + '</div>' +
            '<p class="muted small">بتتضاف من المشرف والأعضاء، وبتظهر بعد المراجعة.</p>';
    }

    function caseSectionCard(subject, section) {
        var n = casesInSection(subject, section).length + docsInSection(subject, section).length;
        return '<a class="year-card subject-tile" href="#/cases/' + encodeURIComponent(subject) + '/' + encodeURIComponent(section) + '">' +
            '<span class="year-num">' + arNum(n) + '</span>' +
            '<span class="t"><b>' + esc(section) + '</b><small>' + esc(subject) + ' · ' + arNum(n) + ' حالة</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    function viewCaseList(subject) {
        var secs = caseSections(subject);
        var list = secs.length ? casesWithoutSection(subject) : casesOf(subject);
        return crumbs([{ label: CASE_LABEL, href: '#/cases' }, { label: subject }]) +
            '<h1 class="page-title">' + esc(subject) + '</h1>' +
            '<p class="page-sub">' + arNum(casesOf(subject).length) + ' حالة في المادة دي.</p>' +
            (secs.length
                ? '<div class="grid">' + secs.map(function (s) { return caseSectionCard(subject, s); }).join('') + '</div>'
                : '') +
            (list.length
                ? '<div class="list">' + list.map(function (c) {
                    return '<a class="row" href="#/case/' + esc(c.id) + '">' +
                        '<span class="badge pdf">حالة</span>' +
                        '<span class="t"><b>' + esc(c.title) + '</b>' +
                        '<small>' + esc(fmtDate(c.created_at)) + '</small></span>' +
                        '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg></a>';
                }).join('') + '</div>'
                : (secs.length
                    ? ''
                    : '<div class="empty"><b>ما في حالات في المادة دي بعد</b>أول حالة تتنشر بتظهر هنا.</div>')) +
            '<div class="btn-row"><a class="btn" href="#/case-new/' + encodeURIComponent(subject) + '">أضف حالة</a></div>';
    }

    function viewCaseSection(subject, section) {
        var list = casesInSection(subject, section);
        var docs = docsInSection(subject, section);
        var total = list.length + docs.length;
        return crumbs([{ label: CASE_LABEL, href: '#/cases' }, { label: subject, href: '#/cases/' + encodeURIComponent(subject) }, { label: section }]) +
            '<h1 class="page-title">' + esc(section) + '</h1>' +
            '<p class="page-sub">' + arNum(total) + ' ملف في القسم دا.</p>' +
            (docs.length
                ? '<div class="list">' + docs.map(function (l) { return lectureRow(l, { noDoctor: true }); }).join('') + '</div>'
                : '') +
            (list.length
                ? '<div class="list">' + list.map(function (c) {
                    return '<a class="row" href="#/case/' + esc(c.id) + '">' +
                        '<span class="badge pdf">حالة</span>' +
                        '<span class="t"><b>' + esc(c.title) + '</b>' +
                        '<small>' + esc(fmtDate(c.created_at)) + '</small></span>' +
                        '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg></a>';
                }).join('') + '</div>'
                : (docs.length
                    ? ''
                    : '<div class="empty"><b>القسم دا فاضي لسع</b>أول ملف يتحط فيه بيظهر هنا.</div>')) +
            '<div class="btn-row"><a class="btn" href="#/case-new/' + encodeURIComponent(subject) + '/' + encodeURIComponent(section) + '">أضف حالة</a></div>';
    }

    function viewCase(id) {
        var c = (state.cases || []).filter(function (x) { return x.id === id; })[0];
        if (!c) return notFound();
        var body = String(c.body || '').split(/\n{2,}/).map(function (par) {
            return '<p>' + esc(par).replace(/\n/g, '<br>') + '</p>';
        }).join('');
        return crumbs([{ label: CASE_LABEL, href: '#/cases' }, { label: c.subject, href: '#/cases/' + encodeURIComponent(c.subject) }]
                .concat(String(c.section || '').trim()
                    ? [{ label: String(c.section).trim(), href: '#/cases/' + encodeURIComponent(c.subject) + '/' + encodeURIComponent(String(c.section).trim()) }]
                    : [])) +
            '<h1 class="page-title">' + esc(c.title) + '</h1>' +
            '<p class="page-sub">' + esc(subjectFull(c.subject)) + ' · ' + esc(fmtDate(c.created_at)) + '</p>' +
            '<div class="card case-body">' + body + '</div>';
    }

    function viewCaseNew(subject, section) {
        var subj = subject || (CFG.SUBJECTS && CFG.SUBJECTS[0] ? CFG.SUBJECTS[0].name : '');
        var secs = caseSections(subj);
        var sec = section || '';
        return '<h1 class="page-title">أضف حالة</h1>' +
            '<p class="page-sub">' + (api.isAdmin ? 'بتتنشر طوالي لأنك المشرف.' : 'بتظهر بعد موافقة المشرف.') + '</p>' +
            '<div class="card">' +
            '<div class="field"><label>المادة</label>' +
            '<button type="button" class="picker-field" id="c-subject-btn">' +
            '<span class="pf-sec">' + esc(SEC_LABEL.cases) + '</span>' +
            '<span class="pf-val" id="c-subject-val">' + esc(subj || 'اختر المادة') + '</span>' +
            '<svg class="pf-chev" viewBox="0 -960 960 960" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M480-344 240-584l56-56 184 184 184-184 56 56-240 240Z"/></svg>' +
            '</button>' +
            '<input type="hidden" id="c-subject" value="' + esc(subj) + '">' +
            '<p class="hintline">الحالة بتظهر في قسم ' + esc(CASE_LABEL) + ' تحت المادة دي.</p></div>' +
            (secs.length
                ? '<div class="field"><label for="c-section">القسم</label><select id="c-section">' +
                    '<option value="">بدون قسم</option>' +
                    secs.map(function (s) { return '<option value="' + esc(s) + '"' + (s === sec ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') +
                    '</select></div>'
                : '') +
            '<div class="field"><label for="c-title">عنوان الحالة</label><input id="c-title" placeholder="' + esc(CASE_PH.title) + '"></div>' +
            '<div class="field"><label for="c-body">نص الحالة</label><textarea id="c-body" rows="12" placeholder="' + esc(CASE_PH.body) + '"></textarea>' +
            '<p class="hintline">سطر فاضي بين كل فقرة عشان تطلع مرتّبة.</p></div>' +
            '<p class="form-error" id="c-error" hidden></p>' +
            '<button class="btn primary block" data-save-case>احفظ الحالة</button></div>';
    }

    async function saveCase() {
        var sub = document.getElementById('c-subject');
        var tit = document.getElementById('c-title');
        var bod = document.getElementById('c-body');
        var err = document.getElementById('c-error');
        var btn = document.querySelector('[data-save-case]');
        if (err) err.hidden = true;
        var subject = sub ? sub.value : '';
        var secEl = document.getElementById('c-section');
        var section = secEl ? secEl.value : '';
        var title = tit ? tit.value.trim() : '';
        var body = bod ? bod.value.trim() : '';
        if (!title) { if (err) { err.hidden = false; err.textContent = 'اكتب عنوان الحالة.'; } return; }
        if (body.length < 20) { if (err) { err.hidden = false; err.textContent = 'نص الحالة قصير — اكتب الشكوى والفحص على الأقل.'; } return; }
        if (btn) { btn.disabled = true; btn.textContent = 'بنحفظ…'; }
        try {
            await api.addCase({ subject: subject, section: section, title: title, body: body });
            await loadAll();
            toast(api.isAdmin ? 'الحالة اتنشرت.' : 'الحالة اتبعتت للمشرف.');
            location.hash = '#/cases/' + encodeURIComponent(subject) + (section ? '/' + encodeURIComponent(section) : '');
            render();
        } catch (e) {
            if (err) { err.hidden = false; err.textContent = (e && e.message) || 'ما قدرنا نحفظ الحالة.'; }
            if (btn) { btn.disabled = false; btn.textContent = 'احفظ الحالة'; }
        }
    }

    function viewFavorites() {
        var list = state.lectures.filter(function (l) { return state.favs.has(l.id); });
        return '<h1 class="page-title">المفضلة</h1>' +
            '<p class="page-sub">المحاضرات اللي حفظتها بضغطة القلب.</p>' +
            (list.length
                ? '<div class="list">' + list.map(function (l) { return lectureRow(l, { subject: true }); }).join('') + '</div>'
                : '<div class="empty"><b>المفضلة فاضية</b>دوس على القلب جنب أي محاضرة، وبتنحفظ هنا.</div>');
    }

    function viewAdd() {
        return '<h1 class="page-title">أضف محاضرة</h1>' +
            '<p class="page-sub">طلبك بيمشي للمشرف. ما بتظهر للناس غير بعد موافقته.</p>' +
            '<div class="card">' +
            '<div class="field"><label>المادة</label>' +
            '<button type="button" class="picker-field" id="a-subject-btn">' +
            '<span class="pf-sec">المواد الطبية | ' + esc(SEC_EN.materials) + '</span>' +
            '<span class="pf-val" id="a-subject-val">اختر المادة</span>' +
            '<svg class="pf-chev" viewBox="0 -960 960 960" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M480-344 240-584l56-56 184 184 184-184 56 56-240 240Z"/></svg>' +
            '</button>' +
            '<input type="hidden" id="a-subject">' +
            '<p class="hintline" id="a-subject-hint">الملف بينزل في قسم المواد الطبية تحت المادة اللي تختارها.</p></div>' +
            '<div class="field"><label for="a-title">عنوان المحاضرة</label><input id="a-title" placeholder="العنوان بالإنجليزي زي ما الدكتور كتبه">' +
            '<p class="hintline">مثال: <bdi dir="ltr">Hypertension: Classification and Management</bdi></p></div>' +
            '<div class="field"><label for="a-doctor">اسم الدكتور (اختياري)</label><input id="a-doctor" placeholder="مثال: Dr. Ahmed">' +
            '<p class="hintline">اتركه فاضي لو ما معروف — البطاقة بتظهر من غير سطر الدكتور.</p></div>' +
            '<div class="row2">' +
            '<div class="field"><label for="a-date">التاريخ</label><input id="a-date" type="date"></div>' +
            '<div class="field"><label for="a-kind">النوع</label><select id="a-kind">' +
            '<option value="pdf">PDF / ملزمة</option><option value="slides">سلايدات</option>' +
            '<option value="image">صورة / تصوير موبايل</option>' +
            '<option value="audio">تسجيل صوتي</option><option value="video">فيديو</option></select></div>' +
            '</div>' +
            '<div class="field"><label for="a-file">الملف</label>' +
            '<input id="a-file" class="file-in" style="position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none" type="file" accept=".pdf,application/pdf,image/*,.mp3,.m4a,.mp4,.ppt,.pptx,.doc,.docx">' +
            '<label class="file-btn" for="a-file" id="a-file-btn"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16h6v-6h4l-7-7-7 7h4v6zm-4 2h14v2H5v-2z"/></svg> اختر ملف من الجهاز</label>' +
            '<p class="hintline" id="a-file-hint">PDF أو صورة أو PowerPoint (pptx). بنقرا النص والصور على جهازك، والملف نفسه ما بيتحفظ.</p></div>' +
            '<div class="field" id="a-pdf-wrap" hidden>' +
            '<label for="a-pdf">نسخة PDF من نفس السلايدات (اختياري)</label>' +
            '<input id="a-pdf" class="file-in" style="position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none" type="file" accept=".pdf,application/pdf">' +
            '<label class="file-btn" for="a-pdf"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16h6v-6h4l-7-7-7 7h4v6zm-4 2h14v2H5v-2z"/></svg> اختر ملف PDF</label>' +
            '<p class="hintline">في بوربوينت: ملف ← حفظ باسم ← PDF.</p></div>' +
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
            '<p class="page-sub">' + arNum(list.length) + ' طلب بانتظار قرارك. الملفات دي ما بتظهر لأي زول لحد ما تعتمدها.</p>' +
            '<div class="list">' + body + '</div>' +
            broadcastBlock() +
            usersBlock();
    }

    function displayNameOk(name) {
        var t = String(name || '').trim();
        if (!t) return false;
        return t.split(/\s+/).filter(function (w) { return w.length > 0; }).length >= 2;
    }

    function myDisplayName() {
        var p = api.user && api.user.profile;
        return (p && (p.display_name || p.full_name)) || '';
    }

    function viewNamePrompt() {
        var current = myDisplayName();
        return '<h1 class="page-title">داير إسمك يظهر بمنو؟</h1>' +
            '<p class="page-sub">الاسم دا بيظهر مع كل محاضرة بتضيفها، عشان الناس تعرف مين أضافها.</p>' +
            '<div class="card"><div class="field"><label for="dn-name">اسمك اللي بيظهر</label>' +
            '<input id="dn-name" value="' + esc(current) + '" autocomplete="name" placeholder="مثال: المقداد إبراهيم">' +
            '<p class="hintline" id="dn-hint">اكتب اسمين على الأقل، بالعربي أو الإنجليزي.</p></div>' +
            '<p class="form-error" id="dn-error" hidden></p>' +
            '<button class="btn primary block" data-save-display-name>احفظ الاسم</button></div>' +
            '<p class="muted small">تقدر تغيّره في أي وقت من «حسابي». ولو ما داير هسع، <a href="#/home">كمّل من غير اسم</a>.</p>';
    }

    async function saveDisplayName() {
        var input = document.getElementById('dn-name');
        var err = document.getElementById('dn-error');
        var btn = document.querySelector('[data-save-display-name]');
        var hint = document.getElementById('dn-hint');
        if (!input) return;
        var value = input.value.trim().replace(/\s+/g, ' ');
        err.hidden = true;
        if (hint) hint.hidden = false;
        if (!displayNameOk(value)) {
            // الخطأ بيحل محل سطر المساعدة، ما بيتكررش تحته
            if (hint) hint.hidden = true;
            err.hidden = false;
            err.textContent = 'اكتب اسمين على الأقل، بالعربي أو الإنجليزي.';
            return;
        }
        if (btn) { btn.disabled = true; btn.textContent = 'بنحفظ…'; }
        try {
            await api.setDisplayName(value);
            await api.loadProfile();
            toast('اتحفظ. اسمك هيظهر مع محاضراتك.');
            location.hash = '#/home';
            render();
        } catch (e) {
            err.hidden = false;
            err.textContent = 'ما قدرنا نحفظ الاسم. جرّب تاني.';
            if (btn) { btn.disabled = false; btn.textContent = 'احفظ الاسم'; }
        }
    }

    function usersBlock() {
        var users = state.users || [];
        var withName = users.filter(function (u) { return u.has_name; }).length;
        var totalLectures = users.reduce(function (a, u) { return a + (Number(u.lectures) || 0); }, 0);
        var totalApproved = users.reduce(function (a, u) { return a + (Number(u.approved) || 0); }, 0);
        var contributors = users.filter(function (u) { return (Number(u.lectures) || 0) > 0; }).length;
        var rows = users.map(function (u) {
            var nm = (u.name || '').trim();
            var n = Number(u.lectures) || 0;
            var ap = Number(u.approved) || 0;
            return '<div class="urow">' +
                '<span class="t"><b>' + (nm ? esc(nm) : '<span class="muted">ما حدّد اسم بعد</span>') + '</b>' +
                '<small dir="ltr">' + esc(u.email || '') + '</small></span>' +
                '<span class="ubadge' + (u.has_name ? ' on' : '') + '">' + (u.has_name ? 'اسمه محدّد' : 'ما حدّد اسم') + '</span>' +
                '<span class="ujoin">انضم ' + esc(fmtDate(u.joined)) + ' · ' +
                (n ? 'أضاف ' + arNum(n) + ' محاضرة' + (ap !== n ? ' (' + arNum(ap) + ' معتمدة)' : '') : 'ما أضاف شي بعد') +
                '</span></div>';
        }).join('');
        return '<div class="card"><h3>المستخدمين · ' + arNum(users.length) + '</h3>' +
            '<div class="ustats"><div><b>' + arNum(totalLectures) + '</b><small>محاضرة أضافها الأعضاء</small></div>' +
            '<div><b>' + arNum(totalApproved) + '</b><small>معتمدة ومنشورة</small></div>' +
            '<div><b>' + arNum(contributors) + '</b><small>عضو أضاف محاضرة</small></div></div>' +
            '<p class="muted small">كل اللي سجّلوا في التطبيق، ووقت ما انضموا. ' + arNum(withName) + ' منهم حدّدوا اسمهم.</p>' +
            (users.length ? '<div class="ulist">' + rows + '</div>' : '<p class="muted small">ما في مستخدمين بعد.</p>') +
            '</div>';
    }

    function viewAccount() {
        var profile = api.user && api.user.profile;
        var name = myDisplayName() || 'عضو';
        var role = api.isAdmin ? 'مشرف المكتبة' : 'عضو';
        var pending = state.mine.filter(function (l) { return l.status === 'pending'; }).length;
        return '<h1 class="page-title">حسابي</h1>' +
            '<div class="card"><h3>' + esc(name) + '</h3>' +
            '<p class="muted">' + esc((api.user && api.user.email) || '') + ' · ' + role + '</p>' +
            usernameBlock() +
            (api.mode === 'demo' ? '<p class="muted small">وضع العرض المحلي</p>' : '') +
            '</div>' +
            '<div class="grid">' +
            '<a class="year-card" href="#/favorites"><span class="t"><b>المفضلة</b><small>' + arNum(state.favs.size) + ' محاضرة محفوظة</small></span><span class="chev">›</span></a>' +
            '<a class="year-card" href="#/mine"><span class="t"><b>طلباتي</b><small>' + arNum(state.mine.length) + ' طلب · ' + arNum(pending) + ' قيد المراجعة</small></span><span class="chev">›</span></a>' +
            (api.isAdmin ? '<a class="year-card" href="#/review"><span class="t"><b>المراجعة</b><small>' + arNum(state.queue.length) + ' طلب بانتظارك</small></span><span class="chev">›</span></a>' : '') +
            '<a class="year-card" href="#/name"><span class="t"><b>اسمك اللي بيظهر</b><small>' + esc(myDisplayName() || 'ما حدّدت اسم بعد') + '</small></span><span class="chev">›</span></a>' +
            (api.mode === 'supabase'
                ? '<a class="year-card" href="#/password"><span class="t"><b>' + (api.isAdmin ? 'غيّر كلمة سر المشرف' : 'غيّر كلمة السر') + '</b><small>من هنا، بكلمة السر الحالية</small></span><span class="chev">›</span></a>'
                : '') +
            (api.mode === 'supabase'
                ? '<a class="year-card" href="#/notify"><span class="t"><b>الإشعارات</b><small>رسائل المشرف في تلفونك</small></span><span class="chev">›</span></a>'
                : '') +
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
            if (msg.indexOf('TAKEN') !== -1) err.textContent = 'الاسم دا محجوز، جرّب غيره.';
            else if (msg.indexOf('username_format') !== -1 || msg.indexOf('check constraint') !== -1) err.textContent = 'الاسم ما مسموح: حروف إنجليزي صغيرة وأرقام و _ أو . بس، من 3 لـ 30 حرف، وبدون أسماء محجوزة.';
            else err.textContent = 'ما قدرنا نحفظ الاسم. جرّب تاني.';
            err.hidden = false;
            if (btn) { btn.disabled = false; btn.textContent = 'احفظ اسم المستخدم'; }
        }
    }

    /* ------------------------- كلمة السر ------------------------- */

    function viewPassword() {
        var isAdmin = api.isAdmin;
        return '<h1 class="page-title">' + (isAdmin ? 'كلمة سر المشرف' : 'كلمة السر') + '</h1>' +
            '<p class="page-sub">' + (isAdmin ? 'دي كلمة السر اللي بتدخل بيها وتوافق على المحاضرات.' : 'دي كلمة السر اللي بتدخل بيها.') + '</p>' +
            '<div class="card">' +
            '<div class="field"><label for="pw-cur">كلمة السر الحالية</label>' +
            '<input id="pw-cur" type="password" autocomplete="current-password"></div>' +
            '<div class="field"><label for="pw-new">كلمة السر الجديدة</label>' +
            '<input id="pw-new" type="password" autocomplete="new-password">' +
            '<p class="hintline" id="pw-hint">٨ حروف على الأقل.</p></div>' +
            '<div class="field"><label for="pw-new2">كرّر كلمة السر الجديدة</label>' +
            '<input id="pw-new2" type="password" autocomplete="new-password"></div>' +
            '<p class="form-error" id="pw-error" hidden></p>' +
            '<button class="btn primary block" data-save-password>غيّر كلمة السر</button></div>' +
            '<p class="muted small">بعد التغيير، كلمة السر القديمة ما بتشتغل. لو نسيت الحالية، ما بنقدر نرجّعها من هنا.</p>';
    }

    function pwError(text) {
        var err = document.getElementById('pw-error');
        var hint = document.getElementById('pw-hint');
        // الخطأ بيحل محل سطر المساعدة، ما بيتكررش تحته
        if (hint) hint.hidden = true;
        if (err) { err.hidden = false; err.textContent = text; }
    }

    async function savePassword() {
        var curEl = document.getElementById('pw-cur');
        var newEl = document.getElementById('pw-new');
        var new2El = document.getElementById('pw-new2');
        var btn = document.querySelector('[data-save-password]');
        var hint = document.getElementById('pw-hint');
        var err = document.getElementById('pw-error');
        if (!curEl || !newEl || !new2El) return;
        var cur = curEl.value || '';
        var next = newEl.value || '';
        var next2 = new2El.value || '';
        if (err) err.hidden = true;
        if (hint) hint.hidden = false;
        if (!cur) { pwError('اكتب كلمة السر الحالية.'); return; }
        if (next.length < 8) { pwError('كلمة السر الجديدة قصيرة: ٨ حروف على الأقل.'); return; }
        if (next !== next2) { pwError('كلمة السر الجديدة ما متطابقة في الخانتين.'); return; }
        if (next === cur) { pwError('كلمة السر الجديدة زي القديمة. اختار واحدة تانية.'); return; }
        if (btn) { btn.disabled = true; btn.textContent = 'بنغيّر…'; }
        try {
            await api.changePassword(cur, next);
            toast('كلمة السر اتغيرت. استخدمها من بعد دا.');
            location.hash = '#/account';
            render();
        } catch (e) {
            var msg = String((e && e.message) || '');
            if (msg === 'bad_current') pwError('كلمة السر الحالية ما صح. جرّب تاني.');
            else if (msg === 'no_email') pwError('ما لقينا بريد حسابك. سجّل خروج ودخل تاني.');
            else if (msg.indexOf('weak') !== -1 || msg.indexOf('short') !== -1) pwError('كلمة السر ضعيفة. اختار واحدة أقوى.');
            else if (msg === 'no_server') pwError('ما بنقدر نغيّرها في وضع العرض.');
            else pwError('ما قدرنا نغيّر كلمة السر. جرّب تاني.');
            if (btn) { btn.disabled = false; btn.textContent = 'غيّر كلمة السر'; }
        }
    }

    /* ------------------------- الإشعارات ------------------------- */

    function pushB64u(value) {
        var pad = '='.repeat((4 - (value.length % 4)) % 4);
        var base64 = (value + pad).replace(/-/g, '+').replace(/_/g, '/');
        var raw = atob(base64);
        var out = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
        return out;
    }

    function pushSupported() {
        return !!(('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window) && CFG.VAPID_PUBLIC_KEY);
    }

    /* شاشة الإشعارات بتظهر مرة واحدة بس بعد ما العضو يعمل حساب. */
    var PUSH_PROMPT_KEY = 'mt.pushprompt.';
    function pushPromptDone() {
        try { return !!localStorage.getItem(PUSH_PROMPT_KEY + ((api.user && api.user.id) || 'anon')); } catch (e) { return true; }
    }
    function markPushPromptDone() {
        try { localStorage.setItem(PUSH_PROMPT_KEY + ((api.user && api.user.id) || 'anon'), '1'); } catch (e) { /* بنكمل */ }
    }

    async function pushState() {
        if (!pushSupported()) return 'unsupported';
        if (Notification.permission === 'denied') return 'blocked';
        try {
            var reg = await navigator.serviceWorker.ready;
            var sub = await reg.pushManager.getSubscription();
            if (sub && Notification.permission === 'granted') return 'on';
        } catch (e) { /* ما قدرنا نسأل */ }
        return Notification.permission === 'granted' ? 'granted' : 'off';
    }

    var PUSH_TEXT = {
        on: 'الإشعارات شغالة في الجهاز دا. أول ما المشرف يرسل رسالة بتوصلك في إشعارات التلفون.',
        granted: 'سماح التلفون مفتوح، بس الجهاز دا ما مربوط بالإشعارات بعد.',
        off: 'محتاج تسمح بالإشعارات في التلفون، وبعدها تربط الجهاز.',
        blocked: 'الإشعارات مقفولة من إعدادات التلفون. لو سمحت بيها من هناك، ارجع هنا واضغط الزر تحت.',
        unsupported: 'النسخة دي ما بتقدر تطلب السماح بنفسها. نزّل النسخة الجديدة من التطبيق (1.3)، أو فعّل الإشعارات من إعدادات التلفون.'
    };

    var PUSH_STEPS = 'عشان تفتحو: التطبيقات ← Medoria ← الإشعارات ← سماح. ولو بتفتح من المتصفح: اضغط القفل جنب العنوان ← الإشعارات ← السماح.';

    function viewNotify() {
        return (state.justSignedUp
            ? '<div class="alert-card"><b>حسابك جاهز</b><small>خطوة أخيرة: سمح الإشعارات عشان توصلك رسائل المشرف والمحاضرات الجديدة.</small></div>'
            : '') +
            '<h1 class="page-title">الإشعارات</h1>' +
            '<p class="page-sub">رسائل المشرف والمحاضرات الجديدة توصلك في إشعارات التلفون، حتى لو التطبيق مقفول.</p>' +
            '<div class="card"><div id="push-lines"><p class="muted">بنتأكد من الإشعارات…</p></div>' +
            '<div class="btn-row" id="push-actions"></div>' +
            '<p class="form-error" id="push-error" hidden></p></div>' +
            '<p class="muted small">تقدر تقفلها في أي وقت من هنا، أو من إعدادات التلفون. لو قفلتها، الرسائل بتظهر ليك جوّا التطبيق لما تفتحو.</p>';
    }

    function pushLine(ok, label, note) {
        return '<div class="prow' + (ok ? ' ok' : '') + '"><span class="pmark" aria-hidden="true">' +
            (ok
                ? '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>'
                : '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M11 7h2v6h-2zm0 8h2v2h-2z" /><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16z"/></svg>') +
            '</span><span class="ptext"><b>' + label + '</b><small>' + note + '</small></span></div>';
    }

    async function paintPushState() {
        var host = document.getElementById('push-lines');
        var actions = document.getElementById('push-actions');
        if (!host || !actions) return;
        var perm = ('Notification' in window) ? Notification.permission : 'unsupported';
        var st = 'unsupported';
        try { st = await pushState(); } catch (e) { st = 'unsupported'; }
        var permOk = perm === 'granted';
        var subOk = st === 'on';
        host.innerHTML =
            pushLine(permOk, 'سماح التلفون',
                permOk ? 'التلفون مسموح للميدوريا تبعت إشعارات.'
                    : (perm === 'denied' ? 'مقفول. ' + PUSH_STEPS : 'لسع ما اتسمح بيه.')) +
            pushLine(subOk, 'ربط الجهاز', subOk ? 'الجهاز دا مربوط، بيوصله كل جديد.' : 'الجهاز ما مربوط بعد.');

        /* الزر موجود في كل الحالات — حتى لو الإشعارات ما مدعومة في المتصفح دا،
           عشان العضو ما يلقى نفسه قدام تحذيرين وما في شي يضغطو. */
        if (st === 'on') {
            actions.innerHTML = '<button class="btn block" data-push-toggle="off">اقفل الإشعارات</button>';
            return;
        }
        if (st === 'unsupported') {
            actions.innerHTML = '<button class="btn primary block" data-push-steps>فعّل الإشعارات من إعدادات Medoria</button>' +
                '<p class="hintline">الإشعارات بتتفتح من إعدادات التلفون: التطبيقات ← Medoria ← الإشعارات ← سماح. ولو النسخة اللي عندك قديمة، نزّل النسخة الجديدة 1.3 وهي بتسألك السماح جوّا التطبيق.</p>';
            return;
        }
        if (perm === 'denied') {
            actions.innerHTML = '<button class="btn primary block" data-push-steps>شوف خطوات السماح</button>';
            return;
        }
        var label = permOk ? 'شغّل الإشعارات' : 'سماح للإشعارات';
        actions.innerHTML = '<button class="btn primary block" data-push-toggle="on">' + label + '</button>';
    }

    /* خطوات السماح: المتصفح ما بيقدر يفتح إعدادات التلفون، فبنشرحها. */
    function showPushSteps() {
        sheetBody.innerHTML = '<h3 id="sheet-title">خطوات سماح الإشعارات</h3>' +
            '<p class="meta">' + esc(PUSH_STEPS) + '</p>' +
            '<p class="meta">بعد ما تسمح من إعدادات التلفون، ارجع هنا واضغط «شغّل الإشعارات» تاني.</p>' +
            '<div class="btn-row"><button class="btn primary block" data-close>تمام</button></div>';
        sheet.hidden = false;
        sheet.classList.remove('open');
        requestAnimationFrame(function () { sheet.classList.add('open'); });
        document.body.style.overflow = 'hidden';
    }

    async function enablePush() {
        var err = document.getElementById('push-error');
        var btn = document.querySelector('[data-push-toggle]');
        if (err) err.hidden = true;
        if (btn) { btn.disabled = true; btn.textContent = 'بنشغّل…'; }
        try {
            var perm = await Notification.requestPermission();
            if (perm !== 'granted') {
                if (err) { err.hidden = false; err.textContent = 'ما اتسمحت الإشعارات. لو غيّرت رأيك، شغّلها من إعدادات المتصفح.'; }
                await paintPushState();
                return;
            }
            var reg = await navigator.serviceWorker.ready;
            var sub = await reg.pushManager.getSubscription();
            if (!sub) {
                sub = await reg.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: pushB64u(CFG.VAPID_PUBLIC_KEY)
                });
            }
            var json = sub.toJSON();
            await api.savePushSub(json);
            toast('الإشعارات شغالة. بوصلك كل جديد.');
        } catch (e) {
            if (err) { err.hidden = false; err.textContent = 'ما قدرنا نشغّل الإشعارات في الجهاز دا. جرّب تاني.'; }
        }
        await paintPushState();
    }

    async function disablePush() {
        var btn = document.querySelector('[data-push-toggle]');
        if (btn) { btn.disabled = true; btn.textContent = 'بنقفل…'; }
        try {
            var reg = await navigator.serviceWorker.ready;
            var sub = await reg.pushManager.getSubscription();
            if (sub) {
                try { await api.deletePushSub(sub.endpoint); } catch (e) { /* بنكمل */ }
                await sub.unsubscribe();
            }
            toast('الإشعارات اتقفلت.');
        } catch (e) { /* بنكمل */ }
        await paintPushState();
    }

    /* ------------------------- رسالة المشرف للكل ------------------------- */

    function broadcastBlock() {
        return '<div class="card"><h3>رسالة لكل المستخدمين</h3>' +
            '<div class="field"><label for="bc-title">العنوان</label>' +
            '<input id="bc-title" maxlength="120" placeholder="مثال: محاضرات جديدة نزلت"></div>' +
            '<div class="field"><label for="bc-body">الرسالة</label>' +
            '<textarea id="bc-body" rows="3" maxlength="500" placeholder="اكتب الرسالة اللي توصل لكل الطلبة"></textarea></div>' +
            '<p class="muted small" id="bc-reach">بنجيب عدد اللي شغّلوا الإشعارات…</p>' +
            '<p class="form-error" id="bc-error" hidden></p>' +
            '<button class="btn primary block" data-send-broadcast>أرسل للكل</button>' +
            '<p class="muted small">بتوصل بس للي شغّلوا الإشعارات في تلفونهم. الباقين بتظهر ليهم جوّا التطبيق أول ما يفتحوه.</p></div>';
    }

    async function paintReach() {
        var line = document.getElementById('bc-reach');
        if (!line) return;
        try {
            var r = await api.pushReach();
            var n = Number(r && r.subscribed) || 0;
            var m = Number(r && r.users) || 0;
            line.textContent = n
                ? 'هتوصل لـ ' + arNum(n) + ' من ' + arNum(m) + ' عضو شغّلوا الإشعارات. الباقين بتظهر ليهم جوّا التطبيق.'
                : 'ما في حد شغّل الإشعارات بعد (' + arNum(m) + ' عضو). الرسالة بتظهر ليهم جوّا التطبيق بس.';
        } catch (e) {
            line.textContent = '';
        }
    }

    async function sendBroadcast() {
        var titleEl = document.getElementById('bc-title');
        var bodyEl = document.getElementById('bc-body');
        var err = document.getElementById('bc-error');
        var btn = document.querySelector('[data-send-broadcast]');
        if (!titleEl || !bodyEl) return;
        var title = titleEl.value.trim();
        var text = bodyEl.value.trim();
        if (err) err.hidden = true;
        if (!title) { if (err) { err.hidden = false; err.textContent = 'اكتب عنوان الرسالة.'; } return; }
        if (!text) { if (err) { err.hidden = false; err.textContent = 'اكتب نص الرسالة.'; } return; }
        var ok = await askSheet('ترسل لكل المستخدمين؟', 'الرسالة: ' + title + '\n' + text, 'أرسل', false);
        if (!ok) return;
        if (btn) { btn.disabled = true; btn.textContent = 'بنرسل…'; }
        try {
            var res = await api.sendBroadcast(title, text);
            var n = Number(res && res.sent) || 0;
            toast(n ? 'اترسلت لـ ' + arNum(n) + ' عضو.' : 'اتحفظت. ما في حد شغّل الإشعارات بعد.');
            titleEl.value = '';
            bodyEl.value = '';
            try { state.broadcast = await api.latestBroadcast(); } catch (e) { /* بنكمل */ }
            render();
        } catch (e) {
            if (err) { err.hidden = false; err.textContent = 'ما قدرنا نرسل. جرّب تاني.'; }
            if (btn) { btn.disabled = false; btn.textContent = 'أرسل للكل'; }
        }
    }

    function broadcastCard() {
        var b = state.broadcast;
        if (!b) return '';
        var seen = '';
        try { seen = localStorage.getItem('mt.bcast.' + b.id) || ''; } catch (e) { seen = ''; }
        if (seen) return '';
        return '<div class="card bcast"><div class="section-head"><h2>رسالة من المشرف</h2>' +
            '<button class="more" data-bcast-dismiss="' + esc(b.id) + '">تم</button></div>' +
            '<p><b>' + esc(b.title) + '</b></p><p>' + esc(b.body) + '</p></div>';
    }

    function viewAbout() {
        var contact = CFG.CONTACT_EMAIL || '';
        return '<h1 class="page-title">Medoria — الحقيبة الطبية</h1>' +
            '<p class="page-sub">' + esc(CFG.FACULTY_NAME || 'كلية الطب') + '</p>' +
            '<div class="card"><h3>الحقيبة دي شنو؟</h3>' +
            '<p>Medoria الحقيبة الطبية: مكتبة محاضرات كلية الطب والجراحة (الباطنية، الأطفال، النساء والتوليد، الجراحة العامة): سلايدات وملازم وتسجيلات، أي عضو يقدر يضيف، والمشرف بيراجع قبل النشر. كل محاضرة مكتوب عليها المادة وتاريخها، واسم الدكتور لو معروف.</p>' +
            '<p>أول ما تفتح المحاضرة، بتتحفظ على جهازك وتفتح بعدها بدون إنترنت.</p></div>' +
            '<div class="card"><h3>الحقوق والإزالة</h3>' +
            '<p>السلايدات والتسجيلات ملك الدكتور اللي عملها، وأحياناً ملك الكلية. اللي بيرفع محاضرة لازم يكون أخد إذن صاحبها، واسم الدكتور بيظهر معاها لو معروف.</p>' +
            '<p>لو انت الدكتور وطلبت إننا نشيل محاضرة، بنشيلها في نفس اليوم.</p>' +
            (contact
                ? '<div class="btn-row"><a class="btn" href="mailto:' + esc(contact) + '?subject=' + encodeURIComponent('طلب إزالة محتوى') + '">اطلب إزالة محتوى</a></div>'
                : '<p class="muted small">حط بريدك في <b>config.js</b> تحت <b>CONTACT_EMAIL</b> عشان يظهر زر طلب الإزالة.</p>') +
            '</div>' +
            '<div class="card"><h3>مين بيوافق؟</h3>' +
            '<p>المشرف بس، والصلاحية دي محفوظة في قاعدة البيانات نفسها ما في الواجهة. أي محاضرة حالتها «قيد المراجعة» أو «مرفوض» ما بيشوفها غير اللي رفعها والمشرف.</p></div>';
    }

    function viewSearch() {
        var q = norm(state.q);
        var tokens = q.split(' ').filter(function (t) { return t.length > 0; });
        var results = state.lectures.filter(function (l) {
            /* اسم الدكتور محفوظ في سجل الدكتور، فبنقراه من doctorName() كمان:
               بدونه البحث باسم الدكتور ما بيلقى ولا محاضرة. */
            var hay = norm([l.title, l.doctor, doctorName(l), l.subject, subjectMeta(l.subject).en, (TYPES[l.kind] || {}).label].join(' '));
            for (var i = 0; i < tokens.length; i++) { if (hay.indexOf(tokens[i]) === -1) return false; }
            return tokens.length > 0;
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
            '<p class="page-sub">«' + esc(state.q) + '» · ' + arNum(results.length) + ' محاضرة' +
            (hits.length ? ' · ' + arNum(hits.length) + ' صفحة جوّا النص' : '') + '</p>' +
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
        /* v69 — أربعة عناصر بس في الشريط، والإضافة من الزر الدائري في النص */
        var items = [
            { id: 'home', label: 'الرئيسية', href: '#/', icon: 'M240-200h120v-200q0-17 11.5-28.5T400-440h160q17 0 28.5 11.5T600-400v200h120v-360L480-740 240-560v360Zm-80 0v-360q0-19 8.5-36t23.5-28l240-180q21-16 48-16t48 16l240 180q15 11 23.5 28t8.5 36v360q0 33-23.5 56.5T720-120H560q-17 0-28.5-11.5T520-160v-200h-80v200q0 17-11.5 28.5T400-120H240q-33 0-56.5-23.5T160-200Zm320-270Z' },
            { id: 'browse', label: 'المواد', href: '#/browse', icon: 'M260-320q47 0 91.5 10.5T440-278v-394q-41-24-87-36t-93-12q-36 0-71.5 7T120-692v396q35-12 69.5-18t70.5-6Zm260 42q44-21 88.5-31.5T700-320q36 0 70.5 6t69.5 18v-396q-33-14-68.5-21t-71.5-7q-47 0-93 12t-87 36v394Zm-40 97q-14 0-26.5-3.5T430-194q-39-23-82-34.5T260-240q-42 0-82.5 11T100-198q-21 11-40.5-1T40-234v-482q0-11 5.5-21T62-752q46-24 96-36t102-12q58 0 113.5 15T480-740q51-30 106.5-45T700-800q52 0 102 12t96 36q11 5 16.5 15t5.5 21v482q0 23-19.5 35t-40.5 1q-37-20-77.5-31T700-240q-45 0-88 11.5T530-194q-11 6-23.5 9.5T480-181ZM280-494Zm280-115q0-9 6.5-18.5T581-640q29-10 58-15t61-5q20 0 39.5 2.5T778-651q9 2 15.5 10t6.5 18q0 17-11 25t-28 4q-14-3-29.5-4.5T700-600q-26 0-51 5t-48 13q-18 7-29.5-1T560-609Zm0 220q0-9 6.5-18.5T581-420q29-10 58-15t61-5q20 0 39.5 2.5T778-431q9 2 15.5 10t6.5 18q0 17-11 25t-28 4q-14-3-29.5-4.5T700-380q-26 0-51 4.5T601-363q-18 7-29.5-.5T560-389Zm0-110q0-9 6.5-18.5T581-530q29-10 58-15t61-5q20 0 39.5 2.5T778-541q9 2 15.5 10t6.5 18q0 17-11 25t-28 4q-14-3-29.5-4.5T700-490q-26 0-51 5t-48 13q-18 7-29.5-1T560-499Z' },
            { id: 'favorites', label: 'المفضلة', href: '#/favorites', icon: 'M451.5-152q-14.5-5-25.5-16l-69-63q-106-97-191.5-192.5T80-634q0-94 63-157t157-63q53 0 100 22.5t80 61.5q33-39 80-61.5T660-854q94 0 157 63t63 157q0 115-85 211T602-230l-68 62q-11 11-25.5 16t-28.5 5q-14 0-28.5-5ZM442-690q-29-41-62-62.5T300-774q-60 0-100 40t-40 100q0 52 37 110.5T285.5-410q51.5 55 106 103t88.5 79q34-31 88.5-79t106-103Q726-465 763-523.5T800-634q0-60-40-100t-100-40q-47 0-80 21.5T518-690q-7 10-17 15t-21 5q-11 0-21-5t-17-15Zm38 189Z' },
            { id: 'account', label: 'حسابي', href: '#/account', icon: 'M480-480q-66 0-113-47t-47-113q0-66 47-113t113-47q66 0 113 47t47 113q0 66-47 113t-113 47ZM160-240v-32q0-34 17.5-62.5T224-378q62-31 126-46.5T480-440q66 0 130 15.5T736-378q29 15 46.5 43.5T800-272v32q0 33-23.5 56.5T720-160H240q-33 0-56.5-23.5T160-240Zm80 0h480v-32q0-11-5.5-20T700-306q-54-27-109-40.5T480-360q-56 0-111 13.5T260-306q-9 5-14.5 14t-5.5 20v32Zm240-320q33 0 56.5-23.5T560-640q0-33-23.5-56.5T480-720q-33 0-56.5 23.5T400-640q0 33 23.5 56.5T480-560Zm0-80Zm0 400Z' }
        ];
        return items.map(function (item) {
            return '<a href="' + item.href + '" data-tab="' + item.id + '"' + (item.id === active ? ' aria-current="page"' : '') + '>' +
                '<span class="ic"><svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="' + item.icon + '"/></svg></span>' +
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

    /* ---------- رايبل Material على كل حاجة بتتضغط ---------- */
    /* حساب الاختبار: اسمه ما يظهر على المحتوى المنشور */
    var HIDDEN_UPLOADERS = ['eb4b5424-a1bc-483a-8fc0-7f0101ceb784', '4896fe13-919c-45c9-b61f-de005cb0e050', 'e388ce38-62a8-4402-8f59-7c7fcc66167c'];
    function uploaderHidden(l) {
        return !!l && HIDDEN_UPLOADERS.indexOf(l.submitted_by) !== -1;
    }

    if (updBtn) updBtn.addEventListener('click', openUpdate);
    setTimeout(checkUpdate, 1500);
    setInterval(checkUpdate, 30 * 60 * 1000);
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden) checkUpdate();
    });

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

    /* ---------- تحديث التطبيق: نقارن نسختنا بالنسخة المنشورة ---------- */
    var UPD_SITE = (window.APP_CONFIG && window.APP_CONFIG.SITE_URL) || 'https://mahadarat-med.github.io/';
    function verNum(v) {
        return String(v || '0').split('.').map(function (x) { return parseInt(x, 10) || 0; });
    }
    function verGt(a, b) {
        var x = verNum(a), y = verNum(b), n = Math.max(x.length, y.length);
        for (var i = 0; i < n; i++) {
            if ((x[i] || 0) > (y[i] || 0)) return true;
            if ((x[i] || 0) < (y[i] || 0)) return false;
        }
        return false;
    }
    function paintUpd(show) {
        if (!updEl) return;
        updEl.hidden = !show;
        if (show && app && updEl.parentNode !== app) app.insertBefore(updEl, app.firstChild);
    }
    function checkUpdate() {
        if (!updEl) return;
        var forced = /(^|[?&])upd=1(&|$)/.test(location.search);
        fetch('version.json?t=' + Date.now(), { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
                if (forced) { paintUpd(true); return; }
                if (!d || !d.version) { paintUpd(false); return; }
                if (d.site) UPD_SITE = d.site;
                paintUpd(verGt(d.version, (window.APP_CONFIG || {}).APP_VERSION));
            })
            .catch(function () { paintUpd(forced); });
    }
    function openUpdate() {
        var url = UPD_SITE || 'https://mahadarat-med.github.io/';
        var w = window.open(url, '_blank', 'noopener');
        if (!w) location.href = url;
    }

    /* ---------- اختيار القسم والمادة (المواد الطبية / الحالات) ---------- */
    var pkEl = document.getElementById('pk-sheet');
    var pkBody = document.getElementById('pk-body');
    var pkOnPick = null;
    var SECTIONS = [
        { key: 'materials', ar: 'المواد الطبية', en: SEC_EN.materials },
        { key: 'cases', ar: SEC_LABEL.cases, en: SEC_EN.cases }
    ];
    function openPicker(mode, current, onPick) {
        if (!pkEl || !pkBody) return;
        pkOnPick = onPick;
        pkBody.innerHTML = SECTIONS.map(function (sec) {
            var items = subjectsOf().map(function (s) {
                var on = (sec.key === mode && s.name === current);
                return '<button type="button" class="pk-item' + (on ? ' on' : '') + '" data-pk-sec="' + sec.key + '" data-pk-sub="' + esc(s.name) + '">' +
                    '<span class="pk-n">' + esc(s.name) + '</span>' +
                    '<span class="pk-e">' + esc(s.en || '') + '</span>' +
                    (sec.key === 'cases' ? '<span class="pk-tag">حالة</span>' : '') +
                    '</button>';
            }).join('');
            return '<div class="pk-sec"><div class="pk-sh"><b>' + esc(sec.ar) + '</b>' + (sec.en && sec.en !== sec.ar ? '<span>' + esc(sec.en) + '</span>' : '') + '</div>' + items + '</div>';
        }).join('');
        pkEl.hidden = false;
        document.body.classList.add('pk-open');
    }
    function closePicker() {
        if (!pkEl) return;
        pkEl.hidden = true;
        document.body.classList.remove('pk-open');
        pkOnPick = null;
    }
    if (pkBody) {
        pkBody.addEventListener('click', function (e) {
            var b = e.target.closest('[data-pk-sub]');
            if (!b) return;
            var sec = b.getAttribute('data-pk-sec');
            var sub = b.getAttribute('data-pk-sub');
            var fn = pkOnPick;
            closePicker();
            if (fn) fn(sec, sub);
        });
    }
    document.addEventListener('click', function (e) {
        if (e.target.closest('[data-pk-close]')) { closePicker(); }
    });

    function render() {
        var signedIn = api.isSignedIn;
        topEl.hidden = !signedIn;
        searchbox.hidden = !signedIn;
        tabsEl.hidden = !signedIn;
        document.getElementById('brand-title').innerHTML = 'Medoria <span class="brand-ar">الحقيبة الطبية</span>';
        document.getElementById('brand-sub').textContent = 'محاضرات ' + (CFG.FACULTY_NAME || 'كلية الطب والجراحة') + ' · ' + arNum(visibleCount()) + ' محاضرة';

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
        } else if (parts[0] === 'other') {
            html = viewOther(decodeURIComponent(parts[1] || '')); active = 'browse';
        } else if (parts[0] === 'sheets') {
            html = viewSheets(decodeURIComponent(parts[1] || '')); active = 'browse';
        } else if (parts[0] === 'audio') {
            html = viewAudio(decodeURIComponent(parts[1] || '')); active = 'browse';
        } else if (parts[0] === 'd') {
            html = viewDoctor(decodeURIComponent(parts[1] || '')); active = 'browse';
        } else if (parts[0] === 'add') {
            html = viewAdd(); active = 'add';
        } else if (parts[0] === 'cases') {
            html = parts[2] ? viewCaseSection(decodeURIComponent(parts[1]), decodeURIComponent(parts[2]))
                : (parts[1] ? viewCaseList(decodeURIComponent(parts[1])) : viewCasesBrowse());
            active = 'browse';
        } else if (parts[0] === 'case') {
            html = viewCase(decodeURIComponent(parts[1] || '')); active = 'browse';
        } else if (parts[0] === 'case-new') {
            html = viewCaseNew(parts[1] ? decodeURIComponent(parts[1]) : '', parts[2] ? decodeURIComponent(parts[2]) : ''); active = 'browse';
        } else if (parts[0] === 'favorites') {
            html = viewFavorites(); active = 'favorites';
        } else if (parts[0] === 'mine') {
            html = viewMine(); active = 'account';
        } else if (parts[0] === 'review') {
            html = api.isAdmin ? viewReview() : notFound(); active = 'review';
        } else if (parts[0] === 'downloads') {
            html = viewAccount(); active = 'account';
        } else if (parts[0] === 'name') {
            html = viewNamePrompt(); active = 'account';
        } else if (parts[0] === 'password') {
            html = viewPassword(); active = 'account';
        } else if (parts[0] === 'reset') {
            html = state.recoveryActive ? viewResetPassword() : notFound(); active = 'account';
        } else if (parts[0] === 'notify') {
            html = viewNotify(); active = 'account';
        } else if (parts[0] === 'about') {
            html = viewAbout(); active = 'account';
        } else if (parts[0] === 'account') {
            html = viewAccount(); active = 'account';
        } else {
            html = notFound();
        }

        if (topEl && topEl.offsetHeight) {
            document.documentElement.style.setProperty('--hdr', topEl.offsetHeight + 'px');
        }
        app.innerHTML = html;
        if (updEl && !updEl.hidden) app.insertBefore(updEl, app.firstChild);
        tabsEl.innerHTML = tabsFor(active);
        qClear.hidden = !qInput.value;

        if (parts[0] === 'add') wireAddForm();
        if (parts[0] === 'case-new') wireCaseSubject();
        if (parts[0] === 'notify') paintPushState();
        if (parts[0] === 'review' && api.isAdmin) paintReach();
        /* v72 — زر الإضافة الدائري في صفحات المحتوى: الرئيسية، المواد، المفضلة، وقسم Cases & Problems */
        if (fabEl) {
            var contentPage = !parts.length || parts[0] === 'browse' || parts[0] === 's' || parts[0] === 'd' || parts[0] === 'other' || parts[0] === 'sheets' || parts[0] === 'audio' || parts[0] === 'favorites' || parts[0] === 'cases';
            fabEl.hidden = !contentPage;
        }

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
        var hidden = document.getElementById('a-subject');
        var btn = document.getElementById('a-subject-btn');
        var val = document.getElementById('a-subject-val');
        if (!hidden || !btn) return;
        var list = subjectsOf();
        var pick = state.pendingSubject || (list[0] ? list[0].name : '');
        state.pendingSubject = null;
        hidden.value = pick;
        if (val) val.textContent = pick || 'اختر المادة';
        btn.addEventListener('click', function () {
            openPicker('materials', hidden.value, function (sec, sub) {
                if (sec === 'cases') { location.hash = '#/case-new/' + encodeURIComponent(sub); return; }
                hidden.value = sub;
                if (val) val.textContent = sub;
            });
        });
    }

    function wireCaseSubject() {
        var hidden = document.getElementById('c-subject');
        var btn = document.getElementById('c-subject-btn');
        var val = document.getElementById('c-subject-val');
        if (!hidden || !btn) return;
        btn.addEventListener('click', function () {
            openPicker('cases', hidden.value, function (sec, sub) {
                if (sec === 'materials') { state.pendingSubject = sub; location.hash = '#/add'; return; }
                hidden.value = sub;
                if (val) val.textContent = sub;
            });
        });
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
            var fb = document.getElementById('a-file-btn');
            if (fb) fb.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg> بدّل الملف';
            hint.textContent = f.name + ' · ' + fmtSize(f.size);
            var kind = guessKind(f);
            if (kindEl) kindEl.value = kind;
            if (window.MDAI && !MDAI.supported(f) && (kind === 'audio' || kind === 'video' || kind === 'slides')) {
                hint.textContent += ' — دا تسجيل، بيتحفظ عشان تسمعه جوّا التطبيق.';
            } else {
                hint.textContent += ' — بنقرا النص على جهازك.';
            var wrap = document.getElementById('a-pdf-wrap');
            var isPptx = /\.pptx$/i.test(f.name);
            if (wrap) wrap.hidden = !isPptx;
            if (isPptx) hint.textContent = f.name + ' · ' + fmtSize(f.size) + ' — دا بوربوينت. لو معاك نسخة PDF من نفس السلايدات حطها تحت، عشان الجداول والرسومات تنزل زي ما هي.';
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
        // المستندات بتتقرا على الجهاز وما بتترفعش؛ الصوت والفيديو بس بيتحفظوا عشان يشتغلوا جوّا التطبيق.
        var keep = false;

        function fail(msg) {
            err.hidden = false;
            err.textContent = msg;
            if (btn) btn.disabled = false;
            if (progress) progress.textContent = '';
        }

        err.hidden = true;
        if (!file) return fail('اختار الملف الأول.');
        if (!title) return fail('اكتب عنوان المحاضرة.');

        var ext = (file.name.match(/\.([a-z0-9]+)$/i) || [null, 'pdf'])[1].toLowerCase();
        var kind = guessKind(file);
        var storeMedia = (kind === 'audio' || kind === 'video');
        var readable = !!(window.MDAI && MDAI.supported(file));
        var limit = (CFG.MAX_UPLOAD_MB || 50) * 1024 * 1024;

        if (!readable && !storeMedia) {
            return fail('الملف دا (' + ext + ') ما نقدر نطلع منه نص. حوّله PDF أو صورة وارفع تاني.');
        }
        if (storeMedia && file.size > limit) {
            return fail('الملف أكبر من ' + (CFG.MAX_UPLOAD_MB || 50) + ' م.ب. اضغط التسجيل أو قصّه وارفع تاني.');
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
                            String(pairErr.message || '') + ' نكمل بالسلايدات لوحدها؟ النص والبحث بيشتغلوا، بس الجداول والرسومات ما بتظهر.',
                            'كمّل بالسلايدات', false);
                        if (!goOn) { btn.disabled = false; progress.textContent = ''; return; }
                        res = await MDAI.run(file, { keepOriginal: keep, onProgress: onProg });
                    }
                } else {
                    res = await MDAI.run(file, { keepOriginal: keep, onProgress: onProg });
                }
                var anyVisual = res.pages.some(function (p) { return !!p.visual; });
                if (!res.textChars && !anyVisual) {
                    return fail('ما قدرنا نطلع أي نص من الملف دا. جرّب نسخة أوضح أو PDF.');
                }

                progress.textContent = 'بنحفظ الطلب…';
            }

            progress.textContent = 'بنحفظ الطلب…';
            var path = storeMedia ? api.user.id + '/' + uid() + '.' + ext : '';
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
                original_bytes: storeMedia ? file.size : 0,
                keep_original: storeMedia,
                status: 'pending',
                text_status: res ? res.status : 'none',
                text_pages: textPageCount,
                text_chars: res ? res.textChars : 0,
                text_bytes: res ? res.textBytes : 0,
                visual_pages: 0,
                visual_bytes: 0
            });

            if (res) {
                /* النص بس: مفيش صور صفحات خلاص */
                progress.textContent = 'بنحفظ النص…';
                await api.savePages(lecture.id, res.pages.map(function (p) {
                    return {
                        page_no: p.no,
                        text: p.text || '',
                        text_norm: window.MDCore ? MDCore.normSearch(p.text || '') : '',
                        source: p.source,
                        ocr_conf: p.conf,
                        visual_path: null
                    };
                }));
            }

            if (storeMedia) {
                progress.textContent = 'بنرفع التسجيل…';
                await api.upload(path, file, function (p) {
                    progress.textContent = 'بنرفع التسجيل… ' + Math.round(p * 100) + '%';
                });
            }

            progress.textContent = '';
            var summary = res
                ? (arNum(res.pages.length) + ' صفحة · نص ' + fmtSize(res.textBytes) + (res.visualBytes ? ' · صور ' + fmtSize(res.visualBytes) : ''))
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
        var isMedia = lecture.kind === 'audio' || lecture.kind === 'video';
        var pageCount = Number(lecture.text_pages) || 0;
        var visualCount = Number(lecture.visual_pages) || 0;
        // محاضرة صفحاتها صور بس (بدون نص مستخرج) لازم تفتح برضه
        var hasT = pageCount > 0 || visualCount > 0;
        var hasOriginal = !!lecture.storage_path;
        var html = '<h3 id="sheet-title">' + esc(lecture.title) + '</h3>' +
            '<p class="meta">' + esc(subjectFull(lecture.subject)) + '</p>' +
            '<dl class="kv">' +
            (doctorName(lecture) ? '<dt>الدكتور</dt><dd>' + esc(doctorName(lecture)) + '</dd>' : '') +
            '<dt>التاريخ</dt><dd>' + esc(fmtDate(lecture.lecture_date)) + '</dd>' +
            '<dt>النوع</dt><dd>' + t.label + '</dd>' +
            (hasT ? '<dt>النص</dt><dd>' +
                (pageCount ? arNum(pageCount) + ' صفحة · ' + esc(fmtSize(Number(lecture.text_bytes) || 0)) : '') +
                (visualCount ? (pageCount ? ' · ' : '') + arNum(visualCount) + ' صورة' : '') + '</dd>' : '') +
            '<dt>مرات الفتح</dt><dd>' + viewsBadge(lecture) + '</dd>' +
            (lecture.duration_seconds ? '<dt>المدة</dt><dd>' + esc(fmtDur(lecture.duration_seconds)) + '</dd>' : '') +
            (uploaderHidden(lecture) ? '' : '<dt>أضافها</dt><dd>' + esc(state.profiles[lecture.submitted_by] || 'عضو') + '</dd>') +
            '</dl>' +
            '<div id="sheet-media"></div>' +
            '<div class="btn-row">' +
            (hasT ? '<button class="btn primary" data-read="' + esc(lecture.id) + '">اقرأ المحاضرة</button>' : '') +
            (isMedia && hasOriginal ? '<button class="btn' + (hasT ? '' : ' primary') + '" data-preview="' + esc(lecture.id) + '">شغّل</button>' : '') +
            '</div>' +
            '<p class="hint">' + (mode === 'review'
                ? 'دا المحتوى زي ما بيظهر للناس بعد الموافقة. اقراه قبل ما تعتمد.'
                : 'أول ما تفتحها بتتحفظ على جهازك، وتفتح بعدها بدون إنترنت.') + '</p>';

        if (mode === 'review') {
            var subOpts = subjectsOf().map(function (s) {
                return '<option value="' + esc(s.name) + '"' + (s.name === lecture.subject ? ' selected' : '') + '>' + esc(s.name) + '</option>';
            }).join('');
            html += '<hr class="rule">' +
                '<div class="field"><label for="ed-title">العنوان</label><input id="ed-title" value="' + esc(lecture.title) + '"></div>' +
                '<div class="field"><label for="ed-doctor">الدكتور (اختياري)</label><input id="ed-doctor" value="' + esc(lecture.doctor) + '"></div>' +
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

    /* ---------- لوحة المشرف: ضغطة طويلة على المحاضرة ---------- */

    var suppressRowClick = 0;

    function showSheetHtml(html) {
        sheetBody.innerHTML = html;
        sheet.hidden = false;
        sheet.classList.remove('open');
        requestAnimationFrame(function () { sheet.classList.add('open'); });
        document.body.style.overflow = 'hidden';
    }

    function openAdminSheet(lecture) {
        var hidden = !!lecture.hidden;
        showSheetHtml('<h3 id="sheet-title">' + esc(lecture.title) + '</h3>' +
            '<p class="meta">' + esc(subjectFull(lecture.subject)) + ' · ' +
            (hidden ? 'مخفية عن الأعضاء' : 'ظاهرة للأعضاء') + '</p>' +
            '<div class="btn-row">' +
            '<button class="btn" data-hide="' + esc(lecture.id) + '">' + (hidden ? 'إظهار' : 'إخفاء') + '</button>' +
            '<button class="btn danger" data-del="' + esc(lecture.id) + '">حذف</button>' +
            '</div>' +
            '<p class="hint">الإخفاء بيشيلها من قوايم الأعضاء وكل حاجة فيها بتفضل محفوظة. الحذف بيشيلها خلاص من عند الكل.</p>');
    }

    function confirmDelete(lecture) {
        showSheetHtml('<h3 id="sheet-title">حذف محاضرة ' + esc(lecture.title) + '؟</h3>' +
            '<p class="meta">بتتشال خلاص لكل الأعضاء، وما في رجعة.</p>' +
            '<div class="btn-row">' +
            '<button class="btn" data-del-no="1">لا</button>' +
            '<button class="btn danger" data-del-yes="' + esc(lecture.id) + '">نعم احذف</button>' +
            '</div>');
    }

    async function toggleHidden(lecture) {
        var want = !lecture.hidden;
        try {
            await api.setHidden(lecture.id, want);
            lecture.hidden = want;
            closeSheet();
            render();
            toast(want ? 'اتخفت. الأعضاء ما بيشوفوها.' : 'رجعت تظهر للأعضاء.');
        } catch (e) {
            toast(e.message || 'ما قدرنا نغيّرها');
        }
    }

    async function deleteLectureNow(lecture) {
        var btn = document.querySelector('[data-del-yes]');
        if (btn) { btn.disabled = true; btn.textContent = 'بنحذف…'; }
        try {
            await api.deleteLecture(lecture.id);
            state.lectures = state.lectures.filter(function (l) { return l.id !== lecture.id; });
            state.mine = (state.mine || []).filter(function (l) { return l.id !== lecture.id; });
            try { cacheList(state.lectures); } catch (e) { }
            closeSheet();
            render();
            toast('اتحذفت خلاص.');
        } catch (e) {
            if (btn) { btn.disabled = false; btn.textContent = 'نعم احذف'; }
            toast(e.message || 'ما قدرنا نحذفها');
        }
    }

    // الضغطة الطويلة: للمشرف بس، وما بتفتحش المحاضرة
    (function adminLongPress() {
        var timer = null, sx = 0, sy = 0, el = null;
        function stop() { if (timer) { clearTimeout(timer); timer = null; } el = null; }
        document.addEventListener('pointerdown', function (ev) {
            if (!api.isAdmin) return;
            var row = ev.target && ev.target.closest ? ev.target.closest('[data-lecture]') : null;
            if (!row) return;
            el = row; sx = ev.clientX; sy = ev.clientY;
            if (timer) clearTimeout(timer);
            timer = setTimeout(function () {
                timer = null;
                suppressRowClick = Date.now() + 1000;
                var l = findLecture(el ? el.getAttribute('data-lecture') : '');
                if (l) {
                    try { if (navigator.vibrate) navigator.vibrate(14); } catch (e) { }
                    openAdminSheet(l);
                }
            }, 520);
        }, { passive: true });
        document.addEventListener('pointermove', function (ev) {
            if (!timer) return;
            if (Math.abs(ev.clientX - sx) > 12 || Math.abs(ev.clientY - sy) > 12) stop();
        }, { passive: true });
        document.addEventListener('pointerup', stop, { passive: true });
        document.addEventListener('pointercancel', stop, { passive: true });
        document.addEventListener('scroll', stop, true);
        document.addEventListener('contextmenu', function (ev) {
            if (api.isAdmin && ev.target && ev.target.closest && ev.target.closest('[data-lecture]')) ev.preventDefault();
        });
    })();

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

    /* النص كله من الملف نفسه — مفيش OCR ومفيش تنبيهات قراءة آلية */
    function textStatusNote() { return ''; }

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

    function textBody(p) {
        var lines = String(p.text || '').split('\n').filter(function (l) {
            return l.trim() && !PAGE_NO_RE.test(l);   // «Page 1 of 5» مش نص المحاضرة
        });
        if (!lines.length) return '<p class="muted small">ما في نص في الصفحة دي.</p>';
        return lines.map(function (line, i) {
            var rtl = /[\u0600-\u06FF]/.test(line);
            var isH = looksHeading(line, lines[i + 1], lines[i - 1]);
            return '<p dir="' + (rtl ? 'rtl' : 'ltr') + '"' + (isH ? ' class="h"' : '') + '>' + esc(line) + '</p>';
        }).join('');
    }

    // إعادة ترقيم الكروت بعد ما يتشال كارت، عشان الإجمالي يفضل صح
    function retotal(root) {
        var cards = root.querySelectorAll('.pg[data-page]');
        for (var i = 0; i < cards.length; i++) {
            var sp = cards[i].querySelector('.pg-head span');
            if (sp) sp.innerHTML = 'صفحة <b class="pgn">' + cards[i].getAttribute('data-page') + '</b> من ' + cards.length;
        }
    }

    function pageBlock(p, total) {
        var head = '<div class="pg-head"><span>صفحة <b class="pgn">' + p.no + '</b>' + (total ? ' من ' + total : '') + '</span></div>';
        // السلايد نفسه هو الصفحة: بنعرض صورتها، والنص المستخرج بيبقى تحتها للبحث والأسئلة
        if (p.visual) {
            var under = String(p.text || '').trim()
                ? '<details class="pg-txt"><summary>نص الصفحة</summary><div class="pg-text" dir="ltr">' + textBody(p) + '</div></details>'
                : '';
            return '<section class="pg pg-media" data-page="' + p.no + '">' + head +
                '<div class="pg-visual" data-visual="' + p.no + '"><div class="ph">بتتحمّل…</div></div>' + under + '</section>';
        }
        return '<section class="pg" data-page="' + p.no + '">' + head + '<div class="pg-text">' + textBody(p) + '</div></section>';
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

    // أسئلة المحاضرة: مكتوبة ومراجعة، إنجليزي بالكامل، وكل واحدة مربوطة بصفحتها
    function questionsBlock(qs) {
        if (!qs || !qs.length) return '';
        return '<section class="pg qs"><div class="pg-head"><span>Exam questions</span><span class="chip">' +
            arNum(qs.length) + ' سؤال</span></div>' +
            qs.map(function (x, i) {
                var opts = '';
                var list = x.options && x.options.list;
                if (list && list.length) {
                    opts = '<ol class="q-opts" type="A" dir="ltr">' + list.map(function (o, j) {
                        var ok = x.options.correct === j ? ' class="ok"' : '';
                        return '<li' + ok + '>' + esc(o) + '</li>';
                    }).join('') + '</ol>';
                }
                return '<details class="q" data-q="' + i + '"><summary><span class="qn">' + arNum(i + 1) + '</span>' +
                    '<span class="qtext" dir="ltr">' + esc(x.question) + '</span></summary>' +
                    '<div class="qa">' + opts + '<p class="qans" dir="ltr">' + esc(x.answer) + '</p>' +
                    '<button type="button" class="q-page" data-goto="' + x.page_no + '">صفحة ' + x.page_no + '</button>' +
                    '</div></details>';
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

    var readerLecture = null, readerTimer = null, readerHistory = false;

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
        // بنحطّ علامة في الهيستوري عشان زر الرجوع في التلفون يقفل القارئ بدل ما يطلع من التطبيق
        if (!readerHistory) {
            try { history.pushState({ mdReader: lecture.id }, '', location.href); readerHistory = true; } catch (e) { }
        }
        readerLecture = lecture;
        var resume = (pageNo || offset) ? null : recentFor(lecture.id);
        if (resume && !pageNo) { pageNo = resume.page; offset = resume.offset; }
        document.getElementById('reader-title').textContent = lecture.title;
        document.getElementById('reader-sub').textContent = [subjectFull(lecture.subject), doctorName(lecture)].filter(Boolean).join(' · ');
        var body = document.getElementById('reader-body');
        body.innerHTML = '<p class="hint">بنحمّل النص…</p>';
        var pages;
        try {
            pages = await getPages(lecture);
        } catch (e) {
            var off = (typeof navigator !== 'undefined' && navigator.onLine === false);
            body.innerHTML = off
                ? '<div class="empty"><b>المحاضرة دي ما محفوظة على جهازك</b>وصّل النت مرة واحدة وافتحها، وبعدها بتفتح بدون إنترنت. المحاضرات اللي عليها علامة ✓ محفوظة وجاهزة.</div>'
                : '<div class="empty"><b>ما قدرنا نجيب النص</b>' + esc(e.message || 'الشبكة قطعت') + '</div>';
            return;
        }
        if (!pages.length) {
            body.innerHTML = '<div class="empty"><b>المحاضرة دي ما فيها صفحات</b>' +
                'الملف الأصلي ما فيه نص ولا صور. كلّم المشرف يرفع الملف تاني.</div>';
            return;
        }
        var shown = pages.filter(function (pg) { return pg.visual || String(pg.text || '').trim().length > 0; });
        var qs = [];
        try { qs = await api.getQuestions(lecture.id) || []; } catch (e) { qs = []; }
        body.innerHTML = shown.map(function (pg) { return pageBlock(pg, shown.length); }).join('') + questionsBlock(qs);
        lazyVisuals(lecture, body, pages, shown.length);
        prefetchVisuals(lecture, pages);
        body.scrollTop = 0;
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

    function lazyVisuals(lecture, root, pages, total) {
        var figs = root.querySelectorAll('[data-visual]');
        if (!figs.length) return;
        var byNo = {};
        pages.forEach(function (p) { byNo[p.no] = p; });
        function fill(fig) {
            if (fig.getAttribute('data-done')) return;
            fig.setAttribute('data-done', '1');
            var no = Number(fig.getAttribute('data-visual'));
            getVisual(lecture, byNo[no]).then(function (blob) {
                if (!blob) {
                    // الصورة ما جات: بنعرض نص الصفحة لو موجود، وإلا بنشيل الكارت خالص
                    var pg = byNo[no] || {};
                    var card = fig.closest ? fig.closest('.pg') : null;
                    var txt = String(pg.text || '').trim();
                    if (txt) {
                        fig.innerHTML = '<div class="pg-text">' + textBody(pg) + '</div>';
                        fig.removeAttribute('data-visual');
                    } else if (card && card.parentNode) {
                        card.parentNode.removeChild(card);
                        retotal(root);
                    } else {
                        fig.innerHTML = '';
                    }
                    return;
                }
                var url = URL.createObjectURL(blob);
                readerUrls.push(url);
                fig.innerHTML = '<img alt="صفحة ' + no + '" src="' + url + '">';
                var im = fig.querySelector('img');
                if (im) im.addEventListener('click', function () { openLightbox(url, no, total); });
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

    // عرض الصفحة بحجم أكبر: تدفّ عليها بره تختفي
    function openLightbox(url, no, total) {
        var ov = document.getElementById('md-lightbox');
        if (!ov) {
            ov = document.createElement('div');
            ov.id = 'md-lightbox';
            ov.className = 'lightbox';
            ov.innerHTML = '<img alt=""><div class="lb-cap"><span>صفحة <b class="pgn"></b></span></div>' +
                '<span class="lb-hint">دوس في أي مكان ترجع</span>';
            ov.addEventListener('click', function () { ov.classList.remove('on'); });
            document.body.appendChild(ov);
        }
        var im = ov.querySelector('img');
        im.src = url;
        im.alt = 'صفحة ' + no;
        var cap = ov.querySelector('.lb-cap span');
        cap.innerHTML = 'صفحة <b class="pgn">' + no + '</b>' + (total ? ' من ' + total : '');
        ov.classList.add('on');
    }

    function closeReader(fromHistory) {
        var el = document.getElementById('reader');
        if (!el) return;
        rememberHere();
        readerLecture = null;
        if (readerHistory) {
            readerHistory = false;
            if (!fromHistory) { try { history.back(); } catch (e) { } }
        }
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
            if (!hasText(l)) continue;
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
            toast('اتنشرت ✓ بقيت ظاهرة للكل');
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
            err.textContent = 'اكتب سبب الرفض، عشان اللي رفعها يعرف يعمل شنو.';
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

        if (target.closest('[data-forgot]')) {
            state.authMode = 'forgot';
            state.authError = '';
            state.authNotice = '';
            render();
            var fe = document.getElementById('f-reset-email');
            if (fe) fe.focus();
            return;
        }

        if (target.closest('[data-back-login]')) {
            state.authMode = 'login';
            state.authError = '';
            state.authNotice = '';
            render();
            return;
        }

        if (target.closest('[data-send-reset]')) { sendResetLink(target.closest('[data-send-reset]')); return; }
        if (target.closest('[data-save-newpass]')) { saveNewPassword(); return; }

        if (target.closest('[data-pw-eye]')) {
            var eye = target.closest('[data-pw-eye]');
            var passEl = document.getElementById('f-pass');
            if (passEl) {
                var show = passEl.type === 'password';
                passEl.type = show ? 'text' : 'password';
                eye.setAttribute('aria-pressed', show ? 'true' : 'false');
                eye.setAttribute('aria-label', show ? 'إخفاء كلمة السر' : 'إظهار كلمة السر');
                eye.classList.toggle('on', show);
                eye.innerHTML = show ? EYE_OFF : EYE_ON;
            }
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
                if (api.isSignedIn && !displayNameOk(myDisplayName())) {
                    location.hash = '#/name';
                    render();
                    return;
                }
                if (state.authMode === 'signup' && api.isSignedIn) {
                    // شاشة الإشعارات مرة واحدة بس، بعد التسجيل مباشرة
                    if (!pushPromptDone()) {
                        markPushPromptDone();
                        state.justSignedUp = true;
                        location.hash = '#/notify';
                        render();
                        return;
                    }
                    if (!(api.user.profile && api.user.profile.username)) {
                        location.hash = '#/account';
                        toast('حسابك جاهز. اختار اسم مستخدم تقدر تدخل بيه بعدين.');
                    }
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

        var favEl = target.closest('[data-fav]');
        if (favEl) {
            ev.stopPropagation();
            toggleFav(favEl.getAttribute('data-fav'));
            return;
        }

        if (target.closest('[data-about]')) { openAbout(); return; }

        var goBtn = target.closest('[data-goto]');
        if (goBtn) {
            var rb = document.getElementById('reader-body');
            var tgt = rb && rb.querySelector('.pg[data-page="' + goBtn.getAttribute('data-goto') + '"]');
            if (tgt) {
                var bt = rb.getBoundingClientRect().top;
                rb.scrollTop = Math.max(0, tgt.getBoundingClientRect().top - bt + rb.scrollTop - 8);
                tgt.classList.add('flash');
                setTimeout(function () { tgt.classList.remove('flash'); }, 1400);
            }
            return;
        }

        var hideBtn = target.closest('[data-hide]');
        if (hideBtn) {
            var lecH = findLecture(hideBtn.getAttribute('data-hide'));
            if (lecH) toggleHidden(lecH);
            return;
        }

        var delBtn = target.closest('[data-del]');
        if (delBtn) {
            var lecD = findLecture(delBtn.getAttribute('data-del'));
            if (lecD) confirmDelete(lecD);
            return;
        }

        if (target.closest('[data-del-no]')) { closeSheet(); return; }

        var delYes = target.closest('[data-del-yes]');
        if (delYes) {
            var lecY = findLecture(delYes.getAttribute('data-del-yes'));
            if (lecY) deleteLectureNow(lecY);
            return;
        }

        var rowEl = target.closest('[data-lecture]');
        if (rowEl) {
            // الضغطة الطويلة فتحت لوحة المشرف: ما نفتحش المحاضرة بعدها
            if (Date.now() < suppressRowClick) { suppressRowClick = 0; return; }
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

        if (target.closest('[data-save-case]')) { saveCase(); return; }
        if (target.closest('[data-save-username]')) { saveUsername(); return; }
        if (target.closest('[data-save-password]')) { savePassword(); return; }
        if (target.closest('[data-push-steps]')) { showPushSteps(); return; }
        if (target.closest('[data-push-toggle]')) {
            if (target.closest('[data-push-toggle]').getAttribute('data-push-toggle') === 'off') disablePush();
            else enablePush();
            return;
        }
        if (target.closest('[data-send-broadcast]')) { sendBroadcast(); return; }
        var dismiss = target.closest('[data-bcast-dismiss]');
        if (dismiss) {
            try { localStorage.setItem('mt.bcast.' + dismiss.getAttribute('data-bcast-dismiss'), '1'); } catch (e) { /* بنكمل */ }
            render();
            return;
        }
        if (target.closest('[data-save-display-name]')) { saveDisplayName(); return; }

        if (target.closest('[data-install]')) { promptInstall(); return; }

        if (target.closest('[data-fab-add]')) {
            /* v72 — جوّه قسم Cases & Problems الزر بيفتح «أضف حالة» بالمادة محدّدة */
            var fp = parseRoute();
            if (fp[0] === 'cases') {
                var cs = fp[1] || encodeURIComponent((CFG.SUBJECTS && CFG.SUBJECTS[0] ? CFG.SUBJECTS[0].name : ''));
                location.hash = '#/case-new/' + cs;
            } else {
                location.hash = '#/add';
            }
            return;
        }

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
                toast('المحاضرة دي ما متاحة هسع.');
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

    window.addEventListener('popstate', function () {
        if (!readerHistory) return;
        readerHistory = false;
        closeReader(true);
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

    async function sendResetLink(btn) {
        var el = document.getElementById('f-reset-email');
        var email = el ? String(el.value || '').trim() : '';
        state.authError = '';
        if (!email || email.indexOf('@') === -1) {
            state.resetEmail = email;
            state.authError = 'اكتب البريد كامل، مثلاً name@example.com.';
            render();
            return;
        }
        state.resetEmail = email;
        if (btn) { btn.disabled = true; btn.textContent = 'بنبعت…'; }
        try {
            await api.requestReset(email);
            state.authMode = 'forgot-sent';
            render();
        } catch (e) {
            var msg = String((e && e.message) || '');
            if ((e && e.status === 429) || /rate|too many/i.test(msg)) {
                msg = 'الخادم ما بيقدر يبعت رسائل كتير في الساعة. جرّب بعد شوية أو كلّم مشرف المكتبة.';
            } else if (/authorized/i.test(msg)) {
                msg = 'الخادم لسع ما مرخّص يبعت لدا البريد. كلّم مشرف المكتبة.';
            }
            state.authError = msg || 'ما قدرنا نبعت الرابط. جرّب تاني.';
            render();
        }
    }

    /* رابط الاستعادة بيرجّع بتوكنات في آخر العنوان. بنفتح بيها جلسة
       وبعدين نوديهو على شاشة كلمة السر الجديدة. */
    async function handleRecoveryLink() {
        var got = api.readAuthFragment();
        if (!got) return;
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ما مشكلة */ }
        if (got.error) {
            state.authMode = 'forgot';
            state.authError = 'الرابط دا انتهى أو اتستخدم قبل دا. اطلب رابط جديد.';
            return;
        }
        try {
            await api.adoptSession(got);
            state.recoveryActive = true;
            state.authMode = 'login';
            state.authError = '';
            location.hash = '#/reset';
        } catch (e) {
            state.authMode = 'forgot';
            state.authError = 'الرابط دا ما نفع. اطلب رابط جديد.';
        }
    }

    /* ------------------------- السحب للتحديث (v88) ------------------------- */
    function ptrEl() { return document.getElementById('ptr'); }
    /* المؤشر بيتحط تحت الهيدر عشان ما يغطّي شريط البحث */
    function ptrBase() {
        var hdr = document.getElementById('top');
        if (!hdr || hdr.hidden) return 8;
        var r = hdr.getBoundingClientRect();
        return Math.max(8, Math.round(r.bottom) + 6);
    }
    function ptrPlace(extra) {
        var el = ptrEl();
        if (el) el.style.transform = 'translate(-50%,' + (ptrBase() + (extra || 0)) + 'px)';
    }
    function ptrLabel(t) { var l = document.getElementById('ptr-label'); if (l) l.textContent = t; }

    /* الصفحات اللي فيها قوائم: الرئيسية، المواد، مادة، المفضلة، طلباتي */
    function ptrAllowed() {
        var parts = parseRoute();
        if (!parts.length) return true;
        return ['browse', 's', 'favorites', 'mine'].indexOf(parts[0]) !== -1;
    }

    var ptrBusy = false;

    async function pullRefresh() {
        if (ptrBusy) return;
        ptrBusy = true;
        var el = ptrEl();
        if (el) { el.classList.add('on', 'busy'); ptrPlace(0); }
        ptrLabel('بنحدّث…');
        var started = Date.now();
        try {
            var list = (await api.listApproved()) || [];   /* طلب واحد: قائمة المحاضرات */
            state.lectures = list;
            cacheList(list);
            if (!parseRoute().length) {                    /* الرئيسية: عدّاد الحالات كمان */
                try { state.cases = (await api.listCases()) || []; } catch (e) { }
            }
            render();
            ptrLabel('اتحدّث');
        } catch (e) {
            ptrLabel('ما قدرنا نحدّث');
            toast('ما قدرنا نحدّث. جرّب تاني.');
        }
        var left = Math.max(0, 650 - (Date.now() - started));
        setTimeout(function () {
            if (el) { el.classList.remove('on', 'busy'); el.style.transform = ''; }
            ptrLabel('اسحب للتحديث');
            ptrBusy = false;
        }, left);
    }

    function setupPullRefresh() {
        var startY = 0, pulling = false, armed = false;
        function atTop() {
            return (window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0) <= 0;
        }
        function hide() {
            var el = ptrEl();
            if (el && !ptrBusy) { el.classList.remove('on'); el.style.transform = ''; }
        }
        document.addEventListener('touchstart', function (e) {
            if (ptrBusy || e.touches.length !== 1) return;
            if (!api.isSignedIn || !ptrAllowed() || !atTop()) return;
            var readerEl = document.getElementById('reader');
            if (readerEl && !readerEl.hidden) return;
            if (sheet && !sheet.hidden) return;
            startY = e.touches[0].clientY;
            pulling = true; armed = false;
        }, { passive: true });

        document.addEventListener('touchmove', function (e) {
            if (!pulling) return;
            var dy = e.touches[0].clientY - startY;
            if (dy <= 0 || !atTop()) { pulling = false; hide(); return; }
            e.preventDefault();                    /* بنمسك السحب بس وقت السحب من فوق، التمرير العادي ما بيتأثرش */
            var el = ptrEl();
            var h = Math.min(dy * 0.55, 74);
            if (el) {
                el.classList.add('on');
                ptrPlace(h);
            }
            armed = dy > 72;
(function () {
    'use strict';

    window.__MEDORIA_BUILD = 'v81';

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
        image: { label: 'صورة', cls: 'pdf' },
        sheet: { label: 'شيت', cls: 'slides' }
    };

    /* الشيت مش محاضرة: ما بيتحسبش في عدّاد المحاضرات ولا في قوائم الدكاترة */
    function isSheet(l) { return String((l && l.kind) || '').toLowerCase() === 'sheet'; }
    /* ملفات أقسام الحالات (زي Obse and Gyne) مش محاضرات: ما بتتحسبش في العدد ولا في «ملفات أخرى» */
    function isCaseDoc(l) { return !!(l && String(l.section || '').trim()); }
    var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    var FILES_CACHE = 'lecture-files-v2';
    var LIST_PREFIX = 'mt.list.';

    /* لو الجلسة انتهت في نص الشغل (توكن قديم وتجديده فشل): بنرجّع شاشة الدخول
       على طول، وما بنسيبش المكتبة تعرض قائمة قديمة كأنها الحقيقية. */
    if (window.api) {
        window.api.onExpired = function () {
            state.authMode = 'login';
            state.authNotice = 'انتهت جلستك. سجّل الدخول تاني عشان المكتبة ترجع.';
            state.lectures = [];
            state.cachedList = false;
            state.queue = [];
            state.mine = [];
            try { render(); } catch (e) { /* بنكمل */ }
        };
    }

    /* أسماء الأقسام بالإنجليزي — مكان واحد، أي تغيير هنا بيمشي على كل الشاشات */
    var CASE_LABEL = 'Cases & Problems';
    var SEC_EN = { materials: 'Medical Materials', cases: CASE_LABEL };
    var SEC_LABEL = { materials: 'المواد الطبية', cases: CASE_LABEL };
    /* وصف قسم Cases & Problems — مكان واحد */
    var CASE_DESC = 'حالات سريرية ومشكلات طبية يدرسها الطلاب والأطباء ويناقشونها للوصول إلى التشخيص ووضع الخطة العلاجية.';
    /* نصوص مكان الكتابة في فورم الحالة — مكان واحد */
    var CASE_PH = {
        title: 'مثال: ألم أسفل البطن الحاد',
        body: 'وصف الحالة السريرية'
    };

    var state = {
        lectures: [],
        mine: [],
        queue: [],
        profiles: {},
        broadcast: null,
        downloaded: new Set(),
        q: '',
        authMode: 'login',
        authError: '',
        authNotice: '',
        resetEmail: '',
        recoveryActive: false,
        favs: new Set(),
        trending: [],
        cases: [],
        cachedList: false,
        textHits: [],
        byYear: {},
        bySubject: {},
        saved: new Set(),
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
    var updEl = document.getElementById('updbar');
    var updBtn = document.getElementById('upd-btn');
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
        /* أرقام لاتينية في كل العدادات: ٣٨ كانت بتتقري غلط، فبقينا نكتب 38 */
        return String(n);
    }

    /* كلمة المعدود بالعربي: مفرد / مثنى / جمع — عشان «٢ مواد» ما تطلع */
    function arWord(n, one, two, few) {
        if (n === 1) return one;
        if (n === 2) return two;
        return few;
    }
    function subjWord(n) { return arWord(n, 'مادة', 'مادتين', 'مواد'); }
    /* عدد المحاضرات المنشورة (بدون المخفية) — نفس الرقم اللي بيشوفه الطالب */
    function visibleCount() {
        var n = 0;
        for (var i = 0; i < state.lectures.length; i++) {
            var l = state.lectures[i];
            if (!l.hidden && !isSheet(l) && !isCaseDoc(l)) n++;
        }
        return n;
    }
    function visibleOf(list) {
        return (list || []).filter(function (l) { return !l.hidden; });
    }
    /* عدد المواد اللي فيها محاضرات منشورة فعلاً */
    function subjectsWithContent() {
        return (CFG.SUBJECTS || []).filter(function (s) { return (state.bySubject[s.name] || 0) > 0; }).length;
    }
    function subjPhrase(n) {
        if (n === 1) return 'في مادة واحدة';
        if (n === 2) return 'في مادتين';
        return 'في ' + arNum(n) + ' مواد';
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

    // رقم إصدار كاش المحتوى: أي تغيير في شكل أو معنى المخزّن لازم يزيد الرقم ده،
    // عشان أي محاضرة محفوظة بنسخة قديمة تتجاهل وتتجاب من جديد.
    var TEXT_VER = 3;

    function textKeyFor(lecture) {
        return location.origin + '/__text' + TEXT_VER + '/' + lecture.id;
    }

    function visualKeyFor(lecture, no) {
        return location.origin + '/__visual' + TEXT_VER + '/' + lecture.id + '/' + no;
    }

    // بصمة محتوى المحاضرة: بتتغيّر في الداتابيز كل مرة صفحات المحاضرة تتغيّر
    function stampOf(lecture) {
        if (!lecture) return '';
        if (lecture.pages_version) return String(lecture.pages_version);
        return [lecture.text_pages || 0, lecture.visual_pages || 0, lecture.text_chars || 0].join('/');
    }

    // صف من الداتابيز -> صفحة في القارئ. النوع الافتراضي نص، والصورة بس لما النوع image.
    function pageFromRow(r) {
        if (!r) return null;
        var no = Number(r.page_no != null ? r.page_no : r.no);
        if (!no) return null;
        var src = String(r.source || 'text').toLowerCase();
        var text = String(r.text || '');
        // أي صفحة عندها صورة (سلايد) بنعرضها كالصفحة الأساسية، والنص بيفضل تحتها
        var visual = r.visual_path || r.visual || null;
        if (!visual && !text.trim()) return null;
        return { no: no, text: text, source: src, visual: visual };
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

    /* علامة «محفوظة» في القائمة من غير ما نعيد رسم الشاشة */
    function markRowSaved(id) {
        try {
            var row = document.querySelector('[data-lecture="' + id + '"]');
            if (!row || row.querySelector('.off-badge')) return;
            var span = document.createElement('span');
            span.className = 'off-badge';
            span.title = 'محفوظة — بتفتح بدون إنترنت';
            span.setAttribute('aria-label', 'محفوظة — بتفتح بدون إنترنت');
            span.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 20h14"/></svg>';
            var fav = row.querySelector('.fav');
            if (fav && fav.parentNode === row) row.insertBefore(span, fav); else row.appendChild(span);
        } catch (e) { /* بنكمل */ }
    }

    /* المحاضرات اللي نصها محفوظ على الجهاز — للعلامة الصغيرة في القائمة */
    async function refreshSavedText() {
        if (!('caches' in window)) return;
        try {
            var cache = await caches.open(FILES_CACHE);
            var keys = await cache.keys();
            var ids = new Set();
            var stale = [];
            keys.forEach(function (r) {
                var m = r.url.match(new RegExp('/__text' + TEXT_VER + '/([0-9a-f-]{36})', 'i'));
                if (m) { ids.add(m[1]); return; }
                // مخزّن من نسخة قديمة: بنشيله عشان ما يتقدّمش لمحاضرة بصفحات قديمة
                if (/\/__(text|visual)\//i.test(r.url)) stale.push(r);
            });
            state.saved = ids;
            for (var i = 0; i < stale.length; i++) { try { await cache.delete(stale[i]); } catch (e) { } }
        } catch (e) { /* التخزين مقفول */ }
    }

    // نص المحاضرة: من الكاش لو محفوظ، وإلا من الداتابيز وبيتحفظ على الجهاز
    async function getPages(lecture) {
        var stamp = stampOf(lecture);
        var cached = null;
        try {
            var cache = await caches.open(FILES_CACHE);
            var hit = await cache.match(textKeyFor(lecture));
            if (hit) {
                var payload = await hit.json();
                if (payload && payload.v === TEXT_VER && Array.isArray(payload.pages)) {
                    cached = payload.pages.map(pageFromRow).filter(Boolean);
                    if (payload.stamp && payload.stamp === stamp) return cached;   // نفس المحتوى
                }
            }
        } catch (e) { }
        var rows;
        try {
            rows = await api.getPages(lecture.id);
        } catch (e) {
            if (cached) return cached;      // بدون إنترنت: بنستخدم اللي على الجهاز
            throw e;
        }
        var pages = (rows || []).map(pageFromRow).filter(Boolean);
        try {
            var c2 = await caches.open(FILES_CACHE);
            await c2.put(textKeyFor(lecture), new Response(JSON.stringify({ v: TEXT_VER, stamp: stamp, pages: pages }), {
                headers: { 'Content-Type': 'application/json' }
            }));
            state.saved.add(lecture.id);
            markRowSaved(lecture.id);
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
            var url = /^https?:/i.test(page.visual) ? page.visual : new URL(page.visual, location.href).href;
            var res = await fetch(url, { credentials: 'omit' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            var blob = await res.blob();
            await cache.put(visualKeyFor(lecture, page.no), new Response(blob, {
                headers: { 'Content-Type': blob.type || 'image/jpeg' }
            }));
            return blob;
        } catch (e) { return null; }
    }

    // بنحمّل صور المحاضرة كلها في الخلفية بعد ما تفتح، عشان تشتغل كاملة بدون إنترنت
    var prefetching = {};
    function prefetchVisuals(lecture, pages) {
        var list = (pages || []).filter(function (p) { return p.visual; });
        if (!list.length || prefetching[lecture.id]) return;
        prefetching[lecture.id] = true;
        var i = 0;
        function step() {
            if (i >= list.length || !navigator.onLine) { delete prefetching[lecture.id]; return; }
            var pg = list[i++];
            getVisual(lecture, pg).then(function () { setTimeout(step, 80); }, function () { setTimeout(step, 80); });
        }
        setTimeout(step, 900);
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
            if (l.hidden || isSheet(l)) return;
            if (!isCaseDoc(l)) state.bySubject[l.subject] = (state.bySubject[l.subject] || 0) + 1;
        });
    }

    async function loadAll() {
        state.cachedList = false;
        try {
            state.lectures = (await api.listApproved()) || [];
            cacheList(state.lectures);
        } catch (e) {
            if (e && e.auth) {
                // الجلسة انتهت: ما بنعرضش قائمة قديمة كأنها المكتبة الحقيقية.
                // بنرجّع شاشة الدخول ورسالة واضحة.
                state.lectures = [];
                state.cachedList = false;
                state.authMode = 'login';
                state.authNotice = 'انتهت جلستك. سجّل الدخول تاني عشان المكتبة ترجع.';
            } else {
                var cached = readCachedList();
                state.lectures = cached || [];
                state.cachedList = !!cached;
            }
        }
        try { state.mine = (await api.listMine()) || []; } catch (e) { state.mine = []; }
        try { state.favs = new Set((await api.myFavorites()) || []); } catch (e) { state.favs = new Set(); }
        try { state.trending = (await api.trending(8)) || []; } catch (e) { state.trending = []; }
        try { state.cases = (await api.listCases()) || []; } catch (e) { state.cases = []; }
        try { state.doctors = (await api.listDoctors()) || []; } catch (e) { state.doctors = []; }
        if (api.isAdmin) {
            try { state.queue = (await api.listQueue()) || []; } catch (e) { state.queue = []; }
            try { state.users = (await api.listUsers()) || []; } catch (e) { state.users = []; }
        } else {
            state.queue = [];
        }
        // أسماء اللي أضافوا المحاضرات — بتظهر لكل الأعضاء مش للمشرف بس
        try {
            var rows = (await api.listProfiles()) || [];
            state.profiles = {};
            rows.forEach(function (p) { state.profiles[p.id] = p.full_name || 'عضو'; });
            try { localStorage.setItem('mt.profiles', JSON.stringify(state.profiles)); } catch (e2) { }
        } catch (e) {
            try { state.profiles = JSON.parse(localStorage.getItem('mt.profiles') || '{}'); } catch (e3) { state.profiles = {}; }
        }
        // آخر رسالة من المشرف (بتظهر جوّا التطبيق كمان لو الإشعارات مقفولة)
        try {
            var bcs = (await api.latestBroadcast()) || [];
            state.broadcast = bcs[0] || null;
        } catch (e) { state.broadcast = null; }
        recompute();
        await refreshDownloaded();
    }

    /* ------------------------- شاشة الدخول ------------------------- */

    /* أيقونات العين (Material Symbols/Icons الرسمية) */
    var EYE_ON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M12 6c-3.79 0-7.17 2.13-8.82 5.5 1.65 3.37 5.03 5.5 8.82 5.5s7.17-2.13 8.82-5.5C19.17 8.13 15.79 6 12 6zm0 9.5c-2.21 0-4-1.79-4-4s1.79-4 4-4 4 1.79 4 4-1.79 4-4 4zm0-6.5c-1.38 0-2.5 1.12-2.5 2.5s1.12 2.5 2.5 2.5 2.5-1.12 2.5-2.5-1.12-2.5-2.5-2.5z"/></svg>';
    var EYE_OFF = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"/></svg>';

    function viewAuth() {
        var signup = state.authMode === 'signup';
        if (state.authMode === 'forgot' || state.authMode === 'forgot-sent') return viewForgot();
        var demoHint = api.mode === 'demo'
            ? '<div class="notice small"><span>وضع العرض المحلي: حساب المشرف admin@demo.test وكلمة السر demo1234، وحساب طالب sara@demo.test بنفس الكلمة.</span></div>'
            : '';
        return '<div class="auth">' +
            '<div class="auth-head">' +
            '<div class="auth-logo"><img src="icons/mark-96.png" alt="Medoria" width="64" height="64"></div>' +
            '<h1 class="page-title">Medoria</h1>' +
            '<p class="page-sub">الحقيبة الطبية — محاضرات ' + esc(CFG.FACULTY_NAME || 'كلية الطب') + '</p>' +
            '</div>' +
            '<div class="auth-card">' +
            '<div class="seg">' +
            '<button class="seg-btn' + (signup ? '' : ' active') + '" data-auth-mode="login">دخول</button>' +
            '<button class="seg-btn' + (signup ? ' active' : '') + '" data-auth-mode="signup">حساب جديد</button>' +
            '</div>' +
            (signup ? '<div class="field"><label for="f-name">الاسم</label><input id="f-name" autocomplete="name" placeholder="اسمك الكامل"></div>' : '') +
            '<div class="field"><label for="f-email">البريد أو اسم المستخدم</label>' +
            '<input id="f-email" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" dir="ltr" placeholder="name@example.com">' +
            '<p class="hintline">بالبريد أو باسم المستخدم.</p></div>' +
            '<div class="field pw-field"><label for="f-pass">كلمة السر</label>' +
            '<input id="f-pass" type="password" autocomplete="current-password" dir="ltr" placeholder="••••••••">' +
            '<button type="button" class="pw-eye" data-pw-eye aria-label="إظهار كلمة السر" aria-pressed="false">' +
            '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M12 6c-3.79 0-7.17 2.13-8.82 5.5 1.65 3.37 5.03 5.5 8.82 5.5s7.17-2.13 8.82-5.5C19.17 8.13 15.79 6 12 6zm0 9.5c-2.21 0-4-1.79-4-4s1.79-4 4-4 4 1.79 4 4-1.79 4-4 4zm0-6.5c-1.38 0-2.5 1.12-2.5 2.5s1.12 2.5 2.5 2.5 2.5-1.12 2.5-2.5-1.12-2.5-2.5-2.5z"/></svg>' +
            '</button></div>' +
            '<div class="auth-row"><button type="button" class="auth-link" data-forgot>نسيت كلمة المرور؟</button></div>' +
            (state.authError ? '<p class="form-error">' + esc(state.authError) + '</p>' : '') +
            (state.authNotice ? '<p class="form-ok">' + esc(state.authNotice) + '</p>' : '') +
            '<button class="btn primary block" data-auth-submit>' + (signup ? 'اعمل حساب' : 'دخول') + '</button>' +
            '<p class="auth-foot">الدخول بحساب ' + esc(CFG.FACULTY_NAME || 'كلية الطب') + ' بس.</p>' +
            '</div>' +
            demoHint +
            '</div>';
    }

    /* نسيت كلمة المرور: نطلب البريد، والخادم يبعت رابط. ما بنقول لو البريد
       مسجل ولا لا — نفس الرد في الحالتين. */
    function viewForgot() {
        var sent = state.authMode === 'forgot-sent';
        return '<div class="auth">' +
            '<div class="auth-head">' +
            '<div class="auth-logo"><img src="icons/mark-96.png" alt="Medoria" width="64" height="64"></div>' +
            '<h1 class="page-title">نسيت كلمة المرور</h1>' +
            '<p class="page-sub">بنبعت ليك رابط على بريدك، تفتحه وتحط كلمة سر جديدة.</p>' +
            '</div>' +
            '<div class="auth-card">' +
            (sent
                ? '<p class="auth-lead">لو البريد دا مسجل عندنا، وصلك رابط فيه زر «استعادة كلمة السر». افتحه من نفس التلفون دا وكمّل.</p>' +
                '<div class="notice small"><span>ما لقيت الرسالة؟ شوف مجلد الـspam، أو جرّب تاني بعد شوية. لو حسابك مسجل ببريد ما بتقدر تفتحه، كلّم مشرف المكتبة.</span></div>' +
                '<button class="btn block" data-back-login>رجوع للدخول</button>'
                : '<div class="field"><label for="f-reset-email">البريد اللي سجلت بيه</label>' +
                '<input id="f-reset-email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" dir="ltr" placeholder="name@example.com" value="' + esc(state.resetEmail || '') + '">' +
                '<p class="hintline">حتى لو بتدخل باسم مستخدم، اكتب البريد اللي سجلت بيه الحساب.</p></div>' +
                (state.authError ? '<p class="form-error">' + esc(state.authError) + '</p>' : '') +
                '<button class="btn primary block" data-send-reset>ابعت لي الرابط</button>' +
                '<p class="hintline" style="margin-top:10px;text-align:center">لو الرسالة ما ظهرت، شوف الـSpam.</p>' +
                '<button class="btn block" data-back-login>رجوع للدخول</button>') +
            '</div>' +
            '</div>';
    }

    /* شاشة كلمة السر الجديدة — بتفتح بس من رابط الاستعادة. */
    function viewResetPassword() {
        return '<h1 class="page-title">كلمة سر جديدة</h1>' +
            '<p class="page-sub">اختار كلمة سر جديدة لحسابك. بعد الحفظ، القديمة ما بتشتغل.</p>' +
            '<div class="card">' +
            '<div class="field"><label for="np-1">كلمة السر الجديدة</label>' +
            '<input id="np-1" type="password" autocomplete="new-password">' +
            '<p class="hintline" id="np-hint">٨ حروف على الأقل.</p></div>' +
            '<div class="field"><label for="np-2">كرّرها</label>' +
            '<input id="np-2" type="password" autocomplete="new-password"></div>' +
            '<p class="form-error" id="np-error" hidden></p>' +
            '<button class="btn primary block" data-save-newpass>احفظ كلمة السر</button></div>' +
            '<p class="muted small">لو دا ما حسابك، <button type="button" class="auth-link inline" data-sign-out>اخرج من هنا</button>.</p>';
    }

    async function saveNewPassword() {
        var a = document.getElementById('np-1');
        var b = document.getElementById('np-2');
        var btn = document.querySelector('[data-save-newpass]');
        var hint = document.getElementById('np-hint');
        var err = document.getElementById('np-error');
        if (!a || !b) return;
        var next = a.value || '';
        if (err) err.hidden = true;
        if (hint) hint.hidden = false;
        function fail(msg) {
            if (hint) hint.hidden = true;
            if (err) { err.hidden = false; err.textContent = msg; }
        }
        if (next.length < 8) { fail('كلمة السر قصيرة: ٨ حروف على الأقل.'); return; }
        if (next !== b.value) { fail('كلمتين السر ما متطابقتين.'); return; }
        if (btn) { btn.disabled = true; btn.textContent = 'بنحفظ…'; }
        try {
            await api.setNewPassword(next);
            state.recoveryActive = false;
            toast('كلمة السر اتغيرت. استخدمها من بعد دا.');
            location.hash = '#/';
            await boot();
        } catch (e) {
            var msg = String(e && e.message || '');
            if (/expired|invalid|jwt/i.test(msg)) msg = 'الرابط دا انتهى. اطلب رابط جديد من شاشة الدخول.';
            else if (/short|at least/i.test(msg)) msg = 'كلمة السر قصيرة: ٨ حروف على الأقل.';
            fail(msg || 'ما قدرنا نحفظ كلمة السر. جرّب تاني.');
            if (btn) { btn.disabled = false; btn.textContent = 'احفظ كلمة السر'; }
        }
    }

    function viewUnconfigured() {
        return '<div class="auth">' +
            '<h1 class="page-title">التطبيق ما متظبّط</h1>' +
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
            '<span>' + arNum(Number(l.view_count) || 0) + '</span></span>';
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

    var HEART_ON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';
    var HEART_OFF = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55l-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z"/></svg>';

    function favButton(id) {
        var on = state.favs.has(id);
        return '<span class="fav' + (on ? ' on' : '') + '" role="button" tabindex="0" data-fav="' + esc(id) + '"' +
            ' aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + (on ? 'شيلها من المفضلة' : 'ضيفها للمفضلة') + '">' +
            (on ? HEART_ON : HEART_OFF) + '</span>';
    }

    /* رائج الآن: نفس المحاضرات المنشورة، مرتّبة بدرجة = مرات الفتح + ٣ × القلوب. */
    function trendingRows() {
        return (state.trending || []).map(function (t) {
            var l = findLecture(t.lecture_id);
            if (!l) return '';
            return lectureRow(l, { subject: true, hearts: Number(t.hearts) || 0 });
        }).join('');
    }

    function trendingSection() {
        var rows = trendingRows();
        if (!rows) return '';
        return '<div class="section"><div class="section-head"><h2>رائج الآن</h2><a class="more" href="#/favorites">المفضلة</a></div>' +
            '<div class="list">' + rows + '</div></div>';
    }

    function lectureRow(lecture, opts) {
        var t = TYPES[lecture.kind] || TYPES.pdf;
        var withSubject = opts && opts.subject;
        var meta = [fmtDate(lecture.lecture_date), withSubject ? lecture.subject : '', (opts && opts.noDoctor) ? '' : doctorName(lecture),
            fmtSize(lecture.size_bytes), fmtDur(lecture.duration_seconds)].filter(Boolean).join(' · ');
        if (opts && opts.hearts) meta += ' · ' + arNum(opts.hearts) + ' قلب';
        var action = (opts && opts.action === 'review')
            ? '<span class="state">' + (lecture.status === 'pending' ? 'بانتظار المراجعة' : '') + '</span>'
            : '';
        return '<button class="row' + (lecture.hidden ? ' is-hidden' : '') + '" data-lecture="' + esc(lecture.id) + '">' +
            '<span class="badge ' + t.cls + '">' + t.label + '</span>' +
            '<span class="t"><b>' + esc(lecture.title) + '</b><small>' + esc(meta) + '</small>' +
            ((opts && opts.hideUploader) || uploaderHidden(lecture) ? '' : '<small class="byline">أضافها: ' + esc(state.profiles[lecture.submitted_by] || 'عضو') + '</small>') +
            statusBadge(lecture) + (lecture.hidden ? '<span class="chip hidden-chip">مخفية</span>' : '') + '</span>' +
            (state.saved && state.saved.has(lecture.id)
                ? '<span class="off-badge" title="محفوظة — بتفتح بدون إنترنت" aria-label="محفوظة — بتفتح بدون إنترنت">' +
                  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 20h14"/></svg></span>'
                : '') +
            viewsBadge(lecture) + favButton(lecture.id) + action + '</button>';
    }

    function subjectChips(active) {
        var out = '<div class="chip-set" role="list">' +
            '<a role="listitem" href="#/browse"' + (!active ? ' aria-current="true"' : '') + '>كل المواد</a>';
        subjectsOf().forEach(function (s) {
            out += '<a role="listitem" href="#/s/' + encodeURIComponent(s.name) + '"' +
                (s.name === active ? ' aria-current="true"' : '') + '>' + esc(s.name) +
                '<span class="n">' + arNum(state.bySubject[s.name] || 0) + '</span></a>';
        });
        return out + '</div>';
    }

    /* زر قسم كبير: أيقونة + اسم عربي/إنجليزي + عدّاد */
    function secBtn(kind, href, title, sub) {
        /* أيقونات Material Symbols Rounded الرسمية: auto_stories و stethoscope */
        var icons = {
            materials: 'M480-178q-11 0-21.5-3t-19.5-8q-41-25-86-38t-93-13q-42 0-82.5 11T100-198q-21 11-40.5-1T40-234v-482q0-11 5.5-21T62-752q46-24 96-36t102-12q58 0 113.5 15T480-740v484q51-32 107-48t113-16q36 0 70.5 6t69.5 18v-480q15 5 29.5 10.5T898-752q11 5 16.5 15t5.5 21v482q0 23-19.5 35t-40.5 1q-37-20-77.5-31T700-240q-48 0-93 13t-86 38q-9 5-19.5 8t-21.5 3Zm113-212q-10 9-21.5 3.5T560-405v-327q0-4 1.5-7.5t4.5-6.5l160-160q10-10 22-5t12 19v343q0 5-2 8.5t-5 6.5L593-390Zm-193 95v-396q-33-14-68.5-21.5T260-720q-37 0-72 7t-68 21v397q35-13 69.5-19t70.5-6q36 0 70.5 6t69.5 19Zm0 0v-396 396Z',
            cases: 'M540-80q-108 0-184-76t-76-184v-23q-86-14-143-80.5T80-600v-200q0-17 11.5-28.5T120-840h80q0-17 11.5-28.5T240-880q17 0 28.5 11.5T280-840v80q0 17-11.5 28.5T240-720q-17 0-28.5-11.5T200-760h-40v160q0 66 47 113t113 47q66 0 113-47t47-113v-160h-40q0 17-11.5 28.5T400-720q-17 0-28.5-11.5T360-760v-80q0-17 11.5-28.5T400-880q17 0 28.5 11.5T440-840h80q17 0 28.5 11.5T560-800v200q0 90-57 156.5T360-363v23q0 75 52.5 127.5T540-160q75 0 127.5-52.5T720-340v-67q-35-13-57.5-43.5T640-520q0-50 35-85t85-35q50 0 85 35t35 85q0 39-22.5 69.5T800-407v67q0 108-76 184T540-80Zm220-400q17 0 28.5-11.5T800-520q0-17-11.5-28.5T760-560q-17 0-28.5 11.5T720-520q0 17 11.5 28.5T760-480Zm0-40Z'
        };
        return '<a class="sec-tile ' + kind + '" href="' + href + '">' +
            '<span class="ico" aria-hidden="true"><svg viewBox="0 -960 960 960" fill="currentColor"><path d="' + icons[kind] + '"/></svg></span>' +
            '<b>' + title + '</b>' +
            '<small>' + sub + '</small>' +
            '</a>';
    }

    function sectionButtons() {
        var nSub = subjectsWithContent();
        var nLec = visibleCount();
        var nCases = casesOf('').length;
        var matSub = arNum(nLec) + ' محاضرة' + (nSub ? ' ' + subjPhrase(nSub) : '');
        return '<div class="section sec-pair">' +
            secBtn('materials', '#/browse', esc(SEC_EN.materials),
                esc('المواد الطبية') + ' · ' + matSub) +
            secBtn('cases', '#/cases', esc(SEC_EN.cases),
                arNum(nCases) + ' حالة') +
            '</div>';
    }


    /* «عن المكتبة»: بطاقة في الرئيسية + ورقة فيها نبذة وطرق التواصل. */
    var ABOUT_BIO = 'أنا المقداد إبراهيم، طبيب سوداني وكاتب. عملت Medoria عشان طالب الطب يلقى محاضراته ومواده في مكان واحد، من غير تعقيد ومن غير ما يدفع حاجة. المحاضرة بتتحفظ على جهازك فتفتح بعدها بدون إنترنت، وفي قسم Cases & Problems حالات ومشكلات طبية تناقشها وتوصل بيها للتشخيص والخطة العلاجية. هدفي إن كل طالب طب في أي مكان يدرس بنفس الجودة اللي بيدرس بيها غيره.';
    var ABOUT_FB = 'https://www.facebook.com/share/1FHNk7dksX/';
    var ABOUT_WA = 'https://wa.me/249928822158';
    var ABOUT_ICON = '<svg viewBox="0 -960 960 960" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M480-280q17 0 28.5-11.5T520-320v-160q0-17-11.5-28.5T480-520q-17 0-28.5 11.5T440-480v160q0 17 11.5 28.5T480-280Zm0-320q17 0 28.5-11.5T520-640q0-17-11.5-28.5T480-680q-17 0-28.5 11.5T440-640q0 17 11.5 28.5T480-600Zm0 520q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Z"/></svg>';
    var ABOUT_FB_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M22 12.06C22 6.5 17.52 2 12 2S2 6.5 2 12.06c0 5 3.66 9.15 8.44 9.94v-7.03H7.9v-2.9h2.54V9.85c0-2.5 1.49-3.89 3.77-3.89 1.09 0 2.24.2 2.24.2v2.46h-1.26c-1.24 0-1.63.77-1.63 1.56v1.88h2.78l-.45 2.9h-2.33V22c4.78-.79 8.44-4.94 8.44-9.94Z"/></svg>';
    var ABOUT_WA_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38c1.45.79 3.08 1.21 4.79 1.21 5.46 0 9.91-4.45 9.91-9.91S17.5 2 12.04 2Zm0 18.15c-1.55 0-3.07-.42-4.39-1.2l-.31-.19-3.12.82.83-3.04-.2-.32a8.2 8.2 0 0 1-1.26-4.36c0-4.54 3.7-8.23 8.24-8.23 4.54 0 8.23 3.69 8.23 8.23 0 4.54-3.69 8.24-8.23 8.24Zm4.13-5.77c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.78-1.47-1.75-1.64-2.05-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.61-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.01-1.04 2.47s1.06 2.86 1.21 3.06c.15.2 2.09 3.2 5.07 4.49.71.31 1.26.49 1.69.63.71.23 1.36.19 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.42-.07-.13-.27-.2-.57-.35Z"/></svg>';

    function aboutSection() {
        return '<div class="section"><div class="list">' +
            '<button type="button" class="row about-row" data-about>' +
            '<span class="t"><b>عن المكتبة</b><small>د. المقداد إبراهيم · تواصل ومتابعة</small></span>' +
            '<span class="about-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg></span>' +
            '</button></div></div>';
    }

    function openAbout() {
        sheetBody.innerHTML = '<h3 id="sheet-title">عن المكتبة</h3>' +
            '<p class="meta">د. المقداد إبراهيم · طبيب سوداني وكاتب</p>' +
            '<p class="about-bio">' + esc(ABOUT_BIO) + '</p>' +
            '<div class="list">' +
            '<a class="row contact-row" href="' + ABOUT_FB + '" target="_blank" rel="noopener">' +
            '<span class="ico fb" aria-hidden="true">' + ABOUT_FB_ICON + '</span>' +
            '<span class="t"><b>صفحة الفيسبوك</b><small>تابع آخر المنشورات</small></span>' +
            '<span class="chev" aria-hidden="true">›</span></a>' +
            '<a class="row contact-row" href="' + ABOUT_WA + '" target="_blank" rel="noopener">' +
            '<span class="ico wa" aria-hidden="true">' + ABOUT_WA_ICON + '</span>' +
            '<span class="t"><b>واتساب مباشر</b><small class="ltr">+249 92 882 2158</small></span>' +
            '<span class="chev" aria-hidden="true">›</span></a>' +
            '</div>';
        sheet.hidden = false;
        sheet.classList.remove('open');
        requestAnimationFrame(function () { sheet.classList.add('open'); });
        document.body.style.overflow = 'hidden';
    }

    function subjectCard(s) {
        var count = state.bySubject[s.name] || 0;
        return '<a class="year-card subject-tile" href="#/s/' + encodeURIComponent(s.name) + '">' +
            '<span class="year-num">' + (s.icon
                ? '<span class="ms-icon" aria-hidden="true">' + s.icon + '</span>'
                : esc(s.short || s.name.charAt(0))) + '</span>' +
            '<span class="t"><b>' + esc(s.name) + '</b><small>' + (s.en ? esc(s.en) + ' · ' : '') + arNum(count) + ' محاضرة</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    function offlineNote() {
        if (!state.cachedList) return '';
        return '<div class="notice small"><span>ما شغال على الشبكة، فبنعرض آخر نسخة محفوظة من القائمة.</span></div>';
    }

    function viewHome() {
        var name = (api.user && (api.user.profile ? api.user.profile.full_name : api.user.user_metadata && api.user.user_metadata.full_name)) || '';
        var first = name.split(' ')[0] || '';
        var latest = state.lectures.filter(function (l) { return !isSheet(l) && !isCaseDoc(l); }).slice(0, 6).map(function (l) { return lectureRow(l, { subject: true }); }).join('');
        var queueCard = (api.isAdmin && state.queue.length)
            ? '<a class="alert-card" href="#/review"><b>' + arNum(state.queue.length) + ' محاضرة بتنتظر موافقتك</b><small>افتح المراجعة، شوف الملف، وبعدين اعتمد أو ارفض.</small></a>'
            : '';
        var mineCard = (!api.isAdmin && state.mine.filter(function (l) { return l.status === 'pending'; }).length)
            ? '<a class="alert-card soft" href="#/mine"><b>عندك طلبات قيد المراجعة</b><small>بتظهر للناس بعد موافقة المشرف بس.</small></a>'
            : '';
        return (api.mode === 'demo' ? '<div class="notice small"><span>وضع العرض المحلي: البيانات على جهازك، ما في سيرفر ولا حساب حقيقي.</span></div>' : '') +
            offlineNote() +
            broadcastCard() +
            '<h1 class="page-title">' + (first ? 'أهلاً ' + esc(first) : 'المكتبة') + '</h1>' +
            '<p class="page-sub">' + arNum(visibleCount()) + ' محاضرة منشورة' + (visibleCount() && subjectsWithContent() ? ' ' + subjPhrase(subjectsWithContent()) : '') + '</p>' +
            recentSection() +
            queueCard + mineCard +
            sectionButtons() +
            trendingSection() +
            (latest ? '<div class="section"><div class="section-head"><h2>أحدث المحاضرات</h2><a class="more" href="#/browse">الكل</a></div><div class="list">' + latest + '</div></div>' : '') +
            aboutSection();
    }

    function viewBrowse() {
        return offlineNote() +
            '<h1 class="page-title">المواد الطبية</h1>' +
            '<p class="page-sub">' + arNum((CFG.SUBJECTS || []).length) + ' ' + subjWord((CFG.SUBJECTS || []).length) + ' سريرية في كلية الطب والجراحة · ' + arNum(subjectsWithContent()) + ' فيها محاضرات</p>' +
            subjectChips('') +
            '<div class="grid">' + (CFG.SUBJECTS || []).map(subjectCard).join('') + '</div>';
    }

    /* ---------------- الدكاترة جوه المادة ---------------- */

    function doctorsOf(subject) {
        return (state.doctors || []).filter(function (d) { return d.subject === subject; });
    }

    function doctorName(lecture) {
        if (!lecture) return '';
        if (lecture.doctor) return lecture.doctor;
        var d = (state.doctors || []).filter(function (x) { return x.id === lecture.doctor_id; })[0];
        return d ? d.name : '';
    }

    function lecturesOfDoctor(id) {
        return state.lectures.filter(function (l) { return l.doctor_id === id && !isSheet(l); });
    }

    /* ---------- قسم التسجيلات الصوتية ---------- */
    function isAudio(l) { return String((l && l.kind) || '').toLowerCase() === 'audio'; }

    function audioOfDoctor(id) {
        return state.lectures.filter(function (l) { return l.doctor_id === id && isAudio(l); });
    }

    function audioOfSubject(subject) {
        return state.lectures.filter(function (l) { return l.subject === subject && isAudio(l) && !isCaseDoc(l); });
    }

    /* الدكاترة اللي عندهم تسجيلات في المادة — بيشتغل مع دكتور واحد أو عشرة */
    function audioDoctorsOf(subject) {
        var out = [];
        (state.doctors || []).forEach(function (d) {
            if (d.subject !== subject) return;
            var n = visibleOf(audioOfDoctor(d.id)).length;
            if (n) out.push({ doctor: d, count: n });
        });
        return out;
    }

    /* أيقونة سماعة: التسجيلات الصوتية */
    var AUDIO_ICON = '<svg class="doc-ic" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
        '<path d="M12 3a9 9 0 0 0-9 9v3h2.4v-3a6.6 6.6 0 0 1 13.2 0v3H21v-3a9 9 0 0 0-9-9z"/>' +
        '<rect x="2.6" y="13.2" width="4.2" height="7.2" rx="2.1"/>' +
        '<rect x="17.2" y="13.2" width="4.2" height="7.2" rx="2.1"/>' +
        '</svg>';

    function audioCard(subject) {
        var n = visibleOf(audioOfSubject(subject)).length;
        if (!n) return '';
        return '<a class="year-card subject-tile" href="#/audio/' + encodeURIComponent(subject) + '">' +
            '<span class="year-num">' + AUDIO_ICON + '</span>' +
            '<span class="t"><b>التسجيلات الصوتية</b><small>' + esc(subject) + ' · ' + arNum(n) + ' تسجيل</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    function viewAudio(subject) {
        var groups = audioDoctorsOf(subject);
        var total = visibleOf(audioOfSubject(subject)).length;
        var body = groups.map(function (g) {
            return '<div style="background:#111;color:#fff;border-radius:12px;padding:10px 14px;margin:14px 2px 10px;font-weight:800;font-size:16px">' + esc(g.doctor.name) + '</div>' +
                '<div class="list">' + audioOfDoctor(g.doctor.id).map(function (l) {
                    return lectureRow(l, { noDoctor: true });
                }).join('') + '</div>';
        }).join('');
        return crumbs([
            { label: 'المواد', href: '#/browse' },
            { label: subject, href: '#/s/' + encodeURIComponent(subject) },
            { label: 'التسجيلات الصوتية' }
        ]) +
            '<h1 class="page-title">التسجيلات الصوتية</h1>' +
            '<p class="page-sub">' + esc(subject) + ' · ' + arNum(total) + ' تسجيل</p>' +
            (groups.length
                ? body
                : '<div class="empty"><b>ما في تسجيلات هنا بعد</b>أول ما تنزل تسجيلات صوتية للمادة دي بتظهر هنا.</div>');
    }

    function doctorCard(d) {
        var n = visibleOf(lecturesOfDoctor(d.id)).length;
        return '<a class="year-card subject-tile" href="#/d/' + encodeURIComponent(d.id) + '">' +
            '<span class="year-num"><svg class="doc-ic" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="' + 'M480-480q-66 0-113-47t-47-113q0-66 47-113t113-47q66 0 113 47t47 113q0 66-47 113t-113 47ZM160-240v-32q0-34 17.5-62.5T224-378q62-31 126-46.5T480-440q66 0 130 15.5T736-378q29 15 46.5 43.5T800-272v32q0 33-23.5 56.5T720-160H240q-33 0-56.5-23.5T160-240Zm80 0h480v-32q0-11-5.5-20T700-306q-54-27-109-40.5T480-360q-56 0-111 13.5T260-306q-9 5-14.5 14t-5.5 20v32Zm240-320q33 0 56.5-23.5T560-640q0-33-23.5-56.5T480-720q-33 0-56.5 23.5T400-640q0 33 23.5 56.5T480-560Zm0-80Zm0 400Z' + '"/></svg></span>' +
            '<span class="t"><b>' + esc(d.name) + '</b><small>' + esc(d.subject) + ' · ' + arNum(n) + ' محاضرة</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    // ملفات ما تابعة لدكتور معيّن
    function otherFiles(subject) {
        return state.lectures.filter(function (l) { return l.subject === subject && !l.doctor_id && !isSheet(l) && !isCaseDoc(l); });
    }

    function otherCard(subject) {
        var n = visibleOf(otherFiles(subject)).length;
        return '<a class="year-card subject-tile" href="#/other/' + encodeURIComponent(subject) + '">' +
            '<span class="year-num"><svg class="doc-ic" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true">' +
            '<path d="M160-240q-33 0-56.5-23.5T80-320v-320q0-33 23.5-56.5T160-720h200l80 80h360q33 0 56.5 23.5T880-560v240q0 33-23.5 56.5T800-240H160Z"/></svg></span>' +
            '<span class="t"><b>ملفات أخرى</b><small>' + esc(subject) + ' · ' + arNum(n) + ' ملف</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    // شيتات: قسم رابع جوه كل مادة، لوحده جنب الدكاترة و«ملفات أخرى»
    function sheetsOf(subject) {
        return state.lectures.filter(function (l) {
            return l.subject === subject && String(l.kind || '').toLowerCase() === 'sheet';
        });
    }

    function sheetsCard(subject) {
        var n = visibleOf(sheetsOf(subject)).length;
        return '<a class="year-card subject-tile" href="#/sheets/' + encodeURIComponent(subject) + '">' +
            '<span class="year-num"><svg class="doc-ic" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true">' +
            '<path d="M320-240h320v-80H320v80Zm0-160h320v-80H320v80ZM240-80q-33 0-56.5-23.5T160-160v-640q0-33 23.5-56.5T240-880h320l240 240v480q0 33-23.5 56.5T720-80H240Zm280-520v-200H240v640h480v-440H520Z"/></svg></span>' +
            '<span class="t"><b>شيتات</b><small>' + esc(subject) + ' · ' + arNum(n) + ' شيت</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    // كلامه هو عن فايدة الشيتات — بيتكتب زي ما هو، من غير أي تعديل
    var SHEETS_INTRO = {
        lead: 'شيت دكتور مجاهد في الجراحة فائدته الأساسية إنو بيساعدك تراجع مادة الـ Surgery بصورة مختصرة ومنظمة.',
        sub: 'غالباً بتستفيد منو في:',
        items: [
            'تلخيص المواضيع الجراحية المهمة.',
            'تثبيت المعلومات الأساسية والـ Clinical points.',
            'مراجعة التشخيص والأعراض والعلامات (Signs & Symptoms).',
            'فهم خطوات التعامل مع الحالات الجراحية.',
            'التحضير للإمتحانات والأسئلة السريرية والـ OSCE.'
        ]
    };

    function sheetsIntroCard() {
        return '<div class="card intro-card">' +
            '<p>' + esc(SHEETS_INTRO.lead) + '</p>' +
            '<p>' + esc(SHEETS_INTRO.sub) + '</p>' +
            SHEETS_INTRO.items.map(function (t) { return '<p class="intro-li">• ' + esc(t) + '</p>'; }).join('') +
            '</div>';
    }

    function viewSheets(subject) {
        var list = sheetsOf(subject);
        return crumbs([
            { label: 'المواد', href: '#/browse' },
            { label: subject, href: '#/s/' + encodeURIComponent(subject) },
            { label: 'شيتات' }
        ]) +
            '<h1 class="page-title">شيتات</h1>' +
            '<p class="page-sub">' + esc(subject) + ' · ' + arNum(visibleOf(list).length) + ' شيت</p>' +
            sheetsIntroCard() +
            (list.length
                ? '<div class="list">' + list.map(function (l) { return lectureRow(l, { noDoctor: true }); }).join('') + '</div>'
                : '<div class="empty"><b>ما في شيتات هنا بعد</b>أول ما تنزل شيتات للمادة دي بتظهر هنا.</div>');
    }

    function viewOther(subject) {
        var list = otherFiles(subject);
        return crumbs([
            { label: 'المواد', href: '#/browse' },
            { label: subject, href: '#/s/' + encodeURIComponent(subject) },
            { label: 'ملفات أخرى' }
        ]) +
            '<h1 class="page-title">ملفات أخرى</h1>' +
            '<p class="page-sub">' + esc(subject) + ' · ' + arNum(visibleOf(list).length) + ' ملف</p>' +
            (list.length
                ? '<div class="list">' + list.map(function (l) { return lectureRow(l, { noDoctor: true }); }).join('') + '</div>'
                : '<div class="empty"><b>ما في ملفات هنا بعد</b>أي ملف ما تابع لدكتور معيّن بيظهر في المكان دا.</div>');
    }

    function viewDoctor(id) {
        var d = (state.doctors || []).filter(function (x) { return x.id === id; })[0];
        if (!d) return notFound();
        var list = lecturesOfDoctor(id);
        return crumbs([
            { label: 'المواد', href: '#/browse' },
            { label: d.subject, href: '#/s/' + encodeURIComponent(d.subject) },
            { label: d.name }
        ]) +
            '<h1 class="page-title">' + esc(d.name) + '</h1>' +
            '<p class="page-sub">' + esc(d.subject) + ' · ' + arNum(visibleOf(list).length) + ' محاضرة</p>' +
            (list.length
                ? '<div class="list">' + list.map(function (l) { return lectureRow(l, { noDoctor: true }); }).join('') + '</div>'
                : '<div class="empty"><b>ما في محاضرات للدكتور دا بعد</b>أول ما تنزل محاضراته بتظهر هنا.</div>');
    }

    function viewSubject(subject) {
        var list = state.lectures.filter(function (l) { return l.subject === subject && !isSheet(l); });
        var docs = doctorsOf(subject);
        return crumbs([
            { label: 'المواد', href: '#/browse' },
            { label: subject }
        ]) +
            '<h1 class="page-title">' + esc(subject) + '</h1>' +
            '<p class="page-sub">' + (subjectMeta(subject).en ? esc(subjectMeta(subject).en) + ' · ' : '') + arNum(visibleOf(list).length) + ' محاضرة</p>' +
            subjectChips(subject) +
            (docs.length
                ? '<div class="list">' + docs.map(doctorCard).join('') + audioCard(subject) + otherCard(subject) + sheetsCard(subject) + '</div>'
                : (list.length
                    ? '<div class="list">' + list.map(function (l) { return lectureRow(l); }).join('') + '</div>'
                    : '<div class="empty"><b>ما في محاضرات منشورة للمادة دي بعد</b>لو عندك محاضرة، ضيفها وبتظهر بعد موافقة المشرف.</div>'));
    }

    async function toggleFav(id) {
        var wasOn = state.favs.has(id);
        if (wasOn) state.favs.delete(id); else state.favs.add(id);
        var t = (state.trending || []).filter(function (x) { return x.lecture_id === id; })[0];
        if (t) {
            t.hearts = Math.max(0, (Number(t.hearts) || 0) + (wasOn ? -1 : 1));
            t.score = (Number(t.views) || 0) + 3 * t.hearts;
            state.trending.sort(function (a, b) { return (Number(b.score) || 0) - (Number(a.score) || 0); });
        }
        render();
        try {
            if (wasOn) await api.removeFavorite(id);
            else await api.addFavorite(id);
        } catch (e) {
            if (wasOn) state.favs.add(id); else state.favs.delete(id);
            render();
            toast('ما قدرنا نحفظ المفضلة. جرّب تاني.');
        }
    }

    /* ---------------- الحالات (Cases) ---------------- */

    function casesOf(subject) {
        return (state.cases || []).filter(function (c) { return !subject || c.subject === subject; });
    }

    /* أقسام الحالات جوّه المادة: من الإعدادات + أي قسم مستخدم في الحالات المنشورة */
    function caseSections(subject) {
        var cfg = (CFG.CASE_SECTIONS || {})[subject] || [];
        var seen = {}, out = [];
        cfg.forEach(function (s) { if (s && !seen[s]) { seen[s] = 1; out.push(s); } });
        (state.cases || []).forEach(function (c) {
            if (c.subject !== subject) return;
            var s = String(c.section || '').trim();
            if (s && !seen[s]) { seen[s] = 1; out.push(s); }
        });
        (state.lectures || []).forEach(function (l) {
            if (l.subject !== subject || l.hidden) return;
            var s = String(l.section || '').trim();
            if (s && !seen[s]) { seen[s] = 1; out.push(s); }
        });
        return out;
    }

    /* محاضرات/ملفات القسم */
    function docsInSection(subject, section) {
        return (state.lectures || []).filter(function (l) {
            return l.subject === subject && !l.hidden && String(l.section || '').trim() === section;
        });
    }

    function casesInSection(subject, section) {
        return (state.cases || []).filter(function (c) {
            return c.subject === subject && String(c.section || '').trim() === section;
        });
    }

    function casesWithoutSection(subject) {
        return (state.cases || []).filter(function (c) {
            return c.subject === subject && !String(c.section || '').trim();
        });
    }

    function caseSubjectCard(s) {
        var n = casesOf(s.name).length;
        return '<a class="year-card subject-tile" href="#/cases/' + encodeURIComponent(s.name) + '">' +
            '<span class="year-num">' + (s.icon
                ? '<span class="ms-icon" aria-hidden="true">' + s.icon + '</span>'
                : esc(s.short || s.name.charAt(0))) + '</span>' +
            '<span class="t"><b>' + esc(s.name) + '</b><small>' + (s.en ? esc(s.en) + ' · ' : '') + arNum(n) + ' حالة</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    function casesSection() {
        return '<div class="section"><div class="section-head"><h2>' + esc(CASE_LABEL) + '</h2><a class="more" href="#/cases">الكل</a></div>' +
            '<div class="grid">' + (CFG.SUBJECTS || []).map(caseSubjectCard).join('') + '</div></div>';
    }

    function viewCasesBrowse() {
        var total = casesOf('').length;
        return '<h1 class="page-title">' + esc(CASE_LABEL) + '</h1>' +
            '<p class="page-sub">' + esc(CASE_DESC) + '</p>' +
            '<p class="muted small">' + arNum(total) + ' حالة منشورة</p>' +
            '<div class="grid">' + (CFG.SUBJECTS || []).map(caseSubjectCard).join('') + '</div>' +
            '<p class="muted small">بتتضاف من المشرف والأعضاء، وبتظهر بعد المراجعة.</p>';
    }

    function caseSectionCard(subject, section) {
        var n = casesInSection(subject, section).length + docsInSection(subject, section).length;
        return '<a class="year-card subject-tile" href="#/cases/' + encodeURIComponent(subject) + '/' + encodeURIComponent(section) + '">' +
            '<span class="year-num">' + arNum(n) + '</span>' +
            '<span class="t"><b>' + esc(section) + '</b><small>' + esc(subject) + ' · ' + arNum(n) + ' حالة</small></span>' +
            '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg>' +
            '</a>';
    }

    function viewCaseList(subject) {
        var secs = caseSections(subject);
        var list = secs.length ? casesWithoutSection(subject) : casesOf(subject);
        return crumbs([{ label: CASE_LABEL, href: '#/cases' }, { label: subject }]) +
            '<h1 class="page-title">' + esc(subject) + '</h1>' +
            '<p class="page-sub">' + arNum(casesOf(subject).length) + ' حالة في المادة دي.</p>' +
            (secs.length
                ? '<div class="grid">' + secs.map(function (s) { return caseSectionCard(subject, s); }).join('') + '</div>'
                : '') +
            (list.length
                ? '<div class="list">' + list.map(function (c) {
                    return '<a class="row" href="#/case/' + esc(c.id) + '">' +
                        '<span class="badge pdf">حالة</span>' +
                        '<span class="t"><b>' + esc(c.title) + '</b>' +
                        '<small>' + esc(fmtDate(c.created_at)) + '</small></span>' +
                        '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg></a>';
                }).join('') + '</div>'
                : (secs.length
                    ? ''
                    : '<div class="empty"><b>ما في حالات في المادة دي بعد</b>أول حالة تتنشر بتظهر هنا.</div>')) +
            '<div class="btn-row"><a class="btn" href="#/case-new/' + encodeURIComponent(subject) + '">أضف حالة</a></div>';
    }

    function viewCaseSection(subject, section) {
        var list = casesInSection(subject, section);
        var docs = docsInSection(subject, section);
        var total = list.length + docs.length;
        return crumbs([{ label: CASE_LABEL, href: '#/cases' }, { label: subject, href: '#/cases/' + encodeURIComponent(subject) }, { label: section }]) +
            '<h1 class="page-title">' + esc(section) + '</h1>' +
            '<p class="page-sub">' + arNum(total) + ' ملف في القسم دا.</p>' +
            (docs.length
                ? '<div class="list">' + docs.map(function (l) { return lectureRow(l, { noDoctor: true }); }).join('') + '</div>'
                : '') +
            (list.length
                ? '<div class="list">' + list.map(function (c) {
                    return '<a class="row" href="#/case/' + esc(c.id) + '">' +
                        '<span class="badge pdf">حالة</span>' +
                        '<span class="t"><b>' + esc(c.title) + '</b>' +
                        '<small>' + esc(fmtDate(c.created_at)) + '</small></span>' +
                        '<svg class="chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg></a>';
                }).join('') + '</div>'
                : (docs.length
                    ? ''
                    : '<div class="empty"><b>القسم دا فاضي لسع</b>أول ملف يتحط فيه بيظهر هنا.</div>')) +
            '<div class="btn-row"><a class="btn" href="#/case-new/' + encodeURIComponent(subject) + '/' + encodeURIComponent(section) + '">أضف حالة</a></div>';
    }

    function viewCase(id) {
        var c = (state.cases || []).filter(function (x) { return x.id === id; })[0];
        if (!c) return notFound();
        var body = String(c.body || '').split(/\n{2,}/).map(function (par) {
            return '<p>' + esc(par).replace(/\n/g, '<br>') + '</p>';
        }).join('');
        return crumbs([{ label: CASE_LABEL, href: '#/cases' }, { label: c.subject, href: '#/cases/' + encodeURIComponent(c.subject) }]
                .concat(String(c.section || '').trim()
                    ? [{ label: String(c.section).trim(), href: '#/cases/' + encodeURIComponent(c.subject) + '/' + encodeURIComponent(String(c.section).trim()) }]
                    : [])) +
            '<h1 class="page-title">' + esc(c.title) + '</h1>' +
            '<p class="page-sub">' + esc(subjectFull(c.subject)) + ' · ' + esc(fmtDate(c.created_at)) + '</p>' +
            '<div class="card case-body">' + body + '</div>';
    }

    function viewCaseNew(subject, section) {
        var subj = subject || (CFG.SUBJECTS && CFG.SUBJECTS[0] ? CFG.SUBJECTS[0].name : '');
        var secs = caseSections(subj);
        var sec = section || '';
        return '<h1 class="page-title">أضف حالة</h1>' +
            '<p class="page-sub">' + (api.isAdmin ? 'بتتنشر طوالي لأنك المشرف.' : 'بتظهر بعد موافقة المشرف.') + '</p>' +
            '<div class="card">' +
            '<div class="field"><label>المادة</label>' +
            '<button type="button" class="picker-field" id="c-subject-btn">' +
            '<span class="pf-sec">' + esc(SEC_LABEL.cases) + '</span>' +
            '<span class="pf-val" id="c-subject-val">' + esc(subj || 'اختر المادة') + '</span>' +
            '<svg class="pf-chev" viewBox="0 -960 960 960" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M480-344 240-584l56-56 184 184 184-184 56 56-240 240Z"/></svg>' +
            '</button>' +
            '<input type="hidden" id="c-subject" value="' + esc(subj) + '">' +
            '<p class="hintline">الحالة بتظهر في قسم ' + esc(CASE_LABEL) + ' تحت المادة دي.</p></div>' +
            (secs.length
                ? '<div class="field"><label for="c-section">القسم</label><select id="c-section">' +
                    '<option value="">بدون قسم</option>' +
                    secs.map(function (s) { return '<option value="' + esc(s) + '"' + (s === sec ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') +
                    '</select></div>'
                : '') +
            '<div class="field"><label for="c-title">عنوان الحالة</label><input id="c-title" placeholder="' + esc(CASE_PH.title) + '"></div>' +
            '<div class="field"><label for="c-body">نص الحالة</label><textarea id="c-body" rows="12" placeholder="' + esc(CASE_PH.body) + '"></textarea>' +
            '<p class="hintline">سطر فاضي بين كل فقرة عشان تطلع مرتّبة.</p></div>' +
            '<p class="form-error" id="c-error" hidden></p>' +
            '<button class="btn primary block" data-save-case>احفظ الحالة</button></div>';
    }

    async function saveCase() {
        var sub = document.getElementById('c-subject');
        var tit = document.getElementById('c-title');
        var bod = document.getElementById('c-body');
        var err = document.getElementById('c-error');
        var btn = document.querySelector('[data-save-case]');
        if (err) err.hidden = true;
        var subject = sub ? sub.value : '';
        var secEl = document.getElementById('c-section');
        var section = secEl ? secEl.value : '';
        var title = tit ? tit.value.trim() : '';
        var body = bod ? bod.value.trim() : '';
        if (!title) { if (err) { err.hidden = false; err.textContent = 'اكتب عنوان الحالة.'; } return; }
        if (body.length < 20) { if (err) { err.hidden = false; err.textContent = 'نص الحالة قصير — اكتب الشكوى والفحص على الأقل.'; } return; }
        if (btn) { btn.disabled = true; btn.textContent = 'بنحفظ…'; }
        try {
            await api.addCase({ subject: subject, section: section, title: title, body: body });
            await loadAll();
            toast(api.isAdmin ? 'الحالة اتنشرت.' : 'الحالة اتبعتت للمشرف.');
            location.hash = '#/cases/' + encodeURIComponent(subject) + (section ? '/' + encodeURIComponent(section) : '');
            render();
        } catch (e) {
            if (err) { err.hidden = false; err.textContent = (e && e.message) || 'ما قدرنا نحفظ الحالة.'; }
            if (btn) { btn.disabled = false; btn.textContent = 'احفظ الحالة'; }
        }
    }

    function viewFavorites() {
        var list = state.lectures.filter(function (l) { return state.favs.has(l.id); });
        return '<h1 class="page-title">المفضلة</h1>' +
            '<p class="page-sub">المحاضرات اللي حفظتها بضغطة القلب.</p>' +
            (list.length
                ? '<div class="list">' + list.map(function (l) { return lectureRow(l, { subject: true }); }).join('') + '</div>'
                : '<div class="empty"><b>المفضلة فاضية</b>دوس على القلب جنب أي محاضرة، وبتنحفظ هنا.</div>');
    }

    function viewAdd() {
        return '<h1 class="page-title">أضف محاضرة</h1>' +
            '<p class="page-sub">طلبك بيمشي للمشرف. ما بتظهر للناس غير بعد موافقته.</p>' +
            '<div class="card">' +
            '<div class="field"><label>المادة</label>' +
            '<button type="button" class="picker-field" id="a-subject-btn">' +
            '<span class="pf-sec">المواد الطبية | ' + esc(SEC_EN.materials) + '</span>' +
            '<span class="pf-val" id="a-subject-val">اختر المادة</span>' +
            '<svg class="pf-chev" viewBox="0 -960 960 960" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M480-344 240-584l56-56 184 184 184-184 56 56-240 240Z"/></svg>' +
            '</button>' +
            '<input type="hidden" id="a-subject">' +
            '<p class="hintline" id="a-subject-hint">الملف بينزل في قسم المواد الطبية تحت المادة اللي تختارها.</p></div>' +
            '<div class="field"><label for="a-title">عنوان المحاضرة</label><input id="a-title" placeholder="العنوان بالإنجليزي زي ما الدكتور كتبه">' +
            '<p class="hintline">مثال: <bdi dir="ltr">Hypertension: Classification and Management</bdi></p></div>' +
            '<div class="field"><label for="a-doctor">اسم الدكتور (اختياري)</label><input id="a-doctor" placeholder="مثال: Dr. Ahmed">' +
            '<p class="hintline">اتركه فاضي لو ما معروف — البطاقة بتظهر من غير سطر الدكتور.</p></div>' +
            '<div class="row2">' +
            '<div class="field"><label for="a-date">التاريخ</label><input id="a-date" type="date"></div>' +
            '<div class="field"><label for="a-kind">النوع</label><select id="a-kind">' +
            '<option value="pdf">PDF / ملزمة</option><option value="slides">سلايدات</option>' +
            '<option value="image">صورة / تصوير موبايل</option>' +
            '<option value="audio">تسجيل صوتي</option><option value="video">فيديو</option></select></div>' +
            '</div>' +
            '<div class="field"><label for="a-file">الملف</label>' +
            '<input id="a-file" class="file-in" style="position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none" type="file" accept=".pdf,application/pdf,image/*,.mp3,.m4a,.mp4,.ppt,.pptx,.doc,.docx">' +
            '<label class="file-btn" for="a-file" id="a-file-btn"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16h6v-6h4l-7-7-7 7h4v6zm-4 2h14v2H5v-2z"/></svg> اختر ملف من الجهاز</label>' +
            '<p class="hintline" id="a-file-hint">PDF أو صورة أو PowerPoint (pptx). بنقرا النص والصور على جهازك، والملف نفسه ما بيتحفظ.</p></div>' +
            '<div class="field" id="a-pdf-wrap" hidden>' +
            '<label for="a-pdf">نسخة PDF من نفس السلايدات (اختياري)</label>' +
            '<input id="a-pdf" class="file-in" style="position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none" type="file" accept=".pdf,application/pdf">' +
            '<label class="file-btn" for="a-pdf"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16h6v-6h4l-7-7-7 7h4v6zm-4 2h14v2H5v-2z"/></svg> اختر ملف PDF</label>' +
            '<p class="hintline">في بوربوينت: ملف ← حفظ باسم ← PDF.</p></div>' +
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
            '<p class="page-sub">' + arNum(list.length) + ' طلب بانتظار قرارك. الملفات دي ما بتظهر لأي زول لحد ما تعتمدها.</p>' +
            '<div class="list">' + body + '</div>' +
            broadcastBlock() +
            usersBlock();
    }

    function displayNameOk(name) {
        var t = String(name || '').trim();
        if (!t) return false;
        return t.split(/\s+/).filter(function (w) { return w.length > 0; }).length >= 2;
    }

    function myDisplayName() {
        var p = api.user && api.user.profile;
        return (p && (p.display_name || p.full_name)) || '';
    }

    function viewNamePrompt() {
        var current = myDisplayName();
        return '<h1 class="page-title">داير إسمك يظهر بمنو؟</h1>' +
            '<p class="page-sub">الاسم دا بيظهر مع كل محاضرة بتضيفها، عشان الناس تعرف مين أضافها.</p>' +
            '<div class="card"><div class="field"><label for="dn-name">اسمك اللي بيظهر</label>' +
            '<input id="dn-name" value="' + esc(current) + '" autocomplete="name" placeholder="مثال: المقداد إبراهيم">' +
            '<p class="hintline" id="dn-hint">اكتب اسمين على الأقل، بالعربي أو الإنجليزي.</p></div>' +
            '<p class="form-error" id="dn-error" hidden></p>' +
            '<button class="btn primary block" data-save-display-name>احفظ الاسم</button></div>' +
            '<p class="muted small">تقدر تغيّره في أي وقت من «حسابي». ولو ما داير هسع، <a href="#/home">كمّل من غير اسم</a>.</p>';
    }

    async function saveDisplayName() {
        var input = document.getElementById('dn-name');
        var err = document.getElementById('dn-error');
        var btn = document.querySelector('[data-save-display-name]');
        var hint = document.getElementById('dn-hint');
        if (!input) return;
        var value = input.value.trim().replace(/\s+/g, ' ');
        err.hidden = true;
        if (hint) hint.hidden = false;
        if (!displayNameOk(value)) {
            // الخطأ بيحل محل سطر المساعدة، ما بيتكررش تحته
            if (hint) hint.hidden = true;
            err.hidden = false;
            err.textContent = 'اكتب اسمين على الأقل، بالعربي أو الإنجليزي.';
            return;
        }
        if (btn) { btn.disabled = true; btn.textContent = 'بنحفظ…'; }
        try {
            await api.setDisplayName(value);
            await api.loadProfile();
            toast('اتحفظ. اسمك هيظهر مع محاضراتك.');
            location.hash = '#/home';
            render();
        } catch (e) {
            err.hidden = false;
            err.textContent = 'ما قدرنا نحفظ الاسم. جرّب تاني.';
            if (btn) { btn.disabled = false; btn.textContent = 'احفظ الاسم'; }
        }
    }

    function usersBlock() {
        var users = state.users || [];
        var withName = users.filter(function (u) { return u.has_name; }).length;
        var totalLectures = users.reduce(function (a, u) { return a + (Number(u.lectures) || 0); }, 0);
        var totalApproved = users.reduce(function (a, u) { return a + (Number(u.approved) || 0); }, 0);
        var contributors = users.filter(function (u) { return (Number(u.lectures) || 0) > 0; }).length;
        var rows = users.map(function (u) {
            var nm = (u.name || '').trim();
            var n = Number(u.lectures) || 0;
            var ap = Number(u.approved) || 0;
            return '<div class="urow">' +
                '<span class="t"><b>' + (nm ? esc(nm) : '<span class="muted">ما حدّد اسم بعد</span>') + '</b>' +
                '<small dir="ltr">' + esc(u.email || '') + '</small></span>' +
                '<span class="ubadge' + (u.has_name ? ' on' : '') + '">' + (u.has_name ? 'اسمه محدّد' : 'ما حدّد اسم') + '</span>' +
                '<span class="ujoin">انضم ' + esc(fmtDate(u.joined)) + ' · ' +
                (n ? 'أضاف ' + arNum(n) + ' محاضرة' + (ap !== n ? ' (' + arNum(ap) + ' معتمدة)' : '') : 'ما أضاف شي بعد') +
                '</span></div>';
        }).join('');
        return '<div class="card"><h3>المستخدمين · ' + arNum(users.length) + '</h3>' +
            '<div class="ustats"><div><b>' + arNum(totalLectures) + '</b><small>محاضرة أضافها الأعضاء</small></div>' +
            '<div><b>' + arNum(totalApproved) + '</b><small>معتمدة ومنشورة</small></div>' +
            '<div><b>' + arNum(contributors) + '</b><small>عضو أضاف محاضرة</small></div></div>' +
            '<p class="muted small">كل اللي سجّلوا في التطبيق، ووقت ما انضموا. ' + arNum(withName) + ' منهم حدّدوا اسمهم.</p>' +
            (users.length ? '<div class="ulist">' + rows + '</div>' : '<p class="muted small">ما في مستخدمين بعد.</p>') +
            '</div>';
    }

    function viewAccount() {
        var profile = api.user && api.user.profile;
        var name = myDisplayName() || 'عضو';
        var role = api.isAdmin ? 'مشرف المكتبة' : 'عضو';
        var pending = state.mine.filter(function (l) { return l.status === 'pending'; }).length;
        return '<h1 class="page-title">حسابي</h1>' +
            '<div class="card"><h3>' + esc(name) + '</h3>' +
            '<p class="muted">' + esc((api.user && api.user.email) || '') + ' · ' + role + '</p>' +
            usernameBlock() +
            (api.mode === 'demo' ? '<p class="muted small">وضع العرض المحلي</p>' : '') +
            '</div>' +
            '<div class="grid">' +
            '<a class="year-card" href="#/favorites"><span class="t"><b>المفضلة</b><small>' + arNum(state.favs.size) + ' محاضرة محفوظة</small></span><span class="chev">›</span></a>' +
            '<a class="year-card" href="#/mine"><span class="t"><b>طلباتي</b><small>' + arNum(state.mine.length) + ' طلب · ' + arNum(pending) + ' قيد المراجعة</small></span><span class="chev">›</span></a>' +
            (api.isAdmin ? '<a class="year-card" href="#/review"><span class="t"><b>المراجعة</b><small>' + arNum(state.queue.length) + ' طلب بانتظارك</small></span><span class="chev">›</span></a>' : '') +
            '<a class="year-card" href="#/name"><span class="t"><b>اسمك اللي بيظهر</b><small>' + esc(myDisplayName() || 'ما حدّدت اسم بعد') + '</small></span><span class="chev">›</span></a>' +
            (api.mode === 'supabase'
                ? '<a class="year-card" href="#/password"><span class="t"><b>' + (api.isAdmin ? 'غيّر كلمة سر المشرف' : 'غيّر كلمة السر') + '</b><small>من هنا، بكلمة السر الحالية</small></span><span class="chev">›</span></a>'
                : '') +
            (api.mode === 'supabase'
                ? '<a class="year-card" href="#/notify"><span class="t"><b>الإشعارات</b><small>رسائل المشرف في تلفونك</small></span><span class="chev">›</span></a>'
                : '') +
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
            if (msg.indexOf('TAKEN') !== -1) err.textContent = 'الاسم دا محجوز، جرّب غيره.';
            else if (msg.indexOf('username_format') !== -1 || msg.indexOf('check constraint') !== -1) err.textContent = 'الاسم ما مسموح: حروف إنجليزي صغيرة وأرقام و _ أو . بس، من 3 لـ 30 حرف، وبدون أسماء محجوزة.';
            else err.textContent = 'ما قدرنا نحفظ الاسم. جرّب تاني.';
            err.hidden = false;
            if (btn) { btn.disabled = false; btn.textContent = 'احفظ اسم المستخدم'; }
        }
    }

    /* ------------------------- كلمة السر ------------------------- */

    function viewPassword() {
        var isAdmin = api.isAdmin;
        return '<h1 class="page-title">' + (isAdmin ? 'كلمة سر المشرف' : 'كلمة السر') + '</h1>' +
            '<p class="page-sub">' + (isAdmin ? 'دي كلمة السر اللي بتدخل بيها وتوافق على المحاضرات.' : 'دي كلمة السر اللي بتدخل بيها.') + '</p>' +
            '<div class="card">' +
            '<div class="field"><label for="pw-cur">كلمة السر الحالية</label>' +
            '<input id="pw-cur" type="password" autocomplete="current-password"></div>' +
            '<div class="field"><label for="pw-new">كلمة السر الجديدة</label>' +
            '<input id="pw-new" type="password" autocomplete="new-password">' +
            '<p class="hintline" id="pw-hint">٨ حروف على الأقل.</p></div>' +
            '<div class="field"><label for="pw-new2">كرّر كلمة السر الجديدة</label>' +
            '<input id="pw-new2" type="password" autocomplete="new-password"></div>' +
            '<p class="form-error" id="pw-error" hidden></p>' +
            '<button class="btn primary block" data-save-password>غيّر كلمة السر</button></div>' +
            '<p class="muted small">بعد التغيير، كلمة السر القديمة ما بتشتغل. لو نسيت الحالية، ما بنقدر نرجّعها من هنا.</p>';
    }

    function pwError(text) {
        var err = document.getElementById('pw-error');
        var hint = document.getElementById('pw-hint');
        // الخطأ بيحل محل سطر المساعدة، ما بيتكررش تحته
        if (hint) hint.hidden = true;
        if (err) { err.hidden = false; err.textContent = text; }
    }

    async function savePassword() {
        var curEl = document.getElementById('pw-cur');
        var newEl = document.getElementById('pw-new');
        var new2El = document.getElementById('pw-new2');
        var btn = document.querySelector('[data-save-password]');
        var hint = document.getElementById('pw-hint');
        var err = document.getElementById('pw-error');
        if (!curEl || !newEl || !new2El) return;
        var cur = curEl.value || '';
        var next = newEl.value || '';
        var next2 = new2El.value || '';
        if (err) err.hidden = true;
        if (hint) hint.hidden = false;
        if (!cur) { pwError('اكتب كلمة السر الحالية.'); return; }
        if (next.length < 8) { pwError('كلمة السر الجديدة قصيرة: ٨ حروف على الأقل.'); return; }
        if (next !== next2) { pwError('كلمة السر الجديدة ما متطابقة في الخانتين.'); return; }
        if (next === cur) { pwError('كلمة السر الجديدة زي القديمة. اختار واحدة تانية.'); return; }
        if (btn) { btn.disabled = true; btn.textContent = 'بنغيّر…'; }
        try {
            await api.changePassword(cur, next);
            toast('كلمة السر اتغيرت. استخدمها من بعد دا.');
            location.hash = '#/account';
            render();
        } catch (e) {
            var msg = String((e && e.message) || '');
            if (msg === 'bad_current') pwError('كلمة السر الحالية ما صح. جرّب تاني.');
            else if (msg === 'no_email') pwError('ما لقينا بريد حسابك. سجّل خروج ودخل تاني.');
            else if (msg.indexOf('weak') !== -1 || msg.indexOf('short') !== -1) pwError('كلمة السر ضعيفة. اختار واحدة أقوى.');
            else if (msg === 'no_server') pwError('ما بنقدر نغيّرها في وضع العرض.');
            else pwError('ما قدرنا نغيّر كلمة السر. جرّب تاني.');
            if (btn) { btn.disabled = false; btn.textContent = 'غيّر كلمة السر'; }
        }
    }

    /* ------------------------- الإشعارات ------------------------- */

    function pushB64u(value) {
        var pad = '='.repeat((4 - (value.length % 4)) % 4);
        var base64 = (value + pad).replace(/-/g, '+').replace(/_/g, '/');
        var raw = atob(base64);
        var out = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
        return out;
    }

    function pushSupported() {
        return !!(('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window) && CFG.VAPID_PUBLIC_KEY);
    }

    /* شاشة الإشعارات بتظهر مرة واحدة بس بعد ما العضو يعمل حساب. */
    var PUSH_PROMPT_KEY = 'mt.pushprompt.';
    function pushPromptDone() {
        try { return !!localStorage.getItem(PUSH_PROMPT_KEY + ((api.user && api.user.id) || 'anon')); } catch (e) { return true; }
    }
    function markPushPromptDone() {
        try { localStorage.setItem(PUSH_PROMPT_KEY + ((api.user && api.user.id) || 'anon'), '1'); } catch (e) { /* بنكمل */ }
    }

    async function pushState() {
        if (!pushSupported()) return 'unsupported';
        if (Notification.permission === 'denied') return 'blocked';
        try {
            var reg = await navigator.serviceWorker.ready;
            var sub = await reg.pushManager.getSubscription();
            if (sub && Notification.permission === 'granted') return 'on';
        } catch (e) { /* ما قدرنا نسأل */ }
        return Notification.permission === 'granted' ? 'granted' : 'off';
    }

    var PUSH_TEXT = {
        on: 'الإشعارات شغالة في الجهاز دا. أول ما المشرف يرسل رسالة بتوصلك في إشعارات التلفون.',
        granted: 'سماح التلفون مفتوح، بس الجهاز دا ما مربوط بالإشعارات بعد.',
        off: 'محتاج تسمح بالإشعارات في التلفون، وبعدها تربط الجهاز.',
        blocked: 'الإشعارات مقفولة من إعدادات التلفون. لو سمحت بيها من هناك، ارجع هنا واضغط الزر تحت.',
        unsupported: 'النسخة دي ما بتقدر تطلب السماح بنفسها. نزّل النسخة الجديدة من التطبيق (1.3)، أو فعّل الإشعارات من إعدادات التلفون.'
    };

    var PUSH_STEPS = 'عشان تفتحو: التطبيقات ← Medoria ← الإشعارات ← سماح. ولو بتفتح من المتصفح: اضغط القفل جنب العنوان ← الإشعارات ← السماح.';

    function viewNotify() {
        return (state.justSignedUp
            ? '<div class="alert-card"><b>حسابك جاهز</b><small>خطوة أخيرة: سمح الإشعارات عشان توصلك رسائل المشرف والمحاضرات الجديدة.</small></div>'
            : '') +
            '<h1 class="page-title">الإشعارات</h1>' +
            '<p class="page-sub">رسائل المشرف والمحاضرات الجديدة توصلك في إشعارات التلفون، حتى لو التطبيق مقفول.</p>' +
            '<div class="card"><div id="push-lines"><p class="muted">بنتأكد من الإشعارات…</p></div>' +
            '<div class="btn-row" id="push-actions"></div>' +
            '<p class="form-error" id="push-error" hidden></p></div>' +
            '<p class="muted small">تقدر تقفلها في أي وقت من هنا، أو من إعدادات التلفون. لو قفلتها، الرسائل بتظهر ليك جوّا التطبيق لما تفتحو.</p>';
    }

    function pushLine(ok, label, note) {
        return '<div class="prow' + (ok ? ' ok' : '') + '"><span class="pmark" aria-hidden="true">' +
            (ok
                ? '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>'
                : '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M11 7h2v6h-2zm0 8h2v2h-2z" /><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16z"/></svg>') +
            '</span><span class="ptext"><b>' + label + '</b><small>' + note + '</small></span></div>';
    }

    async function paintPushState() {
        var host = document.getElementById('push-lines');
        var actions = document.getElementById('push-actions');
        if (!host || !actions) return;
        var perm = ('Notification' in window) ? Notification.permission : 'unsupported';
        var st = 'unsupported';
        try { st = await pushState(); } catch (e) { st = 'unsupported'; }
        var permOk = perm === 'granted';
        var subOk = st === 'on';
        host.innerHTML =
            pushLine(permOk, 'سماح التلفون',
                permOk ? 'التلفون مسموح للميدوريا تبعت إشعارات.'
                    : (perm === 'denied' ? 'مقفول. ' + PUSH_STEPS : 'لسع ما اتسمح بيه.')) +
            pushLine(subOk, 'ربط الجهاز', subOk ? 'الجهاز دا مربوط، بيوصله كل جديد.' : 'الجهاز ما مربوط بعد.');

        /* الزر موجود في كل الحالات — حتى لو الإشعارات ما مدعومة في المتصفح دا،
           عشان العضو ما يلقى نفسه قدام تحذيرين وما في شي يضغطو. */
        if (st === 'on') {
            actions.innerHTML = '<button class="btn block" data-push-toggle="off">اقفل الإشعارات</button>';
            return;
        }
        if (st === 'unsupported') {
            actions.innerHTML = '<button class="btn primary block" data-push-steps>فعّل الإشعارات من إعدادات Medoria</button>' +
                '<p class="hintline">الإشعارات بتتفتح من إعدادات التلفون: التطبيقات ← Medoria ← الإشعارات ← سماح. ولو النسخة اللي عندك قديمة، نزّل النسخة الجديدة 1.3 وهي بتسألك السماح جوّا التطبيق.</p>';
            return;
        }
        if (perm === 'denied') {
            actions.innerHTML = '<button class="btn primary block" data-push-steps>شوف خطوات السماح</button>';
            return;
        }
        var label = permOk ? 'شغّل الإشعارات' : 'سماح للإشعارات';
        actions.innerHTML = '<button class="btn primary block" data-push-toggle="on">' + label + '</button>';
    }

    /* خطوات السماح: المتصفح ما بيقدر يفتح إعدادات التلفون، فبنشرحها. */
    function showPushSteps() {
        sheetBody.innerHTML = '<h3 id="sheet-title">خطوات سماح الإشعارات</h3>' +
            '<p class="meta">' + esc(PUSH_STEPS) + '</p>' +
            '<p class="meta">بعد ما تسمح من إعدادات التلفون، ارجع هنا واضغط «شغّل الإشعارات» تاني.</p>' +
            '<div class="btn-row"><button class="btn primary block" data-close>تمام</button></div>';
        sheet.hidden = false;
        sheet.classList.remove('open');
        requestAnimationFrame(function () { sheet.classList.add('open'); });
        document.body.style.overflow = 'hidden';
    }

    async function enablePush() {
        var err = document.getElementById('push-error');
        var btn = document.querySelector('[data-push-toggle]');
        if (err) err.hidden = true;
        if (btn) { btn.disabled = true; btn.textContent = 'بنشغّل…'; }
        try {
            var perm = await Notification.requestPermission();
            if (perm !== 'granted') {
                if (err) { err.hidden = false; err.textContent = 'ما اتسمحت الإشعارات. لو غيّرت رأيك، شغّلها من إعدادات المتصفح.'; }
                await paintPushState();
                return;
            }
            var reg = await navigator.serviceWorker.ready;
            var sub = await reg.pushManager.getSubscription();
            if (!sub) {
                sub = await reg.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: pushB64u(CFG.VAPID_PUBLIC_KEY)
                });
            }
            var json = sub.toJSON();
            await api.savePushSub(json);
            toast('الإشعارات شغالة. بوصلك كل جديد.');
        } catch (e) {
            if (err) { err.hidden = false; err.textContent = 'ما قدرنا نشغّل الإشعارات في الجهاز دا. جرّب تاني.'; }
        }
        await paintPushState();
    }

    async function disablePush() {
        var btn = document.querySelector('[data-push-toggle]');
        if (btn) { btn.disabled = true; btn.textContent = 'بنقفل…'; }
        try {
            var reg = await navigator.serviceWorker.ready;
            var sub = await reg.pushManager.getSubscription();
            if (sub) {
                try { await api.deletePushSub(sub.endpoint); } catch (e) { /* بنكمل */ }
                await sub.unsubscribe();
            }
            toast('الإشعارات اتقفلت.');
        } catch (e) { /* بنكمل */ }
        await paintPushState();
    }

    /* ------------------------- رسالة المشرف للكل ------------------------- */

    function broadcastBlock() {
        return '<div class="card"><h3>رسالة لكل المستخدمين</h3>' +
            '<div class="field"><label for="bc-title">العنوان</label>' +
            '<input id="bc-title" maxlength="120" placeholder="مثال: محاضرات جديدة نزلت"></div>' +
            '<div class="field"><label for="bc-body">الرسالة</label>' +
            '<textarea id="bc-body" rows="3" maxlength="500" placeholder="اكتب الرسالة اللي توصل لكل الطلبة"></textarea></div>' +
            '<p class="muted small" id="bc-reach">بنجيب عدد اللي شغّلوا الإشعارات…</p>' +
            '<p class="form-error" id="bc-error" hidden></p>' +
            '<button class="btn primary block" data-send-broadcast>أرسل للكل</button>' +
            '<p class="muted small">بتوصل بس للي شغّلوا الإشعارات في تلفونهم. الباقين بتظهر ليهم جوّا التطبيق أول ما يفتحوه.</p></div>';
    }

    async function paintReach() {
        var line = document.getElementById('bc-reach');
        if (!line) return;
        try {
            var r = await api.pushReach();
            var n = Number(r && r.subscribed) || 0;
            var m = Number(r && r.users) || 0;
            line.textContent = n
                ? 'هتوصل لـ ' + arNum(n) + ' من ' + arNum(m) + ' عضو شغّلوا الإشعارات. الباقين بتظهر ليهم جوّا التطبيق.'
                : 'ما في حد شغّل الإشعارات بعد (' + arNum(m) + ' عضو). الرسالة بتظهر ليهم جوّا التطبيق بس.';
        } catch (e) {
            line.textContent = '';
        }
    }

    async function sendBroadcast() {
        var titleEl = document.getElementById('bc-title');
        var bodyEl = document.getElementById('bc-body');
        var err = document.getElementById('bc-error');
        var btn = document.querySelector('[data-send-broadcast]');
        if (!titleEl || !bodyEl) return;
        var title = titleEl.value.trim();
        var text = bodyEl.value.trim();
        if (err) err.hidden = true;
        if (!title) { if (err) { err.hidden = false; err.textContent = 'اكتب عنوان الرسالة.'; } return; }
        if (!text) { if (err) { err.hidden = false; err.textContent = 'اكتب نص الرسالة.'; } return; }
        var ok = await askSheet('ترسل لكل المستخدمين؟', 'الرسالة: ' + title + '\n' + text, 'أرسل', false);
        if (!ok) return;
        if (btn) { btn.disabled = true; btn.textContent = 'بنرسل…'; }
        try {
            var res = await api.sendBroadcast(title, text);
            var n = Number(res && res.sent) || 0;
            toast(n ? 'اترسلت لـ ' + arNum(n) + ' عضو.' : 'اتحفظت. ما في حد شغّل الإشعارات بعد.');
            titleEl.value = '';
            bodyEl.value = '';
            try { state.broadcast = await api.latestBroadcast(); } catch (e) { /* بنكمل */ }
            render();
        } catch (e) {
            if (err) { err.hidden = false; err.textContent = 'ما قدرنا نرسل. جرّب تاني.'; }
            if (btn) { btn.disabled = false; btn.textContent = 'أرسل للكل'; }
        }
    }

    function broadcastCard() {
        var b = state.broadcast;
        if (!b) return '';
        var seen = '';
        try { seen = localStorage.getItem('mt.bcast.' + b.id) || ''; } catch (e) { seen = ''; }
        if (seen) return '';
        return '<div class="card bcast"><div class="section-head"><h2>رسالة من المشرف</h2>' +
            '<button class="more" data-bcast-dismiss="' + esc(b.id) + '">تم</button></div>' +
            '<p><b>' + esc(b.title) + '</b></p><p>' + esc(b.body) + '</p></div>';
    }

    function viewAbout() {
        var contact = CFG.CONTACT_EMAIL || '';
        return '<h1 class="page-title">Medoria — الحقيبة الطبية</h1>' +
            '<p class="page-sub">' + esc(CFG.FACULTY_NAME || 'كلية الطب') + '</p>' +
            '<div class="card"><h3>الحقيبة دي شنو؟</h3>' +
            '<p>Medoria الحقيبة الطبية: مكتبة محاضرات كلية الطب والجراحة (الباطنية، الأطفال، النساء والتوليد، الجراحة العامة): سلايدات وملازم وتسجيلات، أي عضو يقدر يضيف، والمشرف بيراجع قبل النشر. كل محاضرة مكتوب عليها المادة وتاريخها، واسم الدكتور لو معروف.</p>' +
            '<p>أول ما تفتح المحاضرة، بتتحفظ على جهازك وتفتح بعدها بدون إنترنت.</p></div>' +
            '<div class="card"><h3>الحقوق والإزالة</h3>' +
            '<p>السلايدات والتسجيلات ملك الدكتور اللي عملها، وأحياناً ملك الكلية. اللي بيرفع محاضرة لازم يكون أخد إذن صاحبها، واسم الدكتور بيظهر معاها لو معروف.</p>' +
            '<p>لو انت الدكتور وطلبت إننا نشيل محاضرة، بنشيلها في نفس اليوم.</p>' +
            (contact
                ? '<div class="btn-row"><a class="btn" href="mailto:' + esc(contact) + '?subject=' + encodeURIComponent('طلب إزالة محتوى') + '">اطلب إزالة محتوى</a></div>'
                : '<p class="muted small">حط بريدك في <b>config.js</b> تحت <b>CONTACT_EMAIL</b> عشان يظهر زر طلب الإزالة.</p>') +
            '</div>' +
            '<div class="card"><h3>مين بيوافق؟</h3>' +
            '<p>المشرف بس، والصلاحية دي محفوظة في قاعدة البيانات نفسها ما في الواجهة. أي محاضرة حالتها «قيد المراجعة» أو «مرفوض» ما بيشوفها غير اللي رفعها والمشرف.</p></div>';
    }

    function viewSearch() {
        var q = norm(state.q);
        var tokens = q.split(' ').filter(function (t) { return t.length > 0; });
        var results = state.lectures.filter(function (l) {
            /* اسم الدكتور محفوظ في سجل الدكتور، فبنقراه من doctorName() كمان:
               بدونه البحث باسم الدكتور ما بيلقى ولا محاضرة. */
            var hay = norm([l.title, l.doctor, doctorName(l), l.subject, subjectMeta(l.subject).en, (TYPES[l.kind] || {}).label].join(' '));
            for (var i = 0; i < tokens.length; i++) { if (hay.indexOf(tokens[i]) === -1) return false; }
            return tokens.length > 0;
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
            '<p class="page-sub">«' + esc(state.q) + '» · ' + arNum(results.length) + ' محاضرة' +
            (hits.length ? ' · ' + arNum(hits.length) + ' صفحة جوّا النص' : '') + '</p>' +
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
        /* v69 — أربعة عناصر بس في الشريط، والإضافة من الزر الدائري في النص */
        var items = [
            { id: 'home', label: 'الرئيسية', href: '#/', icon: 'M240-200h120v-200q0-17 11.5-28.5T400-440h160q17 0 28.5 11.5T600-400v200h120v-360L480-740 240-560v360Zm-80 0v-360q0-19 8.5-36t23.5-28l240-180q21-16 48-16t48 16l240 180q15 11 23.5 28t8.5 36v360q0 33-23.5 56.5T720-120H560q-17 0-28.5-11.5T520-160v-200h-80v200q0 17-11.5 28.5T400-120H240q-33 0-56.5-23.5T160-200Zm320-270Z' },
            { id: 'browse', label: 'المواد', href: '#/browse', icon: 'M260-320q47 0 91.5 10.5T440-278v-394q-41-24-87-36t-93-12q-36 0-71.5 7T120-692v396q35-12 69.5-18t70.5-6Zm260 42q44-21 88.5-31.5T700-320q36 0 70.5 6t69.5 18v-396q-33-14-68.5-21t-71.5-7q-47 0-93 12t-87 36v394Zm-40 97q-14 0-26.5-3.5T430-194q-39-23-82-34.5T260-240q-42 0-82.5 11T100-198q-21 11-40.5-1T40-234v-482q0-11 5.5-21T62-752q46-24 96-36t102-12q58 0 113.5 15T480-740q51-30 106.5-45T700-800q52 0 102 12t96 36q11 5 16.5 15t5.5 21v482q0 23-19.5 35t-40.5 1q-37-20-77.5-31T700-240q-45 0-88 11.5T530-194q-11 6-23.5 9.5T480-181ZM280-494Zm280-115q0-9 6.5-18.5T581-640q29-10 58-15t61-5q20 0 39.5 2.5T778-651q9 2 15.5 10t6.5 18q0 17-11 25t-28 4q-14-3-29.5-4.5T700-600q-26 0-51 5t-48 13q-18 7-29.5-1T560-609Zm0 220q0-9 6.5-18.5T581-420q29-10 58-15t61-5q20 0 39.5 2.5T778-431q9 2 15.5 10t6.5 18q0 17-11 25t-28 4q-14-3-29.5-4.5T700-380q-26 0-51 4.5T601-363q-18 7-29.5-.5T560-389Zm0-110q0-9 6.5-18.5T581-530q29-10 58-15t61-5q20 0 39.5 2.5T778-541q9 2 15.5 10t6.5 18q0 17-11 25t-28 4q-14-3-29.5-4.5T700-490q-26 0-51 5t-48 13q-18 7-29.5-1T560-499Z' },
            { id: 'favorites', label: 'المفضلة', href: '#/favorites', icon: 'M451.5-152q-14.5-5-25.5-16l-69-63q-106-97-191.5-192.5T80-634q0-94 63-157t157-63q53 0 100 22.5t80 61.5q33-39 80-61.5T660-854q94 0 157 63t63 157q0 115-85 211T602-230l-68 62q-11 11-25.5 16t-28.5 5q-14 0-28.5-5ZM442-690q-29-41-62-62.5T300-774q-60 0-100 40t-40 100q0 52 37 110.5T285.5-410q51.5 55 106 103t88.5 79q34-31 88.5-79t106-103Q726-465 763-523.5T800-634q0-60-40-100t-100-40q-47 0-80 21.5T518-690q-7 10-17 15t-21 5q-11 0-21-5t-17-15Zm38 189Z' },
            { id: 'account', label: 'حسابي', href: '#/account', icon: 'M480-480q-66 0-113-47t-47-113q0-66 47-113t113-47q66 0 113 47t47 113q0 66-47 113t-113 47ZM160-240v-32q0-34 17.5-62.5T224-378q62-31 126-46.5T480-440q66 0 130 15.5T736-378q29 15 46.5 43.5T800-272v32q0 33-23.5 56.5T720-160H240q-33 0-56.5-23.5T160-240Zm80 0h480v-32q0-11-5.5-20T700-306q-54-27-109-40.5T480-360q-56 0-111 13.5T260-306q-9 5-14.5 14t-5.5 20v32Zm240-320q33 0 56.5-23.5T560-640q0-33-23.5-56.5T480-720q-33 0-56.5 23.5T400-640q0 33 23.5 56.5T480-560Zm0-80Zm0 400Z' }
        ];
        return items.map(function (item) {
            return '<a href="' + item.href + '" data-tab="' + item.id + '"' + (item.id === active ? ' aria-current="page"' : '') + '>' +
                '<span class="ic"><svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="' + item.icon + '"/></svg></span>' +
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

    /* ---------- رايبل Material على كل حاجة بتتضغط ---------- */
    /* حساب الاختبار: اسمه ما يظهر على المحتوى المنشور */
    var HIDDEN_UPLOADERS = ['eb4b5424-a1bc-483a-8fc0-7f0101ceb784', '4896fe13-919c-45c9-b61f-de005cb0e050', 'e388ce38-62a8-4402-8f59-7c7fcc66167c'];
    function uploaderHidden(l) {
        return !!l && HIDDEN_UPLOADERS.indexOf(l.submitted_by) !== -1;
    }

    if (updBtn) updBtn.addEventListener('click', openUpdate);
    setTimeout(checkUpdate, 1500);
    setInterval(checkUpdate, 30 * 60 * 1000);
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden) checkUpdate();
    });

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

    /* ---------- تحديث التطبيق: نقارن نسختنا بالنسخة المنشورة ---------- */
    var UPD_SITE = (window.APP_CONFIG && window.APP_CONFIG.SITE_URL) || 'https://mahadarat-med.github.io/';
    function verNum(v) {
        return String(v || '0').split('.').map(function (x) { return parseInt(x, 10) || 0; });
    }
    function verGt(a, b) {
        var x = verNum(a), y = verNum(b), n = Math.max(x.length, y.length);
        for (var i = 0; i < n; i++) {
            if ((x[i] || 0) > (y[i] || 0)) return true;
            if ((x[i] || 0) < (y[i] || 0)) return false;
        }
        return false;
    }
    function paintUpd(show) {
        if (!updEl) return;
        updEl.hidden = !show;
        if (show && app && updEl.parentNode !== app) app.insertBefore(updEl, app.firstChild);
    }
    function checkUpdate() {
        if (!updEl) return;
        var forced = /(^|[?&])upd=1(&|$)/.test(location.search);
        fetch('version.json?t=' + Date.now(), { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
                if (forced) { paintUpd(true); return; }
                if (!d || !d.version) { paintUpd(false); return; }
                if (d.site) UPD_SITE = d.site;
                paintUpd(verGt(d.version, (window.APP_CONFIG || {}).APP_VERSION));
            })
            .catch(function () { paintUpd(forced); });
    }
    function openUpdate() {
        var url = UPD_SITE || 'https://mahadarat-med.github.io/';
        var w = window.open(url, '_blank', 'noopener');
        if (!w) location.href = url;
    }

    /* ---------- اختيار القسم والمادة (المواد الطبية / الحالات) ---------- */
    var pkEl = document.getElementById('pk-sheet');
    var pkBody = document.getElementById('pk-body');
    var pkOnPick = null;
    var SECTIONS = [
        { key: 'materials', ar: 'المواد الطبية', en: SEC_EN.materials },
        { key: 'cases', ar: SEC_LABEL.cases, en: SEC_EN.cases }
    ];
    function openPicker(mode, current, onPick) {
        if (!pkEl || !pkBody) return;
        pkOnPick = onPick;
        pkBody.innerHTML = SECTIONS.map(function (sec) {
            var items = subjectsOf().map(function (s) {
                var on = (sec.key === mode && s.name === current);
                return '<button type="button" class="pk-item' + (on ? ' on' : '') + '" data-pk-sec="' + sec.key + '" data-pk-sub="' + esc(s.name) + '">' +
                    '<span class="pk-n">' + esc(s.name) + '</span>' +
                    '<span class="pk-e">' + esc(s.en || '') + '</span>' +
                    (sec.key === 'cases' ? '<span class="pk-tag">حالة</span>' : '') +
                    '</button>';
            }).join('');
            return '<div class="pk-sec"><div class="pk-sh"><b>' + esc(sec.ar) + '</b>' + (sec.en && sec.en !== sec.ar ? '<span>' + esc(sec.en) + '</span>' : '') + '</div>' + items + '</div>';
        }).join('');
        pkEl.hidden = false;
        document.body.classList.add('pk-open');
    }
    function closePicker() {
        if (!pkEl) return;
        pkEl.hidden = true;
        document.body.classList.remove('pk-open');
        pkOnPick = null;
    }
    if (pkBody) {
        pkBody.addEventListener('click', function (e) {
            var b = e.target.closest('[data-pk-sub]');
            if (!b) return;
            var sec = b.getAttribute('data-pk-sec');
            var sub = b.getAttribute('data-pk-sub');
            var fn = pkOnPick;
            closePicker();
            if (fn) fn(sec, sub);
        });
    }
    document.addEventListener('click', function (e) {
        if (e.target.closest('[data-pk-close]')) { closePicker(); }
    });

    function render() {
        var signedIn = api.isSignedIn;
        topEl.hidden = !signedIn;
        searchbox.hidden = !signedIn;
        tabsEl.hidden = !signedIn;
        document.getElementById('brand-title').innerHTML = 'Medoria <span class="brand-ar">الحقيبة الطبية</span>';
        document.getElementById('brand-sub').textContent = 'محاضرات ' + (CFG.FACULTY_NAME || 'كلية الطب والجراحة') + ' · ' + arNum(visibleCount()) + ' محاضرة';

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
        } else if (parts[0] === 'other') {
            html = viewOther(decodeURIComponent(parts[1] || '')); active = 'browse';
        } else if (parts[0] === 'sheets') {
            html = viewSheets(decodeURIComponent(parts[1] || '')); active = 'browse';
        } else if (parts[0] === 'audio') {
            html = viewAudio(decodeURIComponent(parts[1] || '')); active = 'browse';
        } else if (parts[0] === 'd') {
            html = viewDoctor(decodeURIComponent(parts[1] || '')); active = 'browse';
        } else if (parts[0] === 'add') {
            html = viewAdd(); active = 'add';
        } else if (parts[0] === 'cases') {
            html = parts[2] ? viewCaseSection(decodeURIComponent(parts[1]), decodeURIComponent(parts[2]))
                : (parts[1] ? viewCaseList(decodeURIComponent(parts[1])) : viewCasesBrowse());
            active = 'browse';
        } else if (parts[0] === 'case') {
            html = viewCase(decodeURIComponent(parts[1] || '')); active = 'browse';
        } else if (parts[0] === 'case-new') {
            html = viewCaseNew(parts[1] ? decodeURIComponent(parts[1]) : '', parts[2] ? decodeURIComponent(parts[2]) : ''); active = 'browse';
        } else if (parts[0] === 'favorites') {
            html = viewFavorites(); active = 'favorites';
        } else if (parts[0] === 'mine') {
            html = viewMine(); active = 'account';
        } else if (parts[0] === 'review') {
            html = api.isAdmin ? viewReview() : notFound(); active = 'review';
        } else if (parts[0] === 'downloads') {
            html = viewAccount(); active = 'account';
        } else if (parts[0] === 'name') {
            html = viewNamePrompt(); active = 'account';
        } else if (parts[0] === 'password') {
            html = viewPassword(); active = 'account';
        } else if (parts[0] === 'reset') {
            html = state.recoveryActive ? viewResetPassword() : notFound(); active = 'account';
        } else if (parts[0] === 'notify') {
            html = viewNotify(); active = 'account';
        } else if (parts[0] === 'about') {
            html = viewAbout(); active = 'account';
        } else if (parts[0] === 'account') {
            html = viewAccount(); active = 'account';
        } else {
            html = notFound();
        }

        if (topEl && topEl.offsetHeight) {
            document.documentElement.style.setProperty('--hdr', topEl.offsetHeight + 'px');
        }
        app.innerHTML = html;
        if (updEl && !updEl.hidden) app.insertBefore(updEl, app.firstChild);
        tabsEl.innerHTML = tabsFor(active);
        qClear.hidden = !qInput.value;

        if (parts[0] === 'add') wireAddForm();
        if (parts[0] === 'case-new') wireCaseSubject();
        if (parts[0] === 'notify') paintPushState();
        if (parts[0] === 'review' && api.isAdmin) paintReach();
        /* v72 — زر الإضافة الدائري في صفحات المحتوى: الرئيسية، المواد، المفضلة، وقسم Cases & Problems */
        if (fabEl) {
            var contentPage = !parts.length || parts[0] === 'browse' || parts[0] === 's' || parts[0] === 'd' || parts[0] === 'other' || parts[0] === 'sheets' || parts[0] === 'audio' || parts[0] === 'favorites' || parts[0] === 'cases';
            fabEl.hidden = !contentPage;
        }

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
        var hidden = document.getElementById('a-subject');
        var btn = document.getElementById('a-subject-btn');
        var val = document.getElementById('a-subject-val');
        if (!hidden || !btn) return;
        var list = subjectsOf();
        var pick = state.pendingSubject || (list[0] ? list[0].name : '');
        state.pendingSubject = null;
        hidden.value = pick;
        if (val) val.textContent = pick || 'اختر المادة';
        btn.addEventListener('click', function () {
            openPicker('materials', hidden.value, function (sec, sub) {
                if (sec === 'cases') { location.hash = '#/case-new/' + encodeURIComponent(sub); return; }
                hidden.value = sub;
                if (val) val.textContent = sub;
            });
        });
    }

    function wireCaseSubject() {
        var hidden = document.getElementById('c-subject');
        var btn = document.getElementById('c-subject-btn');
        var val = document.getElementById('c-subject-val');
        if (!hidden || !btn) return;
        btn.addEventListener('click', function () {
            openPicker('cases', hidden.value, function (sec, sub) {
                if (sec === 'materials') { state.pendingSubject = sub; location.hash = '#/add'; return; }
                hidden.value = sub;
                if (val) val.textContent = sub;
            });
        });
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
            var fb = document.getElementById('a-file-btn');
            if (fb) fb.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg> بدّل الملف';
            hint.textContent = f.name + ' · ' + fmtSize(f.size);
            var kind = guessKind(f);
            if (kindEl) kindEl.value = kind;
            if (window.MDAI && !MDAI.supported(f) && (kind === 'audio' || kind === 'video' || kind === 'slides')) {
                hint.textContent += ' — دا تسجيل، بيتحفظ عشان تسمعه جوّا التطبيق.';
            } else {
                hint.textContent += ' — بنقرا النص على جهازك.';
            var wrap = document.getElementById('a-pdf-wrap');
            var isPptx = /\.pptx$/i.test(f.name);
            if (wrap) wrap.hidden = !isPptx;
            if (isPptx) hint.textContent = f.name + ' · ' + fmtSize(f.size) + ' — دا بوربوينت. لو معاك نسخة PDF من نفس السلايدات حطها تحت، عشان الجداول والرسومات تنزل زي ما هي.';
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
        // المستندات بتتقرا على الجهاز وما بتترفعش؛ الصوت والفيديو بس بيتحفظوا عشان يشتغلوا جوّا التطبيق.
        var keep = false;

        function fail(msg) {
            err.hidden = false;
            err.textContent = msg;
            if (btn) btn.disabled = false;
            if (progress) progress.textContent = '';
        }

        err.hidden = true;
        if (!file) return fail('اختار الملف الأول.');
        if (!title) return fail('اكتب عنوان المحاضرة.');

        var ext = (file.name.match(/\.([a-z0-9]+)$/i) || [null, 'pdf'])[1].toLowerCase();
        var kind = guessKind(file);
        var storeMedia = (kind === 'audio' || kind === 'video');
        var readable = !!(window.MDAI && MDAI.supported(file));
        var limit = (CFG.MAX_UPLOAD_MB || 50) * 1024 * 1024;

        if (!readable && !storeMedia) {
            return fail('الملف دا (' + ext + ') ما نقدر نطلع منه نص. حوّله PDF أو صورة وارفع تاني.');
        }
        if (storeMedia && file.size > limit) {
            return fail('الملف أكبر من ' + (CFG.MAX_UPLOAD_MB || 50) + ' م.ب. اضغط التسجيل أو قصّه وارفع تاني.');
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
                            String(pairErr.message || '') + ' نكمل بالسلايدات لوحدها؟ النص والبحث بيشتغلوا، بس الجداول والرسومات ما بتظهر.',
                            'كمّل بالسلايدات', false);
                        if (!goOn) { btn.disabled = false; progress.textContent = ''; return; }
                        res = await MDAI.run(file, { keepOriginal: keep, onProgress: onProg });
                    }
                } else {
                    res = await MDAI.run(file, { keepOriginal: keep, onProgress: onProg });
                }
                var anyVisual = res.pages.some(function (p) { return !!p.visual; });
                if (!res.textChars && !anyVisual) {
                    return fail('ما قدرنا نطلع أي نص من الملف دا. جرّب نسخة أوضح أو PDF.');
                }

                progress.textContent = 'بنحفظ الطلب…';
            }

            progress.textContent = 'بنحفظ الطلب…';
            var path = storeMedia ? api.user.id + '/' + uid() + '.' + ext : '';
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
                original_bytes: storeMedia ? file.size : 0,
                keep_original: storeMedia,
                status: 'pending',
                text_status: res ? res.status : 'none',
                text_pages: textPageCount,
                text_chars: res ? res.textChars : 0,
                text_bytes: res ? res.textBytes : 0,
                visual_pages: 0,
                visual_bytes: 0
            });

            if (res) {
                /* النص بس: مفيش صور صفحات خلاص */
                progress.textContent = 'بنحفظ النص…';
                await api.savePages(lecture.id, res.pages.map(function (p) {
                    return {
                        page_no: p.no,
                        text: p.text || '',
                        text_norm: window.MDCore ? MDCore.normSearch(p.text || '') : '',
                        source: p.source,
                        ocr_conf: p.conf,
                        visual_path: null
                    };
                }));
            }

            if (storeMedia) {
                progress.textContent = 'بنرفع التسجيل…';
                await api.upload(path, file, function (p) {
                    progress.textContent = 'بنرفع التسجيل… ' + Math.round(p * 100) + '%';
                });
            }

            progress.textContent = '';
            var summary = res
                ? (arNum(res.pages.length) + ' صفحة · نص ' + fmtSize(res.textBytes) + (res.visualBytes ? ' · صور ' + fmtSize(res.visualBytes) : ''))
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
        var isMedia = lecture.kind === 'audio' || lecture.kind === 'video';
        var pageCount = Number(lecture.text_pages) || 0;
        var visualCount = Number(lecture.visual_pages) || 0;
        // محاضرة صفحاتها صور بس (بدون نص مستخرج) لازم تفتح برضه
        var hasT = pageCount > 0 || visualCount > 0;
        var hasOriginal = !!lecture.storage_path;
        var html = '<h3 id="sheet-title">' + esc(lecture.title) + '</h3>' +
            '<p class="meta">' + esc(subjectFull(lecture.subject)) + '</p>' +
            '<dl class="kv">' +
            (doctorName(lecture) ? '<dt>الدكتور</dt><dd>' + esc(doctorName(lecture)) + '</dd>' : '') +
            '<dt>التاريخ</dt><dd>' + esc(fmtDate(lecture.lecture_date)) + '</dd>' +
            '<dt>النوع</dt><dd>' + t.label + '</dd>' +
            (hasT ? '<dt>النص</dt><dd>' +
                (pageCount ? arNum(pageCount) + ' صفحة · ' + esc(fmtSize(Number(lecture.text_bytes) || 0)) : '') +
                (visualCount ? (pageCount ? ' · ' : '') + arNum(visualCount) + ' صورة' : '') + '</dd>' : '') +
            '<dt>مرات الفتح</dt><dd>' + viewsBadge(lecture) + '</dd>' +
            (lecture.duration_seconds ? '<dt>المدة</dt><dd>' + esc(fmtDur(lecture.duration_seconds)) + '</dd>' : '') +
            (uploaderHidden(lecture) ? '' : '<dt>أضافها</dt><dd>' + esc(state.profiles[lecture.submitted_by] || 'عضو') + '</dd>') +
            '</dl>' +
            '<div id="sheet-media"></div>' +
            '<div class="btn-row">' +
            (hasT ? '<button class="btn primary" data-read="' + esc(lecture.id) + '">اقرأ المحاضرة</button>' : '') +
            (isMedia && hasOriginal ? '<button class="btn' + (hasT ? '' : ' primary') + '" data-preview="' + esc(lecture.id) + '">شغّل</button>' : '') +
            '</div>' +
            '<p class="hint">' + (mode === 'review'
                ? 'دا المحتوى زي ما بيظهر للناس بعد الموافقة. اقراه قبل ما تعتمد.'
                : 'أول ما تفتحها بتتحفظ على جهازك، وتفتح بعدها بدون إنترنت.') + '</p>';

        if (mode === 'review') {
            var subOpts = subjectsOf().map(function (s) {
                return '<option value="' + esc(s.name) + '"' + (s.name === lecture.subject ? ' selected' : '') + '>' + esc(s.name) + '</option>';
            }).join('');
            html += '<hr class="rule">' +
                '<div class="field"><label for="ed-title">العنوان</label><input id="ed-title" value="' + esc(lecture.title) + '"></div>' +
                '<div class="field"><label for="ed-doctor">الدكتور (اختياري)</label><input id="ed-doctor" value="' + esc(lecture.doctor) + '"></div>' +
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

    /* ---------- لوحة المشرف: ضغطة طويلة على المحاضرة ---------- */

    var suppressRowClick = 0;

    function showSheetHtml(html) {
        sheetBody.innerHTML = html;
        sheet.hidden = false;
        sheet.classList.remove('open');
        requestAnimationFrame(function () { sheet.classList.add('open'); });
        document.body.style.overflow = 'hidden';
    }

    function openAdminSheet(lecture) {
        var hidden = !!lecture.hidden;
        showSheetHtml('<h3 id="sheet-title">' + esc(lecture.title) + '</h3>' +
            '<p class="meta">' + esc(subjectFull(lecture.subject)) + ' · ' +
            (hidden ? 'مخفية عن الأعضاء' : 'ظاهرة للأعضاء') + '</p>' +
            '<div class="btn-row">' +
            '<button class="btn" data-hide="' + esc(lecture.id) + '">' + (hidden ? 'إظهار' : 'إخفاء') + '</button>' +
            '<button class="btn danger" data-del="' + esc(lecture.id) + '">حذف</button>' +
            '</div>' +
            '<p class="hint">الإخفاء بيشيلها من قوايم الأعضاء وكل حاجة فيها بتفضل محفوظة. الحذف بيشيلها خلاص من عند الكل.</p>');
    }

    function confirmDelete(lecture) {
        showSheetHtml('<h3 id="sheet-title">حذف محاضرة ' + esc(lecture.title) + '؟</h3>' +
            '<p class="meta">بتتشال خلاص لكل الأعضاء، وما في رجعة.</p>' +
            '<div class="btn-row">' +
            '<button class="btn" data-del-no="1">لا</button>' +
            '<button class="btn danger" data-del-yes="' + esc(lecture.id) + '">نعم احذف</button>' +
            '</div>');
    }

    async function toggleHidden(lecture) {
        var want = !lecture.hidden;
        try {
            await api.setHidden(lecture.id, want);
            lecture.hidden = want;
            closeSheet();
            render();
            toast(want ? 'اتخفت. الأعضاء ما بيشوفوها.' : 'رجعت تظهر للأعضاء.');
        } catch (e) {
            toast(e.message || 'ما قدرنا نغيّرها');
        }
    }

    async function deleteLectureNow(lecture) {
        var btn = document.querySelector('[data-del-yes]');
        if (btn) { btn.disabled = true; btn.textContent = 'بنحذف…'; }
        try {
            await api.deleteLecture(lecture.id);
            state.lectures = state.lectures.filter(function (l) { return l.id !== lecture.id; });
            state.mine = (state.mine || []).filter(function (l) { return l.id !== lecture.id; });
            try { cacheList(state.lectures); } catch (e) { }
            closeSheet();
            render();
            toast('اتحذفت خلاص.');
        } catch (e) {
            if (btn) { btn.disabled = false; btn.textContent = 'نعم احذف'; }
            toast(e.message || 'ما قدرنا نحذفها');
        }
    }

    // الضغطة الطويلة: للمشرف بس، وما بتفتحش المحاضرة
    (function adminLongPress() {
        var timer = null, sx = 0, sy = 0, el = null;
        function stop() { if (timer) { clearTimeout(timer); timer = null; } el = null; }
        document.addEventListener('pointerdown', function (ev) {
            if (!api.isAdmin) return;
            var row = ev.target && ev.target.closest ? ev.target.closest('[data-lecture]') : null;
            if (!row) return;
            el = row; sx = ev.clientX; sy = ev.clientY;
            if (timer) clearTimeout(timer);
            timer = setTimeout(function () {
                timer = null;
                suppressRowClick = Date.now() + 1000;
                var l = findLecture(el ? el.getAttribute('data-lecture') : '');
                if (l) {
                    try { if (navigator.vibrate) navigator.vibrate(14); } catch (e) { }
                    openAdminSheet(l);
                }
            }, 520);
        }, { passive: true });
        document.addEventListener('pointermove', function (ev) {
            if (!timer) return;
            if (Math.abs(ev.clientX - sx) > 12 || Math.abs(ev.clientY - sy) > 12) stop();
        }, { passive: true });
        document.addEventListener('pointerup', stop, { passive: true });
        document.addEventListener('pointercancel', stop, { passive: true });
        document.addEventListener('scroll', stop, true);
        document.addEventListener('contextmenu', function (ev) {
            if (api.isAdmin && ev.target && ev.target.closest && ev.target.closest('[data-lecture]')) ev.preventDefault();
        });
    })();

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

    /* النص كله من الملف نفسه — مفيش OCR ومفيش تنبيهات قراءة آلية */
    function textStatusNote() { return ''; }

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

    function textBody(p) {
        var lines = String(p.text || '').split('\n').filter(function (l) {
            return l.trim() && !PAGE_NO_RE.test(l);   // «Page 1 of 5» مش نص المحاضرة
        });
        if (!lines.length) return '<p class="muted small">ما في نص في الصفحة دي.</p>';
        return lines.map(function (line, i) {
            var rtl = /[\u0600-\u06FF]/.test(line);
            var isH = looksHeading(line, lines[i + 1], lines[i - 1]);
            return '<p dir="' + (rtl ? 'rtl' : 'ltr') + '"' + (isH ? ' class="h"' : '') + '>' + esc(line) + '</p>';
        }).join('');
    }

    // إعادة ترقيم الكروت بعد ما يتشال كارت، عشان الإجمالي يفضل صح
    function retotal(root) {
        var cards = root.querySelectorAll('.pg[data-page]');
        for (var i = 0; i < cards.length; i++) {
            var sp = cards[i].querySelector('.pg-head span');
            if (sp) sp.innerHTML = 'صفحة <b class="pgn">' + cards[i].getAttribute('data-page') + '</b> من ' + cards.length;
        }
    }

    function pageBlock(p, total) {
        var head = '<div class="pg-head"><span>صفحة <b class="pgn">' + p.no + '</b>' + (total ? ' من ' + total : '') + '</span></div>';
        // السلايد نفسه هو الصفحة: بنعرض صورتها، والنص المستخرج بيبقى تحتها للبحث والأسئلة
        if (p.visual) {
            var under = String(p.text || '').trim()
                ? '<details class="pg-txt"><summary>نص الصفحة</summary><div class="pg-text" dir="ltr">' + textBody(p) + '</div></details>'
                : '';
            return '<section class="pg pg-media" data-page="' + p.no + '">' + head +
                '<div class="pg-visual" data-visual="' + p.no + '"><div class="ph">بتتحمّل…</div></div>' + under + '</section>';
        }
        return '<section class="pg" data-page="' + p.no + '">' + head + '<div class="pg-text">' + textBody(p) + '</div></section>';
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

    // أسئلة المحاضرة: مكتوبة ومراجعة، إنجليزي بالكامل، وكل واحدة مربوطة بصفحتها
    function questionsBlock(qs) {
        if (!qs || !qs.length) return '';
        return '<section class="pg qs"><div class="pg-head"><span>Exam questions</span><span class="chip">' +
            arNum(qs.length) + ' سؤال</span></div>' +
            qs.map(function (x, i) {
                var opts = '';
                var list = x.options && x.options.list;
                if (list && list.length) {
                    opts = '<ol class="q-opts" type="A" dir="ltr">' + list.map(function (o, j) {
                        var ok = x.options.correct === j ? ' class="ok"' : '';
                        return '<li' + ok + '>' + esc(o) + '</li>';
                    }).join('') + '</ol>';
                }
                return '<details class="q" data-q="' + i + '"><summary><span class="qn">' + arNum(i + 1) + '</span>' +
                    '<span class="qtext" dir="ltr">' + esc(x.question) + '</span></summary>' +
                    '<div class="qa">' + opts + '<p class="qans" dir="ltr">' + esc(x.answer) + '</p>' +
                    '<button type="button" class="q-page" data-goto="' + x.page_no + '">صفحة ' + x.page_no + '</button>' +
                    '</div></details>';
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

    var readerLecture = null, readerTimer = null, readerHistory = false;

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
        // بنحطّ علامة في الهيستوري عشان زر الرجوع في التلفون يقفل القارئ بدل ما يطلع من التطبيق
        if (!readerHistory) {
            try { history.pushState({ mdReader: lecture.id }, '', location.href); readerHistory = true; } catch (e) { }
        }
        readerLecture = lecture;
        var resume = (pageNo || offset) ? null : recentFor(lecture.id);
        if (resume && !pageNo) { pageNo = resume.page; offset = resume.offset; }
        document.getElementById('reader-title').textContent = lecture.title;
        document.getElementById('reader-sub').textContent = [subjectFull(lecture.subject), doctorName(lecture)].filter(Boolean).join(' · ');
        var body = document.getElementById('reader-body');
        body.innerHTML = '<p class="hint">بنحمّل النص…</p>';
        var pages;
        try {
            pages = await getPages(lecture);
        } catch (e) {
            var off = (typeof navigator !== 'undefined' && navigator.onLine === false);
            body.innerHTML = off
                ? '<div class="empty"><b>المحاضرة دي ما محفوظة على جهازك</b>وصّل النت مرة واحدة وافتحها، وبعدها بتفتح بدون إنترنت. المحاضرات اللي عليها علامة ✓ محفوظة وجاهزة.</div>'
                : '<div class="empty"><b>ما قدرنا نجيب النص</b>' + esc(e.message || 'الشبكة قطعت') + '</div>';
            return;
        }
        if (!pages.length) {
            body.innerHTML = '<div class="empty"><b>المحاضرة دي ما فيها صفحات</b>' +
                'الملف الأصلي ما فيه نص ولا صور. كلّم المشرف يرفع الملف تاني.</div>';
            return;
        }
        var shown = pages.filter(function (pg) { return pg.visual || String(pg.text || '').trim().length > 0; });
        var qs = [];
        try { qs = await api.getQuestions(lecture.id) || []; } catch (e) { qs = []; }
        body.innerHTML = shown.map(function (pg) { return pageBlock(pg, shown.length); }).join('') + questionsBlock(qs);
        lazyVisuals(lecture, body, pages, shown.length);
        prefetchVisuals(lecture, pages);
        body.scrollTop = 0;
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

    function lazyVisuals(lecture, root, pages, total) {
        var figs = root.querySelectorAll('[data-visual]');
        if (!figs.length) return;
        var byNo = {};
        pages.forEach(function (p) { byNo[p.no] = p; });
        function fill(fig) {
            if (fig.getAttribute('data-done')) return;
            fig.setAttribute('data-done', '1');
            var no = Number(fig.getAttribute('data-visual'));
            getVisual(lecture, byNo[no]).then(function (blob) {
                if (!blob) {
                    // الصورة ما جات: بنعرض نص الصفحة لو موجود، وإلا بنشيل الكارت خالص
                    var pg = byNo[no] || {};
                    var card = fig.closest ? fig.closest('.pg') : null;
                    var txt = String(pg.text || '').trim();
                    if (txt) {
                        fig.innerHTML = '<div class="pg-text">' + textBody(pg) + '</div>';
                        fig.removeAttribute('data-visual');
                    } else if (card && card.parentNode) {
                        card.parentNode.removeChild(card);
                        retotal(root);
                    } else {
                        fig.innerHTML = '';
                    }
                    return;
                }
                var url = URL.createObjectURL(blob);
                readerUrls.push(url);
                fig.innerHTML = '<img alt="صفحة ' + no + '" src="' + url + '">';
                var im = fig.querySelector('img');
                if (im) im.addEventListener('click', function () { openLightbox(url, no, total); });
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

    // عرض الصفحة بحجم أكبر: تدفّ عليها بره تختفي
    function openLightbox(url, no, total) {
        var ov = document.getElementById('md-lightbox');
        if (!ov) {
            ov = document.createElement('div');
            ov.id = 'md-lightbox';
            ov.className = 'lightbox';
            ov.innerHTML = '<img alt=""><div class="lb-cap"><span>صفحة <b class="pgn"></b></span></div>' +
                '<span class="lb-hint">دوس في أي مكان ترجع</span>';
            ov.addEventListener('click', function () { ov.classList.remove('on'); });
            document.body.appendChild(ov);
        }
        var im = ov.querySelector('img');
        im.src = url;
        im.alt = 'صفحة ' + no;
        var cap = ov.querySelector('.lb-cap span');
        cap.innerHTML = 'صفحة <b class="pgn">' + no + '</b>' + (total ? ' من ' + total : '');
        ov.classList.add('on');
    }

    function closeReader(fromHistory) {
        var el = document.getElementById('reader');
        if (!el) return;
        rememberHere();
        readerLecture = null;
        if (readerHistory) {
            readerHistory = false;
            if (!fromHistory) { try { history.back(); } catch (e) { } }
        }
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
            if (!hasText(l)) continue;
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
            toast('اتنشرت ✓ بقيت ظاهرة للكل');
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
            err.textContent = 'اكتب سبب الرفض، عشان اللي رفعها يعرف يعمل شنو.';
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

        if (target.closest('[data-forgot]')) {
            state.authMode = 'forgot';
            state.authError = '';
            state.authNotice = '';
            render();
            var fe = document.getElementById('f-reset-email');
            if (fe) fe.focus();
            return;
        }

        if (target.closest('[data-back-login]')) {
            state.authMode = 'login';
            state.authError = '';
            state.authNotice = '';
            render();
            return;
        }

        if (target.closest('[data-send-reset]')) { sendResetLink(target.closest('[data-send-reset]')); return; }
        if (target.closest('[data-save-newpass]')) { saveNewPassword(); return; }

        if (target.closest('[data-pw-eye]')) {
            var eye = target.closest('[data-pw-eye]');
            var passEl = document.getElementById('f-pass');
            if (passEl) {
                var show = passEl.type === 'password';
                passEl.type = show ? 'text' : 'password';
                eye.setAttribute('aria-pressed', show ? 'true' : 'false');
                eye.setAttribute('aria-label', show ? 'إخفاء كلمة السر' : 'إظهار كلمة السر');
                eye.classList.toggle('on', show);
                eye.innerHTML = show ? EYE_OFF : EYE_ON;
            }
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
                if (api.isSignedIn && !displayNameOk(myDisplayName())) {
                    location.hash = '#/name';
                    render();
                    return;
                }
                if (state.authMode === 'signup' && api.isSignedIn) {
                    // شاشة الإشعارات مرة واحدة بس، بعد التسجيل مباشرة
                    if (!pushPromptDone()) {
                        markPushPromptDone();
                        state.justSignedUp = true;
                        location.hash = '#/notify';
                        render();
                        return;
                    }
                    if (!(api.user.profile && api.user.profile.username)) {
                        location.hash = '#/account';
                        toast('حسابك جاهز. اختار اسم مستخدم تقدر تدخل بيه بعدين.');
                    }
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

        var favEl = target.closest('[data-fav]');
        if (favEl) {
            ev.stopPropagation();
            toggleFav(favEl.getAttribute('data-fav'));
            return;
        }

        if (target.closest('[data-about]')) { openAbout(); return; }

        var goBtn = target.closest('[data-goto]');
        if (goBtn) {
            var rb = document.getElementById('reader-body');
            var tgt = rb && rb.querySelector('.pg[data-page="' + goBtn.getAttribute('data-goto') + '"]');
            if (tgt) {
                var bt = rb.getBoundingClientRect().top;
                rb.scrollTop = Math.max(0, tgt.getBoundingClientRect().top - bt + rb.scrollTop - 8);
                tgt.classList.add('flash');
                setTimeout(function () { tgt.classList.remove('flash'); }, 1400);
            }
            return;
        }

        var hideBtn = target.closest('[data-hide]');
        if (hideBtn) {
            var lecH = findLecture(hideBtn.getAttribute('data-hide'));
            if (lecH) toggleHidden(lecH);
            return;
        }

        var delBtn = target.closest('[data-del]');
        if (delBtn) {
            var lecD = findLecture(delBtn.getAttribute('data-del'));
            if (lecD) confirmDelete(lecD);
            return;
        }

        if (target.closest('[data-del-no]')) { closeSheet(); return; }

        var delYes = target.closest('[data-del-yes]');
        if (delYes) {
            var lecY = findLecture(delYes.getAttribute('data-del-yes'));
            if (lecY) deleteLectureNow(lecY);
            return;
        }

        var rowEl = target.closest('[data-lecture]');
        if (rowEl) {
            // الضغطة الطويلة فتحت لوحة المشرف: ما نفتحش المحاضرة بعدها
            if (Date.now() < suppressRowClick) { suppressRowClick = 0; return; }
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

        if (target.closest('[data-save-case]')) { saveCase(); return; }
        if (target.closest('[data-save-username]')) { saveUsername(); return; }
        if (target.closest('[data-save-password]')) { savePassword(); return; }
        if (target.closest('[data-push-steps]')) { showPushSteps(); return; }
        if (target.closest('[data-push-toggle]')) {
            if (target.closest('[data-push-toggle]').getAttribute('data-push-toggle') === 'off') disablePush();
            else enablePush();
            return;
        }
        if (target.closest('[data-send-broadcast]')) { sendBroadcast(); return; }
        var dismiss = target.closest('[data-bcast-dismiss]');
        if (dismiss) {
            try { localStorage.setItem('mt.bcast.' + dismiss.getAttribute('data-bcast-dismiss'), '1'); } catch (e) { /* بنكمل */ }
            render();
            return;
        }
        if (target.closest('[data-save-display-name]')) { saveDisplayName(); return; }

        if (target.closest('[data-install]')) { promptInstall(); return; }

        if (target.closest('[data-fab-add]')) {
            /* v72 — جوّه قسم Cases & Problems الزر بيفتح «أضف حالة» بالمادة محدّدة */
            var fp = parseRoute();
            if (fp[0] === 'cases') {
                var cs = fp[1] || encodeURIComponent((CFG.SUBJECTS && CFG.SUBJECTS[0] ? CFG.SUBJECTS[0].name : ''));
                location.hash = '#/case-new/' + cs;
            } else {
                location.hash = '#/add';
            }
            return;
        }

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
                toast('المحاضرة دي ما متاحة هسع.');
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

    window.addEventListener('popstate', function () {
        if (!readerHistory) return;
        readerHistory = false;
        closeReader(true);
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

    async function sendResetLink(btn) {
        var el = document.getElementById('f-reset-email');
        var email = el ? String(el.value || '').trim() : '';
        state.authError = '';
        if (!email || email.indexOf('@') === -1) {
            state.resetEmail = email;
            state.authError = 'اكتب البريد كامل، مثلاً name@example.com.';
            render();
            return;
        }
        state.resetEmail = email;
        if (btn) { btn.disabled = true; btn.textContent = 'بنبعت…'; }
        try {
            await api.requestReset(email);
            state.authMode = 'forgot-sent';
            render();
        } catch (e) {
            var msg = String((e && e.message) || '');
            if ((e && e.status === 429) || /rate|too many/i.test(msg)) {
                msg = 'الخادم ما بيقدر يبعت رسائل كتير في الساعة. جرّب بعد شوية أو كلّم مشرف المكتبة.';
            } else if (/authorized/i.test(msg)) {
                msg = 'الخادم لسع ما مرخّص يبعت لدا البريد. كلّم مشرف المكتبة.';
            }
            state.authError = msg || 'ما قدرنا نبعت الرابط. جرّب تاني.';
            render();
        }
    }

    /* رابط الاستعادة بيرجّع بتوكنات في آخر العنوان. بنفتح بيها جلسة
       وبعدين نوديهو على شاشة كلمة السر الجديدة. */
    async function handleRecoveryLink() {
        var got = api.readAuthFragment();
        if (!got) return;
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ما مشكلة */ }
        if (got.error) {
            state.authMode = 'forgot';
            state.authError = 'الرابط دا انتهى أو اتستخدم قبل دا. اطلب رابط جديد.';
            return;
        }
        try {
            await api.adoptSession(got);
            state.recoveryActive = true;
            state.authMode = 'login';
            state.authError = '';
            location.hash = '#/reset';
        } catch (e) {
            state.authMode = 'forgot';
            state.authError = 'الرابط دا ما نفع. اطلب رابط جديد.';
        }
    }

    /* ------------------------- السحب للتحديث (v88) ------------------------- */
    function ptrEl() { return document.getElementById('ptr'); }
    /* المؤشر بيتحط تحت الهيدر عشان ما يغطّي شريط البحث */
    function ptrBase() {
        var hdr = document.getElementById('top');
        if (!hdr || hdr.hidden) return 8;
        var r = hdr.getBoundingClientRect();
        return Math.max(8, Math.round(r.bottom) + 6);
    }
    function ptrPlace(extra) {
        var el = ptrEl();
        if (el) el.style.transform = 'translate(-50%,' + (ptrBase() + (extra || 0)) + 'px)';
    }
    function ptrLabel(t) { var l = document.getElementById('ptr-label'); if (l) l.textContent = t; }

    /* الصفحات اللي فيها قوائم: الرئيسية، المواد، مادة، المفضلة، طلباتي */
    function ptrAllowed() {
        var parts = parseRoute();
        if (!parts.length) return true;
        return ['browse', 's', 'favorites', 'mine'].indexOf(parts[0]) !== -1;
    }

    var ptrBusy = false;

    async function pullRefresh() {
        if (ptrBusy) return;
        ptrBusy = true;
        var el = ptrEl();
        if (el) { el.classList.add('on', 'busy'); ptrPlace(0); }
        ptrLabel('بنحدّث…');
        var started = Date.now();
        try {
            var list = (await api.listApproved()) || [];   /* طلب واحد: قائمة المحاضرات */
            state.lectures = list;
            cacheList(list);
            if (!parseRoute().length) {                    /* الرئيسية: عدّاد الحالات كمان */
                try { state.cases = (await api.listCases()) || []; } catch (e) { }
            }
            render();
            ptrLabel('اتحدّث');
        } catch (e) {
            ptrLabel('ما قدرنا نحدّث');
            toast('ما قدرنا نحدّث. جرّب تاني.');
        }
        var left = Math.max(0, 650 - (Date.now() - started));
        setTimeout(function () {
            if (el) { el.classList.remove('on', 'busy'); el.style.transform = ''; }
            ptrLabel('اسحب للتحديث');
            ptrBusy = false;
        }, left);
    }

    function setupPullRefresh() {
        var startY = 0, pulling = false, armed = false;
        function atTop() {
            return (window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0) <= 0;
        }
        function hide() {
            var el = ptrEl();
            if (el && !ptrBusy) { el.classList.remove('on'); el.style.transform = ''; }
        }
        document.addEventListener('touchstart', function (e) {
            if (ptrBusy || e.touches.length !== 1) return;
            if (!api.isSignedIn || !ptrAllowed() || !atTop()) return;
            var readerEl = document.getElementById('reader');
            if (readerEl && !readerEl.hidden) return;
            if (sheet && !sheet.hidden) return;
            startY = e.touches[0].clientY;
            pulling = true; armed = false;
        }, { passive: true });

        document.addEventListener('touchmove', function (e) {
            if (!pulling) return;
            var dy = e.touches[0].clientY - startY;
            if (dy <= 0 || !atTop()) { pulling = false; hide(); return; }
            e.preventDefault();                    /* بنمسك السحب بس وقت السحب من فوق، التمرير العادي ما بيتأثرش */
            var el = ptrEl();
            var h = Math.min(dy * 0.55, 74);
            if (el) {
                el.classList.add('on');
                ptrPlace(h);
            }
            armed = dy > 72;
            ptrLabel(armed ? 'سيب عشان تحدّث' : 'اسحب للتحديث');
        }, { passive: false });

        document.addEventListener('touchend', function () {
            if (!pulling) return;
            pulling = false;
            if (armed) { armed = false; pullRefresh(); }
            else { hide(); ptrLabel('اسحب للتحديث'); }
        }, { passive: true });

        document.addEventListener('touchcancel', function () {
            pulling = false; armed = false; hide(); ptrLabel('اسحب للتحديث');
        }, { passive: true });
    }

    async function boot() {
        detectEdgeToEdge();
        updateNet();
        if (api.mode === 'unconfigured') { render(); return; }
        await handleRecoveryLink();
        if (api.isSignedIn) {
            try { await api.loadProfile(); } catch (e) { /* نكمّل بالبيانات اللي معانا */ }
            await loadAll();
        }
        await refreshSavedText();
        render();
        setupPullRefresh();
        flushViews();
        hideSplash();
        if ('serviceWorker' in navigator) {
            // التحديث بيتشاف من الشبكة مباشرة (updateViaCache: none)، ولو العامل
            // الجديد مسك الصفحة بنعيد التحميل مرة واحدة عشان النسخة القديمة تمشي.
            var hadController = !!navigator.serviceWorker.controller;
            var bootAt = Date.now();
            var reloading = false;
            navigator.serviceWorker.addEventListener('controllerchange', function () {
                if (reloading || !hadController) return;
                if (Date.now() - bootAt > 20000) return;
                var readerEl = document.getElementById('reader');
                if (!sheet.hidden || (readerEl && !readerEl.hidden)) return;
                reloading = true;
                location.reload();
            });
            navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
                try { reg.update(); } catch (e) { /* بنكمل */ }
            }).catch(function () { /* بدون أوفلاين */ });
        }
    }

    boot();
})();
