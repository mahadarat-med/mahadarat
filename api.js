/* طبقة الاتصال بالخادم.
   بتشتغل مع Supabase مباشرة (REST + Auth + Storage)، وبنفس الشكل مع
   سيرفر العرض المحلي في مجلد demo/ — عشان اللي بيجرّب يشوف نفس التطبيق
   بنفس المسارات بدون أي حساب. */

var api = (function () {
    'use strict';

    var cfg = window.APP_CONFIG || {};
    var SESSION_KEY = 'mt.session.v1';

    var base = '';
    var mode = 'unconfigured';

    if (cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY) {
        base = String(cfg.SUPABASE_URL).replace(/\/+$/, '');
        mode = 'supabase';
    } else if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
        base = '';
        mode = 'demo';
    }

    var session = null;
    try {
        session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    } catch (e) {
        session = null;
    }

    function saveSession(next) {
        session = next;
        if (next) expired = false;
        try {
            if (next) localStorage.setItem(SESSION_KEY, JSON.stringify(next));
            else localStorage.removeItem(SESSION_KEY);
        } catch (e) { /* التخزين مقفول */ }
    }

    function apiKey() {
        return mode === 'supabase' ? cfg.SUPABASE_ANON_KEY : 'demo';
    }

    function headers(extra) {
        var h = { apikey: apiKey() };
        if (session && session.access_token) h.Authorization = 'Bearer ' + session.access_token;
        if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
        return h;
    }

    async function refresh() {
        if (!session || !session.refresh_token) return false;
        var res = await fetch(base + '/auth/v1/token?grant_type=refresh_token', {
            method: 'POST',
            headers: { apikey: apiKey(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: session.refresh_token })
        });
        if (!res.ok) return false;
        var data = await res.json();
        saveSession({
            access_token: data.access_token,
            refresh_token: data.refresh_token || session.refresh_token,
            user: data.user || session.user
        });
        return true;
    }

    // الجلسة خلصت (التوكن انتهى وتجديده فشل): بنمسحها على طول عشان الواجهة
    // ترجّع شاشة الدخول، بدل ما تفضل شايفة المستخدم داخل وتعرض قائمة قديمة.
    var expiredHandler = null;
    var expired = false;
    function endSession() {
        expired = true;
        saveSession(null);
        try { if (expiredHandler) expiredHandler(); } catch (e) { /* بنكمل */ }
    }

    async function request(path, options, retry) {
        var opts = options || {};
        var res = await fetch(base + path, {
            method: opts.method || 'GET',
            headers: headers(opts.headers),
            body: opts.body
        });
        var authFailed = false;
        if (res.status === 401 && !retry && session) {
            var ok = false;
            try { ok = await refresh(); } catch (e) { ok = false; }
            if (ok) return request(path, options, true);
            authFailed = true;
            if (!opts.keepSession) endSession();
        }
        if (!res.ok) {
            var text = await res.text();
            var message = text;
            try {
                var parsed = JSON.parse(text);
                message = parsed.message || parsed.error_description || parsed.msg || parsed.error || text;
            } catch (e) { /* نص عادي */ }
            var err = new Error(message || ('خطأ ' + res.status));
            err.status = res.status;
            if (authFailed) err.auth = true;
            throw err;
        }
        if (res.status === 204) return null;
        var body = await res.text();
        return body ? JSON.parse(body) : null;
    }

    function userFromSession(data) {
        if (!data) return null;
        if (data.user) return data.user;
        if (data.id) return data;
        return null;
    }

    return {
        mode: mode,
        faculty: cfg.FACULTY_NAME || 'كلية الطب',
        bucket: cfg.BUCKET || 'lectures',

        get session() { return session; },
        get user() { return session && session.user ? session.user : null; },
        get isSignedIn() { return !!(session && session.access_token && session.user); },
        set onExpired(fn) { expiredHandler = fn; },
        get isExpired() { return !!expired; },
        get isAdmin() {
            var u = this.user;
            if (!u) return false;
            if (u.role === 'admin') return true;
            return !!(u.profile && u.profile.role === 'admin');
        },

        /* بنك الأسئلة: بيرجّع اللي مسموح ليك تشوفه — المنشور، وبتاعك،
           وللمشرف كل حاجة عشان يراجع قبل النشر. */
        // ===== الإعلانات (v152) =====
        async ads(all) {
            var q = all ? '/rest/v1/ads?select=*&order=created_at.desc'
                        : '/rest/v1/ads?select=*&active=eq.true&order=created_at.desc';
            var rows = await request(q);
            return Array.isArray(rows) ? rows : [];
        },
        adPublicUrl(path) {
            if (!path) return '';
            return base + '/storage/v1/object/public/ads/' + path;
        },
        adSave(row) {
            return request('/rest/v1/ads', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
                body: JSON.stringify(row)
            });
        },
        adUpdate(id, patch) {
            return request('/rest/v1/ads?id=eq.' + encodeURIComponent(id), {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
                body: JSON.stringify(patch)
            });
        },
        adDelete(id) {
            return request('/rest/v1/ads?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
        },
        adUpload(file) {
            var uid = (api.user && api.user.id) || 'anon';
            var ext = (file.name || '').split('.').pop().toLowerCase();
            if (!ext || ext.length > 5) ext = 'jpg';
            var path = uid + '/ad-' + Date.now() + '.' + ext;
            return new Promise(function (resolve, reject) {
                var xhr = new XMLHttpRequest();
                xhr.open('POST', base + '/storage/v1/object/ads/' + path);
                var h = headers({ 'Content-Type': file.type || 'application/octet-stream' });
                Object.keys(h).forEach(function (k) { xhr.setRequestHeader(k, h[k]); });
                xhr.onload = function () {
                    if (xhr.status >= 200 && xhr.status < 300) resolve(path);
                    else reject(new Error('الرفع فشل (' + xhr.status + ')'));
                };
                xhr.onerror = function () { reject(new Error('الرفع فشل: الشبكة قطعت')); };
                xhr.send(file);
            });
        },

        async questions() {
            return request('/rest/v1/questions?select=id,subject,topic,question,options,correct_index,explanation,source_title,status,contributor_name,created_at&order=id.asc');
        },

        async signIn(email, password) {
            var data = await request('/auth/v1/token?grant_type=password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: email, password: password })
            });
            var user = userFromSession(data);
            saveSession({
                access_token: data.access_token,
                refresh_token: data.refresh_token,
                user: user
            });
            return user;
        },

        async signUp(email, password, fullName) {
            var data = await request('/auth/v1/signup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: email, password: password, data: { full_name: fullName } })
            });
            if (data && data.access_token) {
                saveSession({
                    access_token: data.access_token,
                    refresh_token: data.refresh_token,
                    user: userFromSession(data)
                });
                return { signedIn: true, user: userFromSession(data) };
            }
            return { signedIn: false, user: userFromSession(data) };
        },

        async loadProfile() {
            if (!session) return null;
            var rows = await request('/rest/v1/profiles?select=id,full_name,display_name,role,username&id=eq.' + session.user.id);
            var profile = rows && rows[0] ? rows[0] : null;
            if (profile) {
                session.user = Object.assign({}, session.user, { profile: profile });
                saveSession(session);
            }
            return profile;
        },

        async signOut() {
            try { await request('/auth/v1/logout', { method: 'POST', keepSession: true }); } catch (e) { /* بنكمل */ }
            saveSession(null);
        },

        /* تغيير كلمة السر: بنسأل الخادم عن كلمة السر الحالية أول (بجلسة جديدة)،
           وبعدها بنغيّر بالجلسة الجديدة دي. */
        async changePassword(current, next) {
            if (mode !== 'supabase') throw new Error('no_server');
            var email = (session && session.user && session.user.email) || '';
            if (!email) throw new Error('no_email');
            var res = await fetch(base + '/auth/v1/token?grant_type=password', {
                method: 'POST',
                headers: { apikey: apiKey(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: email, password: current })
            });
            if (!res.ok) {
                var bad = new Error('bad_current');
                bad.status = res.status;
                throw bad;
            }
            var data = await res.json();
            var upd = await fetch(base + '/auth/v1/user', {
                method: 'PUT',
                headers: {
                    apikey: apiKey(),
                    Authorization: 'Bearer ' + data.access_token,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ password: next })
            });
            if (!upd.ok) {
                var text = await upd.text();
                var message = text;
                try {
                    var parsed = JSON.parse(text);
                    message = parsed.message || parsed.error_description || parsed.msg || parsed.error || text;
                } catch (e) { /* نص عادي */ }
                var err = new Error(message || ('خطأ ' + upd.status));
                err.status = upd.status;
                throw err;
            }
            var user = userFromSession(data) || (session && session.user);
            if (session && session.user && session.user.profile) user.profile = session.user.profile;
            saveSession({
                access_token: data.access_token,
                refresh_token: data.refresh_token || (session && session.refresh_token),
                user: user
            });
            return true;
        },

        /* ---------------- استعادة كلمة السر ---------------- */

        /* البريد اللي رابط الاستعادة بيرجع عليه. لازم يكون من العناوين المسموحة
           في إعدادات المشروع، عشان كده بنستخدم عنوان التطبيق الرسمي. */
        recoveryRedirect() {
            var here = location.origin + location.pathname;
            if (/^https:\/\/mahadarat-med\.github\.io\//.test(here)) return here;
            if (/^https:\/\/medoria\.pages\.dev\//.test(here)) return here;
            return 'https://mahadarat-med.github.io/mahadarat/';
        },

        /* بنطلب رابط استعادة. الخادم بيرد بنجاح حتى لو البريد ما مسجل —
           عشان ما نكشفش مين عنده حساب. */
        async requestReset(email) {
            if (mode !== 'supabase') throw new Error('no_server');
            await request('/auth/v1/recover', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: email, redirect_to: this.recoveryRedirect() })
            });
            return true;
        },

        /* بنقرا التوكنات اللي رابط الاستعادة بيرجّعها في آخر العنوان.
           ما بنلمس أي حاجة تانية في العنوان. */
        readAuthFragment() {
            var raw = String(location.hash || '').replace(/^#/, '');
            if (!raw || (raw.indexOf('access_token=') === -1 && raw.indexOf('error_description=') === -1)) return null;
            var out = {};
            raw.split('&').forEach(function (pair) {
                var i = pair.indexOf('=');
                if (i < 1) return;
                var k = decodeURIComponent(pair.slice(0, i));
                var v = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
                out[k] = v;
            });
            if (out.error_description || out.error) {
                return { error: out.error_code || out.error || 'link', detail: out.error_description };
            }
            if (!out.access_token) return null;
            return {
                access_token: out.access_token,
                refresh_token: out.refresh_token || null,
                type: out.type || ''
            };
        },

        /* بنفتح جلسة مؤقتة بالتوكن اللي في الرابط. */
        async adoptSession(tokens) {
            saveSession({ access_token: tokens.access_token, refresh_token: tokens.refresh_token, user: null });
            var user = await request('/auth/v1/user');
            saveSession({ access_token: tokens.access_token, refresh_token: tokens.refresh_token, user: user });
            return user;
        },

        /* كلمة سر جديدة بجلسة الاستعادة (بدون كلمة السر القديمة). */
        async setNewPassword(next) {
            if (!session || !session.access_token) throw new Error('no_session');
            var upd = await fetch(base + '/auth/v1/user', {
                method: 'PUT',
                headers: {
                    apikey: apiKey(),
                    Authorization: 'Bearer ' + session.access_token,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ password: next })
            });
            if (!upd.ok) {
                var text = await upd.text();
                var message = text;
                try {
                    var parsed = JSON.parse(text);
                    message = parsed.message || parsed.error_description || parsed.msg || parsed.error || text;
                } catch (e) { /* نص عادي */ }
                var err = new Error(message || ('خطأ ' + upd.status));
                err.status = upd.status;
                throw err;
            }
            return true;
        },

        /* ---------------- الحالات (Cases) ---------------- */

        listCases(subject) {
            var q = '/rest/v1/cases?select=*&status=eq.approved&order=created_at.desc&limit=500';
            if (subject) q += '&subject=eq.' + encodeURIComponent(subject);
            return request(q);
        },

        addCase(item) {
            return request('/rest/v1/cases', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
                body: JSON.stringify({
                    subject: item.subject,
                    section: item.section || null,
                    title: item.title,
                    body: item.body,
                    submitted_by: session.user.id,
                    status: this.isAdmin ? 'approved' : 'pending'
                })
            });
        },

        /* ---------------- المفضلة و«رائج الآن» ---------------- */

        async myFavorites() {
            if (!session) return [];
            var rows = await request('/rest/v1/rpc/my_favorites', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}'
            });
            return Array.isArray(rows) ? rows : [];
        },

        trending(limit) {
            return request('/rest/v1/rpc/trending_lectures', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ p_limit: limit || 8 })
            });
        },

        addFavorite(lectureId) {
            return request('/rest/v1/favorites', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
                body: JSON.stringify({ user_id: session.user.id, lecture_id: lectureId })
            });
        },

        removeFavorite(lectureId) {
            return request('/rest/v1/favorites?lecture_id=eq.' + lectureId, { method: 'DELETE' });
        },

        listApproved() {
            // المشرف بيشوف المحاضرات المخفية كمان (باهتة) عشان يقدر يرجّعها،
            // وأي حد تاني ما بتوصلوش المخفية أصلاً.
            var q = '/rest/v1/lectures?select=*&status=eq.approved&order=lecture_date.desc&limit=2000';
            if (!this.isAdmin) q += '&hidden=eq.false';
            return request(q);
        },

        // إخفاء/إظهار محاضرة: البيانات كلها بتفضل زي ما هي
        setHidden(id, hidden) {
            return this.updateLecture(id, { hidden: !!hidden });
        },

        // حذف نهائي: صفحات المحاضرة بتتشال معاها (cascade)
        deleteLecture(id) {
            return request('/rest/v1/lectures?id=eq.' + id, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
        },

        /* ---------------- إشعارات الهاتف ---------------- */

        savePushSub(sub) {
            return request('/rest/v1/push_subs?on_conflict=endpoint', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
                body: JSON.stringify({
                    user_id: session.user.id,
                    endpoint: sub.endpoint,
                    p256dh: sub.keys.p256dh,
                    auth: sub.keys.auth,
                    ua: String(navigator.userAgent || '').slice(0, 200)
                })
            });
        },

        deletePushSub(endpoint) {
            return request('/rest/v1/push_subs?endpoint=eq.' + encodeURIComponent(endpoint), { method: 'DELETE' });
        },

        pushReach() {
            return request('/rest/v1/rpc/push_reach', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}'
            });
        },

        async sendBroadcast(title, text) {
            var res = await fetch(base + '/functions/v1/broadcast', {
                method: 'POST',
                headers: {
                    apikey: apiKey(),
                    Authorization: 'Bearer ' + session.access_token,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ title: title, body: text })
            });
            var data = null;
            try { data = await res.json(); } catch (e) { data = null; }
            if (!res.ok) {
                var err = new Error((data && data.error) || ('خطأ ' + res.status));
                err.status = res.status;
                throw err;
            }
            return data || {};
        },

        latestBroadcast() {
            return request('/rest/v1/broadcasts?select=id,title,body,created_at&order=created_at.desc&limit=1');
        },

        listMine() {
            return request('/rest/v1/lectures?select=*&submitted_by=eq.' + session.user.id + '&order=created_at.desc');
        },

        listQueue() {
            return request('/rest/v1/lectures?select=*&status=eq.pending&order=created_at.asc');
        },

        // أسماء اللي بيضيفوا المحاضرات: view بيقرا كل الأسماء لأي عضو مسجّل
        // قائمة المستخدمين للمشرف بس (الدالة على السيرفر بترفض غير المشرف)
        listUsers() {
            return request('/rest/v1/rpc/admin_list_users', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({})
            });
        },

        listDoctors() {
            return request('/rest/v1/doctors?select=id,subject,name,sort&order=sort.asc');
        },

        listProfiles() {
            return request('/rest/v1/contributors?select=id,name').then(function (rows) {
                return (rows || []).map(function (r) { return { id: r.id, full_name: r.name }; });
            });
        },

        async createLecture(record) {
            var rows = await request('/rest/v1/lectures', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
                body: JSON.stringify(record)
            });
            return rows && rows[0] ? rows[0] : null;
        },

        async updateLecture(id, patch) {
            var rows = await request('/rest/v1/lectures?id=eq.' + id, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
                body: JSON.stringify(patch)
            });
            return rows && rows[0] ? rows[0] : null;
        },

        // تحويل اسم المستخدم لبريده على السيرفر (ما بيرجعش البريد إلا لو كلمة السر صح)
        async resolveLogin(identifier, password) {
            var email = await request('/rest/v1/rpc/login_email', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ p_identifier: identifier, p_password: password })
            });
            return typeof email === 'string' && email ? email : null;
        },

        async setDisplayName(name) {
            var rows = await request('/rest/v1/profiles?id=eq.' + session.user.id, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
                body: JSON.stringify({ display_name: name })
            });
            return rows && rows[0] ? rows[0] : null;
        },

        async setUsername(username) {
            return request('/rest/v1/rpc/set_username', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ p_username: username })
            });
        },

        // تسجيل فتح محاضرة: كل فتحة بتتسجل، والقاعدة بتحسب كمان عدد الأعضاء اللي فتحوها
        recordView(lectureId) {
            return request('/rest/v1/lecture_views', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
                body: JSON.stringify({ lecture_id: lectureId, user_id: session.user.id })
            });
        },

        /* ---------- أسئلة المحاضرة ---------- */

        getQuestions(lectureId) {
            return request('/rest/v1/lecture_questions?select=ord,page_no,kind,question,options,answer' +
                '&lecture_id=eq.' + lectureId + '&order=ord.asc');
        },

        /* ---------- نص المحاضرات (Medoria AI) ---------- */

        // صفحات المحاضرة: النص + مسار صورة الصفحة لو فيها رسومات
        getPages(lectureId) {
            return request('/rest/v1/lecture_pages?select=page_no,text,source,ocr_conf,visual_path' +
                '&lecture_id=eq.' + lectureId + '&order=page_no.asc');
        },

        async savePages(lectureId, rows) {
            for (var i = 0; i < rows.length; i += 40) {
                var chunk = rows.slice(i, i + 40).map(function (r) {
                    return {
                        lecture_id: lectureId,
                        page_no: r.page_no,
                        text: r.text || '',
                        text_norm: r.text_norm || '',
                        source: r.source || 'text',
                        ocr_conf: r.ocr_conf == null ? null : r.ocr_conf,
                        visual_path: r.visual_path || null
                    };
                });
                await request('/rest/v1/lecture_pages', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
                    body: JSON.stringify(chunk)
                });
            }
            return true;
        },

        deletePages(lectureId) {
            return request('/rest/v1/lecture_pages?lecture_id=eq.' + lectureId, { method: 'DELETE' });
        },

        // البحث داخل نصوص المحاضرات (بيشتغل للسيرفر؛ والأوفلاين بيدور في النص المحفوظ)
        async searchPages(q) {
            var rows = await request('/rest/v1/rpc/search_pages', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ q: q, lim: 40 })
            });
            return Array.isArray(rows) ? rows : [];
        },

        // رفع الملف: بنستخدم XHR عشان نقدر نعرض نسبة التقدم
        upload(path, file, onProgress, upsert) {
            return new Promise(function (resolve, reject) {
                var xhr = new XMLHttpRequest();
                xhr.open('POST', base + '/storage/v1/object/' + api.bucket + '/' + path);
                var h = headers({ 'Content-Type': file.type || 'application/octet-stream', 'x-upsert': upsert ? 'true' : 'false' });
                Object.keys(h).forEach(function (k) { xhr.setRequestHeader(k, h[k]); });
                xhr.upload.onprogress = function (ev) {
                    if (ev.lengthComputable && onProgress) onProgress(ev.loaded / ev.total);
                };
                xhr.onload = function () {
                    if (xhr.status >= 200 && xhr.status < 300) resolve(true);
                    else reject(new Error('الرفع فشل (' + xhr.status + ') ' + (xhr.responseText || '')));
                };
                xhr.onerror = function () { reject(new Error('الرفع فشل: الشبكة قطعت')); };
                xhr.send(file);
            });
        },

        // تنزيل الملف مع نسبة تقدم (XHR عشان onprogress)
        downloadBlob(path, onProgress) {
            return new Promise(function (resolve, reject) {
                var xhr = new XMLHttpRequest();
                xhr.open('GET', base + '/storage/v1/object/authenticated/' + api.bucket + '/' + path);
                xhr.responseType = 'blob';
                var h = headers();
                Object.keys(h).forEach(function (k) { xhr.setRequestHeader(k, h[k]); });
                xhr.onprogress = function (ev) {
                    if (ev.lengthComputable && onProgress) onProgress(ev.loaded / ev.total);
                };
                xhr.onload = function () {
                    if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response);
                    else reject(new Error('ما قدرنا نفتح الملف (' + xhr.status + ')'));
                };
                xhr.onerror = function () { reject(new Error('ما قدرنا نفتح الملف: الشبكة قطعت')); };
                xhr.send();
            });
        },

        async fetchBlob(path) {
            var res = await fetch(base + '/storage/v1/object/authenticated/' + api.bucket + '/' + path, {
                headers: headers()
            });
            if (res.status === 401 && (await refresh())) {
                res = await fetch(base + '/storage/v1/object/authenticated/' + api.bucket + '/' + path, {
                    headers: headers()
                });
            }
            if (!res.ok) throw new Error('ما قدرنا نفتح الملف (' + res.status + ')');
            return res.blob();
        }
    };
})();
