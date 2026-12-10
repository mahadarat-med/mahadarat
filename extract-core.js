/* Medoria — محرّك استخراج النص (مشترك بين المتصفح وNode عشان الاختبار).
   ما بيكتبش ولا بيلخّص: بيسجّل النص زي ما هو، وبيصلّح ترتيب الحروف العربية
   اللي بعض ملفات PDF بتخزّنها بأشكال العرض (presentation forms) بس. */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.MDCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    var BIDI = /[\u200E\u200F\u202A-\u202E\u2066-\u2069\u061C]/g;
    var HARAKAT = /[\u064B-\u0652\u0670\u06D6-\u06ED]/g;

    function hasPresentation(s) {
        for (var i = 0; i < s.length; i++) {
            var c = s.charCodeAt(i);
            if ((c >= 0xFB50 && c <= 0xFDFF) || (c >= 0xFE70 && c <= 0xFEFF)) return true;
        }
        return false;
    }

    function countArabic(s) {
        var n = 0;
        for (var i = 0; i < s.length; i++) {
            var c = s.charCodeAt(i);
            if ((c >= 0x0600 && c <= 0x06FF) || (c >= 0xFB50 && c <= 0xFDFF) || (c >= 0xFE70 && c <= 0xFEFF)) n++;
        }
        return n;
    }

    // أشكال العرض (ﺍ ﻻ …) بترجع لحروفها الأصلية بـ NFKC — مفيش جدول يدوي
    function unshape(s) {
        if (!hasPresentation(s)) return s;
        try { return s.normalize('NFKC'); } catch (e) { return s; }
    }

    // كلمة عربية مخزّنة بترتيب بصري (معكوس) → نرجّعها لترتيبها المنطقي
    function unvisualWord(w) {
        var ar = 0, lat = 0;
        for (var i = 0; i < w.length; i++) {
            var c = w.charCodeAt(i);
            if ((c >= 0x0600 && c <= 0x06FF) || (c >= 0x0750 && c <= 0x077F)) ar++;
            else if ((c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A)) lat++;
        }
        if (ar && !lat) return w.split('').reverse().join('');
        return w;
    }

    function fixVisualLine(line) {
        // سطر مخزّن بترتيب بصري: نعكس ترتيب الكلمات، وكل كلمة عربية نعكس حروفها
        var parts = line.split(/(\s+)/);
        var words = [];
        for (var i = 0; i < parts.length; i++) {
            if (/\S/.test(parts[i])) words.push(unvisualWord(parts[i]));
        }
        return words.reverse().join(' ');
    }

    // ---- تنضيف المسافات بس (ما بيغيّرش أي كلمة) ----
    function tidy(s) {
        return s
            .replace(/\u00AD/g, '')                 // شرطة ناعمة
            .replace(/[ \t\u00A0]+/g, ' ')
            .replace(/ +([،؛,.!?:)»\]])/g, '$1')
            .replace(/([«(\[]) +/g, '$1')
            .replace(/ +$/gm, '')
            .replace(/^\s+|\s+$/g, '');
    }

    function joinLine(items) {
        // items مرتّبة منطقياً بالفعل
        var out = '';
        var prev = null;
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            var str = unshape(it.str);
            if (!str) continue;
            if (prev) {
                var gap = it.x - (prev.x + prev.w);
                var size = Math.max(it.size || 10, prev.size || 10);
                var needSpace = gap > size * 0.18;
                // لو الحاجة اللي جاية علامة تشكيل أو ترقيم، ما نزيدش مسافة
                if (/^[\u064B-\u0652\u0670\u06D6-\u06ED\u060C\u061B.,:;!?)\]»]/.test(str)) needSpace = false;
                if (/[\u060C\u061B.,:;!?(\[«]$/.test(prev.str)) needSpace = false;
                if (needSpace && !/\s$/.test(out) && !/^\s/.test(str)) out += ' ';
            }
            out += str;
            prev = { x: it.x, w: it.w, size: it.size, str: str };
        }
        return out;
    }

    // نعيد بناء السطور من عناصر pdf.js
    function itemsToText(items) {
        var runs = [];
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            if (typeof it.str !== 'string' || !it.str.length) continue;
            var t = it.transform || [1, 0, 0, 1, 0, 0];
            runs.push({
                str: it.str,
                x: t[4],
                y: t[5],
                w: typeof it.width === 'number' ? it.width : 0,
                size: Math.hypot(t[2], t[3]) || it.height || 10,
                dir: it.dir || ''
            });
        }
        if (!runs.length) return '';

        // تجميع السطور حسب الإحداثي الرأسي
        var lines = [];
        for (var j = 0; j < runs.length; j++) {
            var r = runs[j];
            var line = null;
            for (var k = lines.length - 1; k >= 0 && k >= lines.length - 8; k--) {
                if (Math.abs(lines[k].y - r.y) <= Math.max(r.size, lines[k].size) * 0.45) { line = lines[k]; break; }
            }
            if (!line) { line = { y: r.y, size: r.size, runs: [] }; lines.push(line); }
            line.runs.push(r);
            if (r.size > line.size) line.size = r.size;
        }
        lines.sort(function (a, b) { return b.y - a.y; });

        var out = [];
        for (var m = 0; m < lines.length; m++) {
            var L = lines[m];
            var text = L.runs.map(function (x) { return x.str; }).join('');
            var rtl = countArabic(text) > text.replace(/\s/g, '').length * 0.4;
            L.runs.sort(function (a, b) { return rtl ? b.x - a.x : a.x - b.x; });
            var lineText = joinLine(L.runs);
            if (hasPresentation(text)) lineText = fixVisualLine(lineText);
            lineText = tidy(lineText);
            if (lineText) out.push(lineText);
        }
        return out.join('\n');
    }

    function emptyish(text) {
        return text.replace(/[\s\u200E\u200F\u202A-\u202E]/g, '').length < 12;
    }

    // نص البحث: بدون تشكيل، بألف موحّدة، وبدون علامات الاتجاه
    function normSearch(s) {
        return String(s || '')
            .normalize('NFKC')
            .replace(BIDI, '')
            .replace(HARAKAT, '')
            .replace(/\u0640/g, '')
            .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
            .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
            .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
            .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); })
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
    }

    // تنضيف نص القراءة الآلية: نشيل السطور اللي مش نص، ونصلّح ترتيب لام-ألف.
    // ما بنغيّرش كلمة ولا بنخمّن حرف.
    function cleanOcr(text) {
        var lines = String(text || '').split('\n');
        var out = [];
        for (var i = 0; i < lines.length; i++) {
            var l = lines[i].replace(BULLETS, '•').replace(/^\s*[•*\-–]\s*/, '• ').replace(/\s+$/, '');
            var letters = (l.match(/[\u0600-\u06FF A-Za-z0-9]/g) || []).length;
            var solid = l.replace(/\s/g, '').length;
            if (solid && letters / solid < 0.55) continue;
            if (solid < 2) continue;
            l = l.replace(/ا([أإآ])ل/g, 'ال$1');
            out.push(l);
        }
        return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    }

    var BULLETS = /[\u2756\u2757\u2762\u2763\u2764\u2023\u25AA\u25AB\u25CF\u25CB\u25A0\u25A1\u27A2\u27A4\u27A6\u2794\u279C\u00B7\u2022\u25E6\u2043]/g;

    function tidyBullets(s) {
        return String(s || '')
            .replace(BULLETS, '•')
            .replace(/^\s*[•*\-–]\s*/gm, '• ')
            .replace(/\s+$/gm, '');
    }

    function clean(s) {
        return tidyBullets(String(s || '').replace(BIDI, '').replace(/\r\n?/g, '\n')).replace(/\n{3,}/g, '\n\n').replace(/[ \t]+$/gm, '').trim();
    }

    return {
        itemsToText: itemsToText,
        normSearch: normSearch,
        clean: clean,
        cleanOcr: cleanOcr,
        emptyish: emptyish,
        hasPresentation: hasPresentation,
        countArabic: countArabic
    };
});
