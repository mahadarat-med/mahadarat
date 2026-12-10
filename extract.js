/* Medoria AI — قراءة الملف على جهاز العضو نفسه.
   بيطلّع نص كل صفحة زي ما هو، وصورة مضغوطة للصفحات اللي فيها رسومات.
   ما بيرفعش الملف الأصلي إلا لو العضو طلب كده. مفيش أي خدمة مدفوعة هنا. */
(function () {
    'use strict';

    var core = window.MDCore;
    var V = 'vendor/';
    var PAGE_W = 1240;      // عرض صورة الصفحة المحفوظة
    var OCR_W = 1700;       // عرض الصفحة قبل القراءة الآلية
    var Q = 0.72;

    var pdfP = null, ocrP = null, ocrLog = null;

    function loadScript(src) {
        return new Promise(function (res, rej) {
            var s = document.createElement('script');
            s.src = src;
            s.async = true;
            s.onload = function () { res(); };
            s.onerror = function () { rej(new Error('ما قدرنا نحمّل ' + src)); };
            document.head.appendChild(s);
        });
    }

    function ensurePdf() {
        if (pdfP) return pdfP;
        pdfP = loadScript(V + 'pdf/pdf.min.js').then(function () {
            if (!window.pdfjsLib) throw new Error('مكتبة PDF ما اشتغلتش');
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = V + 'pdf/pdf.worker.min.js';
            return window.pdfjsLib;
        });
        return pdfP;
    }

    function ensureOcr(onLog) {
        if (ocrP) { if (onLog) ocrLog = onLog; return ocrP; }
        ocrLog = onLog || null;
        ocrP = loadScript(V + 'tess/tesseract.min.js').then(function () {
            if (!window.Tesseract) throw new Error('مكتبة القراءة الآلية ما اشتغلتش');
            return window.Tesseract.createWorker(['ara', 'eng'], 1, {
                workerPath: V + 'tess/worker.min.js',
                corePath: V + 'tess/',
                langPath: V + 'tess/lang',
                cachePath: 'medoria-tess',
                logger: function (m) { if (ocrLog) ocrLog(m); }
            });
        });
        return ocrP;
    }

    function canvasToBlob(canvas) {
        return new Promise(function (res) {
            if (canvas.toBlob) {
                canvas.toBlob(function (b) { res(b); }, 'image/webp', Q);
            } else { res(null); }
        }).then(function (b) {
            if (b) return b;
            return new Promise(function (res) {
                canvas.toBlob(function (b2) { res(b2); }, 'image/jpeg', 0.75);
            });
        });
    }

    function blankCanvas(w, h) {
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w));
        c.height = Math.max(1, Math.round(h));
        return c;
    }

    // هل الصفحة فيها رسم/صورة؟ (مش بس نص)
    // صفحة فيها صورة مدمجة دايماً، أو رسم متجهي كتير، أو رسم بسيط وصفحة شبه فاضية من النص.
    // إطار/خلفية السلايد بتبقى حوالي ١١ مسار، فمش بنحسبها رسم.
    function hasVisual(ops, OPS, textLen) {
        var img = 0, path = 0;
        for (var i = 0; i < ops.fnArray.length; i++) {
            var fn = ops.fnArray[i];
            if (fn === OPS.paintImageXObject || fn === OPS.paintJpegXObject ||
                fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject ||
                fn === OPS.paintImageXObjectRepeat || fn === OPS.paintImageMaskXObjectRepeat) img++;
            else if (fn === OPS.constructPath) path++;
        }
        if (img > 0) return true;
        if (path >= 18) return true;
        if (path >= 8 && textLen < 120) return true;
        return false;
    }

    async function renderPage(page, width) {
        var base = page.getViewport({ scale: 1 });
        var scale = Math.min(3, Math.max(1, width / base.width));
        var vp = page.getViewport({ scale: scale });
        var c = blankCanvas(vp.width, vp.height);
        var ctx = c.getContext('2d', { alpha: false });
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: ctx, viewport: vp, background: 'white' }).promise;
        return c;
    }

    // ---- كشف النص اللي طالع من الملف وهو بايظ ----
    var REVERSED = ['يف', 'عىل', 'إىل', 'كام', 'مث', 'بني', 'ىلع', 'اليت'];
    function quality(text) {
        var words = text.split(/\s+/).filter(function (w) { return w.length > 1; });
        var lam = (text.match(/ا[أإآ]/g) || []).length;
        var rev = 0;
        for (var i = 0; i < REVERSED.length; i++) {
            var re = new RegExp('(^|\\s)' + REVERSED[i] + '(\\s|$)', 'g');
            rev += (text.match(re) || []).length;
        }
        return { lamAlef: lam, reversed: rev, words: words.length };
    }

    function statusOf(quality, ocrPages, textPages) {
        if (!textPages && ocrPages) return 'ocr';
        if (textPages && ocrPages) return 'mixed';
        if (!textPages && !ocrPages) return 'none';
        if (quality.reversed > 3 || quality.lamAlef > 5) return 'damaged';
        return 'text';
    }

    /* ---------------- PDF ---------------- */
    async function readPdf(file, opts) {
        opts = opts || {};
        var onProgress = opts.onProgress || function () {};
        var lib = await ensurePdf();
        var buf = await file.arrayBuffer();
        var doc = await lib.getDocument({
            data: new Uint8Array(buf),
            isEvalSupported: false,
            standardFontDataUrl: V + 'pdf/standard_fonts/'
        }).promise;

        var total = Math.min(doc.numPages, opts.maxPages || 400);
        var pages = [];
        var allText = '';
        var textPages = 0, ocrPages = 0, skippedOcr = 0, visualBytes = 0;
        var maxOcr = opts.maxOcr == null ? 30 : opts.maxOcr;

        for (var n = 1; n <= total; n++) {
            onProgress({ stage: 'read', page: n, pages: total });
            var page = await doc.getPage(n);
            var tc = await page.getTextContent({ normalizeWhitespace: false });
            var text = core.clean(core.itemsToText(tc.items));

            var ops = null;
            try { ops = await page.getOperatorList(); } catch (e) { ops = null; }
            var visual = ops ? hasVisual(ops, lib.OPS, text.replace(/\s/g, '').length) : false;

            var rec = { no: n, text: text, source: 'text', conf: null, visual: null };

            if (opts.allVisuals) {
                // بنحتاج صورة كل صفحة زي ما هي (مفيش OCR هنا)
                var full = await renderPage(page, PAGE_W);
                var fb = await canvasToBlob(full);
                if (fb) { rec.visual = { blob: fb, w: full.width, h: full.height }; visualBytes += fb.size; }
                if (rec.text) textPages++;
                if (rec.text) allText += rec.text + '\n';
                pages.push(rec);
                page.cleanup();
                continue;
            }

            // صفحة من غير نص = صورة ممسوحة، بنقراها آلياً
            if (core.emptyish(text) && visual) {
                if (ocrPages + skippedOcr < maxOcr) {
                    onProgress({ stage: 'ocr', page: n, pages: total });
                    var oc = await renderPage(page, OCR_W);
                    var res = await ocrCanvas(oc, opts);
                    rec.text = core.cleanOcr(core.clean(res.text || ''));
                    rec.source = 'ocr';
                    rec.conf = res.conf == null ? null : Math.round(res.conf * 10) / 10;
                    ocrPages++;
                    // نحفظ صورة الصفحة دي عشان الطالب يتأكد بعينه
                    var blob = await canvasToBlob(oc);
                    if (blob) { rec.visual = { blob: blob, w: oc.width, h: oc.height }; visualBytes += blob.size; }
                } else { skippedOcr++; }
            } else if (visual) {
                var pc = await renderPage(page, PAGE_W);
                var b2 = await canvasToBlob(pc);
                if (b2) { rec.visual = { blob: b2, w: pc.width, h: pc.height }; visualBytes += b2.size; }
            }

            if (rec.text) { allText += rec.text + '\n'; }
            if (rec.source === 'text' && rec.text) textPages++;
            pages.push(rec);
            page.cleanup();
            try { if (ops) ops = null; } catch (e2) { }
        }

        var q = quality(allText);
        var status = statusOf(q, ocrPages, textPages);

        // لو نص الملف نفسه بايظ والملف الأصلي مش محفوظ، بنحفظ صورة كل صفحة
        // عشان الطالب يفضل شايف اللي الدكتور كتبه بالظبط
        if (status === 'damaged' && opts.keepOriginal === false) {
            for (var m = 0; m < pages.length; m++) {
                if (pages[m].visual) continue;
                onProgress({ stage: 'visuals', page: m + 1, pages: pages.length });
                var pv = await doc.getPage(pages[m].no);
                var cv = await renderPage(pv, PAGE_W);
                var bv = await canvasToBlob(cv);
                if (bv) { pages[m].visual = { blob: bv, w: cv.width, h: cv.height }; visualBytes += bv.size; }
                pv.cleanup();
            }
        }

        return {
            pages: pages,
            total: total,
            sourcePages: doc.numPages,
            textPages: textPages,
            ocrPages: ocrPages,
            skippedOcr: skippedOcr,
            quality: q,
            status: status,
            visualBytes: visualBytes,
            textBytes: new Blob([allText]).size,
            textChars: allText.replace(/\s/g, '').length
        };
    }

    /* ---------------- صورة (تصوير موبايل) ---------------- */
    async function readImage(file, opts) {
        opts = opts || {};
        var onProgress = opts.onProgress || function () {};
        onProgress({ stage: 'image', page: 1, pages: 1 });
        var bmp = await loadImage(file);
        var w = Math.min(PAGE_W, bmp.width);
        var scale = w / bmp.width;
        var c = blankCanvas(bmp.width * scale, bmp.height * scale);
        var ctx = c.getContext('2d', { alpha: false });
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(bmp, 0, 0, c.width, c.height);
        var blob = await canvasToBlob(c);
        onProgress({ stage: 'ocr', page: 1, pages: 1 });
        var res = await ocrCanvas(c, opts);
        var text = core.cleanOcr(core.clean(res.text || ''));
        var q = quality(text);
        return {
            pages: [{ no: 1, text: text, source: 'ocr', conf: res.conf == null ? null : Math.round(res.conf * 10) / 10, visual: { blob: blob, w: c.width, h: c.height } }],
            total: 1, sourcePages: 1, textPages: 0, ocrPages: 1, skippedOcr: 0,
            quality: q, status: text ? 'ocr' : 'none',
            visualBytes: blob ? blob.size : 0,
            textBytes: new Blob([text]).size,
            textChars: text.replace(/\s/g, '').length
        };
    }

    function loadImage(file) {
        return new Promise(function (res, rej) {
            var url = URL.createObjectURL(file);
            var img = new Image();
            img.onload = function () { URL.revokeObjectURL(url); res(img); };
            img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('ما قدرنا نقرا الصورة')); };
            img.src = url;
        });
    }

    async function ocrCanvas(canvas, opts) {
        var worker = await ensureOcr(opts && opts.onOcrLog);
        try {
            await worker.setParameters({ preserve_interword_spaces: '1' });
        } catch (e) { /* مش مشكلة */ }
        var out = await worker.recognize(canvas);
        var d = out && out.data ? out.data : {};
        return { text: d.text || '', conf: typeof d.confidence === 'number' ? d.confidence : null };
    }

    async function stopOcr() {
        if (!ocrP) return;
        try { var w = await ocrP; await w.terminate(); } catch (e) { }
        ocrP = null;
    }

    /* صورة من السلايد: نضغطها لعرض صفحة ونحوّلها WebP */
    async function shrinkBlob(blob) {
        try {
            var img = await loadImage(blob);
            var w = Math.min(PAGE_W, img.width || PAGE_W);
            var scale = w / (img.width || w);
            var c = blankCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round((img.height || w) * scale)));
            var ctx = c.getContext('2d', { alpha: false });
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, c.width, c.height);
            ctx.drawImage(img, 0, 0, c.width, c.height);
            var out = await canvasToBlob(c);
            return out && out.size < blob.size ? out : blob;
        } catch (e) { return blob; }
    }

    /* ---------------- PowerPoint (.pptx) ---------------- */
    async function readPptx(file, opts) {
        opts = opts || {};
        var onProgress = opts.onProgress || function () {};
        onProgress({ stage: 'read', page: 1, pages: 1 });
        if (!window.MDPptx) throw new Error('قارئ السلايدات ما اتحمّلش.');
        var out = await window.MDPptx.read(file);
        var pages = [], allText = '', visualBytes = 0, textPages = 0, visualPages = 0;
        for (var pi = 0; pi < out.pages.length; pi++) {
            var p = out.pages[pi];
            var text = core.cleanOcr(core.clean(p.text || ''));
            var rec = { no: p.no, text: text, source: 'text', conf: null, visual: null };
            if (text) textPages++;
            if (p.visual && p.visual.size) {
                onProgress({ stage: 'visuals', page: pi + 1, pages: out.pages.length });
                // نضغط الصورة المدمجة زي صور صفحات PDF بالظبط
                var shrunk = await shrinkBlob(p.visual);
                rec.visual = { blob: shrunk, w: 0, h: 0 };
                visualBytes += shrunk.size;
                visualPages++;
            }
            if (text) allText += text + '\n';
            pages.push(rec);
        }
        var q = quality(allText);
        return {
            pages: pages,
            total: pages.length,
            sourcePages: out.slideCount,
            textPages: textPages,
            ocrPages: 0,
            skippedOcr: 0,
            quality: q,
            status: textPages ? 'text' : 'none',
            visualBytes: visualBytes,
            visualPages: visualPages,
            mediaCount: out.mediaCount,
            layout: 'slides',
            textBytes: new Blob([allText]).size,
            textChars: allText.replace(/\s/g, '').length
        };
    }

    /* ---------- pptx + نسخة PDF من نفس السلايدات ---------- */
    function toks(t) {
        return (window.MDCore ? MDCore.normSearch(t) : String(t || '').toLowerCase())
            .split(/[^\w\u0600-\u06FF]+/).filter(function (w) { return w.length > 2; });
    }

    function similar(aTokens, bTokens) {
        if (!aTokens.length || !bTokens.length) return 0;
        var set = {};
        bTokens.forEach(function (w) { set[w] = 1; });
        var hit = 0;
        aTokens.forEach(function (w) { if (set[w]) hit++; });
        return hit / Math.max(aTokens.length, bTokens.length);
    }

    async function readPptxWithPdf(pptxFile, pdfFile, opts) {
        opts = opts || {};
        var onProgress = opts.onProgress || function () {};
        onProgress({ stage: 'read', page: 1, pages: 1 });
        if (!window.MDPptx) throw new Error('قارئ السلايدات ما اتحمّلش.');
        var ppt = await window.MDPptx.read(pptxFile);
        onProgress({ stage: 'visuals', page: 1, pages: ppt.slideCount });
        var pdf = await readPdf(pdfFile, {
            allVisuals: true, maxOcr: 0, keepOriginal: false, onProgress: onProgress
        });

        var slides = ppt.pages.slice().sort(function (a, b) { return a.no - b.no; });
        var pdfPages = pdf.pages.slice();
        var map = {};              // slide index -> pdf page index
        var method = 'order';
        var confident = 0;

        if (pdfPages.length === slides.length) {
            // نفس العدد: الترتيب هو الأساس، وبنقيس التطابق للتأكيد بس
            for (var i = 0; i < slides.length; i++) {
                map[i] = i;
                var sc = similar(toks(slides[i].text), toks(pdfPages[i].text));
                if (sc >= 0.5 || !toks(pdfPages[i].text).length) confident++;
            }
            if (slides.length > 2 && confident < slides.length * 0.4) {
                // الترتيب مش مطابق للنص، فبنجرّب المطابقة بالنص
                map = {};
                confident = 0;
                method = 'text';
            }
        } else {
            method = 'text';
        }

        if (method === 'text') {
            var used = {};
            var pairs = [];
            slides.forEach(function (s, si) {
                var st = toks(s.text);
                if (!st.length) return;
                pdfPages.forEach(function (pp, pi) {
                    var sc = similar(st, toks(pp.text));
                    if (sc > 0) pairs.push({ si: si, pi: pi, sc: sc });
                });
            });
            pairs.sort(function (a, b) { return b.sc - a.sc; });
            pairs.forEach(function (pr) {
                if (map[pr.si] != null || used[pr.pi] || pr.sc < 0.34) return;
                map[pr.si] = pr.pi; used[pr.pi] = 1; confident++;
            });
            if (slides.length && confident < slides.length * 0.7) {
                throw new Error('عدد صفحات الـPDF (' + pdfPages.length + ') مش زي عدد السلايدات (' +
                    slides.length + ')، وما قدرنا نطابقهم بالنص. تأكد إن الـPDF مصدّر من نفس الملف.');
            }
        }

        var pages = [], allText = '', visualBytes = 0, textPages = 0, visualPages = 0;
        for (var si = 0; si < slides.length; si++) {
            var sl = slides[si];
            var text = core.cleanOcr(core.clean(sl.text || ''));
            var rec = { no: si + 1, text: text, source: 'text', conf: null, visual: null };
            var pi = map[si];
            var src = (pi != null) ? pdfPages[pi] : null;
            var blob = src && src.visual ? src.visual.blob : (sl.visual || null);
            if (blob && blob.size) {
                rec.visual = { blob: blob, w: 0, h: 0 };
                visualBytes += blob.size; visualPages++;
            }
            if (text) { textPages++; allText += text + '\n'; }
            pages.push(rec);
        }

        return {
            pages: pages,
            total: pages.length,
            sourcePages: slides.length,
            textPages: textPages,
            ocrPages: 0,
            skippedOcr: 0,
            quality: quality(allText),
            status: textPages ? 'text' : 'none',
            visualBytes: visualBytes,
            visualPages: visualPages,
            paired: { method: method, matched: Object.keys(map).length, slides: slides.length, pdfPages: pdfPages.length },
            layout: 'slides',
            textBytes: new Blob([allText]).size,
            textChars: allText.replace(/\s/g, '').length
        };
    }

    async function run(file, opts) {
        var ext = (String(file.name).match(/\.([a-z0-9]+)$/i) || [null, ''])[1].toLowerCase();
        if (ext === 'pdf' || file.type === 'application/pdf') return readPdf(file, opts);
        if (/^image\//.test(file.type) || ['jpg', 'jpeg', 'png', 'webp', 'heic'].indexOf(ext) !== -1) return readImage(file, opts);
        if (ext === 'pptx') return readPptx(file, opts);
        if (ext === 'ppt') throw new Error('ملف ppt القديم مش مدعوم. افتحه في بوربوينت واعمله «حفظ باسم pptx» وبعدين ارفعه.');
        throw new Error('نوع الملف ده مش مدعوم للنص. المدعوم: PDF، صورة (JPG/PNG)، أو PowerPoint بصيغة pptx.');
    }

    window.MDAI = {
        run: run,
        readPdf: readPdf,
        readImage: readImage,
        stopOcr: stopOcr,
        quality: quality,
        readPptx: readPptx,
        readPptxWithPdf: readPptxWithPdf,
        supported: function (file) {
            var ext = (String(file.name).match(/\.([a-z0-9]+)$/i) || [null, ''])[1].toLowerCase();
            return ext === 'pdf' || ext === 'pptx' || /^image\//.test(file.type) || ['jpg', 'jpeg', 'png', 'webp'].indexOf(ext) !== -1;
        }
    };
})();
