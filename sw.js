/* عامل الخدمة: يخلي التطبيق يفتح بدون إنترنت.
   ملفات المحاضرات نفسها التطبيق بيحفظها بنفسه في نفس الكاش ده (lecture-files-v2). */
var VERSION = 'v100';
var SHELL_CACHE = 'lecture-shell-' + VERSION;

var SHELL = [
  './',
  'index.html',
  'styles.css',
  'm3.css',
  'app.js',
  'api.js',
  'config.js',
  'extract-core.js',
  'pptx.js',
  'extract.js',
  'manifest.webmanifest',
  'fonts/fonts.css',
  'fonts/plex-arabic-400.woff2',
  'fonts/plex-arabic-600.woff2',
  'fonts/plex-arabic-700.woff2',
  'fonts/plex-latin-400.woff2',
  'fonts/plex-latin-600.woff2',
  'fonts/plex-latin-700.woff2',
  'fonts/material-symbols-4.woff2',
  'icons/icon-48.png',
  'icons/icon-96.png',
  'icons/icon-144.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-192.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'icons/favicon.ico',
  'icons/favicon-16.png',
  'icons/favicon-32.png',
  'icons/mark-96.png',
  'icons/logo-lockup.svg'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(function (cache) {
      return Promise.all(SHELL.map(function (url) {
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== SHELL_CACHE && k !== 'lecture-files-v2') return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('push', function (event) {
  var data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: (event.data && event.data.text()) || '' }; }
  var title = data.title || 'Medoria — الحقيبة الطبية';
  var options = {
    body: data.body || '',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-96.png',
    dir: 'rtl',
    lang: 'ar',
    tag: data.tag || 'medoria',
    renotify: true,
    data: { url: data.url || './' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var target = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.url.indexOf(location.origin) === 0) {
          if (c.focus) c.focus();
          if (c.navigate) return c.navigate(target);
          return;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url = new URL(req.url);

  // طلبات الـ API والتخزين بتروح للشبكة زي ما هي (البيانات بتتخزن في التطبيق نفسه)
  if (url.origin !== location.origin) return;
  if (url.pathname.indexOf('/rest/v1') === 0 || url.pathname.indexOf('/auth/v1') === 0 ||
      url.pathname.indexOf('/storage/v1') === 0 || url.pathname.indexOf('/__file/') === 0) return;

  // ملف النسخة: دايماً من الشبكة، عشان زر التحديث ما يقرأ نسخة قديمة من الكاش
  if (url.pathname.slice(-12) === 'version.json') return;

  // صور صفحات المحاضرات: التطبيق بيحفظها بنفسه في كاش المحاضرات، فمش محتاجين نخزنها هنا كمان
  if (url.pathname.indexOf('/pages/') !== -1) return;

  // التنقل: الشبكة أول، ولو ما في نت نرجع للصفحة المحفوظة
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(function () {
        return caches.match('index.html').then(function (hit) { return hit || caches.match('./'); });
      })
    );
    return;
  }

  // ملفات التطبيق: الكاش أول (عشان النت الضعيف)، وبنحدّث الكاش في الخلفية
  // عشان الفتحة الجاية تلقى النسخة الجديدة حتى لو العامل نفسه ما اتغيّر.
  event.respondWith(
    caches.match(req).then(function (hit) {
      var fromNet = fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(SHELL_CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () { return hit; });
      return hit || fromNet;
    })
  );
});
