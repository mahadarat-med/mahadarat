/* Medoria — قراءة ملفات PowerPoint (.pptx) على الجهاز نفسه.
   ملف الـ pptx أصله ZIP: بنفكّه، بنقرا XML السلايدات، وبنطلّع النص
   والصور المدمجة. التنسيق والأشكال والألوان مش بتتحوّل — بنقول ده صريح. */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.MDPptx = factory();
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    function u16(dv, o) { return dv.getUint16(o, true); }
    function u32(dv, o) { return dv.getUint32(o, true); }

    /* فك ضغط deflate خام بالمتصفح */
    function inflateRaw(bytes) {
        if (typeof DecompressionStream === 'undefined') {
            return Promise.reject(new Error('المتصفح دا ما بيدعم فك الضغط، جرّب تحديث كروم.'));
        }
        var ds = new DecompressionStream('deflate-raw');
        var stream = new Blob([bytes]).stream().pipeThrough(ds);
        return new Response(stream).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
    }

    /* قائمة الملفات من فهرس ZIP المركزي */
    function entries(buf) {
        var u8 = new Uint8Array(buf);
        var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        var eocd = -1;
        for (var i = u8.length - 22; i >= 0 && i > u8.length - 66000; i--) {
            if (u32(dv, i) === 0x06054b50) { eocd = i; break; }
        }
        if (eocd < 0) throw new Error('الملف ما ZIP صالح (ما pptx؟)');
        var count = u16(dv, eocd + 10);
        var cdOff = u32(dv, eocd + 16);
        var out = {};
        var p = cdOff;
        for (var n = 0; n < count; n++) {
            if (u32(dv, p) !== 0x02014b50) break;
            var method = u16(dv, p + 10);
            var compSize = u32(dv, p + 20);
            var nameLen = u16(dv, p + 28);
            var extraLen = u16(dv, p + 30);
            var commentLen = u16(dv, p + 32);
            var localOff = u32(dv, p + 42);
            var name = new TextDecoder('utf-8').decode(u8.subarray(p + 46, p + 46 + nameLen));
            out[name] = { method: method, compSize: compSize, localOff: localOff };
            p += 46 + nameLen + extraLen + commentLen;
        }
        return { u8: u8, dv: dv, list: out };
    }

    function rawBytes(zip, name) {
        var e = zip.list[name];
        if (!e) return null;
        var dv = zip.dv, off = e.localOff;
        if (u32(dv, off) !== 0x04034b50) return null;
        var nameLen = u16(dv, off + 26);
        var extraLen = u16(dv, off + 28);
        var start = off + 30 + nameLen + extraLen;
        return zip.u8.subarray(start, start + e.compSize);
    }

    function readText(zip, name) {
        var raw = rawBytes(zip, name);
        if (!raw) return Promise.resolve('');
        var e = zip.list[name];
        if (e.method === 0) return Promise.resolve(new TextDecoder('utf-8').decode(raw));
        return inflateRaw(raw).then(function (u8) { return new TextDecoder('utf-8').decode(u8); });
    }

    function readBlob(zip, name, mime) {
        var raw = rawBytes(zip, name);
        if (!raw) return Promise.resolve(null);
        var e = zip.list[name];
        if (e.method === 0) return Promise.resolve(new Blob([raw], { type: mime }));
        return inflateRaw(raw).then(function (u8) { return new Blob([u8], { type: mime }); });
    }

    function mimeOf(path) {
        var ext = (path.match(/\.([a-z0-9]+)$/i) || [null, ''])[1].toLowerCase();
        if (ext === 'png') return 'image/png';
        if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
        if (ext === 'gif') return 'image/gif';
        if (ext === 'webp') return 'image/webp';
        if (ext === 'svg') return 'image/svg+xml';
        if (ext === 'emf' || ext === 'wmf') return 'image/emf';
        return 'application/octet-stream';
    }

    function decodeEntities(s) {
        return String(s)
            .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
            .replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(Number(d)); })
            .replace(/&amp;/g, '&');
    }

    /* نص السلايد: كل <a:p> سطر، وكل <a:t> جزء من السطر */
    function slideText(xml) {
        var lines = [];
        var paras = String(xml).split(/<a:p[\s>]/);
        for (var i = 0; i < paras.length; i++) {
            var chunk = paras[i];
            var runs = chunk.match(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g) || [];
            var line = runs.map(function (r) {
                return decodeEntities(r.replace(/<[^>]+>/g, ''));
            }).join('').replace(/\s+/g, ' ').trim();
            if (line) lines.push(line);
        }
        return lines.join('\n');
    }

    /* الصور المدمجة في سلايد معيّن، الأكبر الأول */
    function slideMedia(relsXml) {
        var out = [];
        var re = /Target="([^"]*media\/[^"]+)"/g, m;
        while ((m = re.exec(String(relsXml || '')))) {
            var t = m[1].replace(/^\.\.\//, 'ppt/').replace(/^\//, '');
            if (out.indexOf(t) === -1) out.push(t);
        }
        return out;
    }

    /* ---------- الواجهة ---------- */

    function readPptx(file) {
        return file.arrayBuffer().then(function (buf) {
            var zip = entries(buf);
            var slideNames = Object.keys(zip.list).filter(function (n) {
                return /^ppt\/slides\/slide\d+\.xml$/.test(n);
            }).sort(function (a, b) {
                return Number(a.match(/(\d+)/)[1]) - Number(b.match(/(\d+)/)[1]);
            });
            if (!slideNames.length) throw new Error('ما لقينا سلايدات جوّا الملف.');
            var mediaCount = 0;
            var results = [];
            var seq = Promise.resolve();
            slideNames.forEach(function (name, idx) {
                seq = seq.then(function () {
                    var no = idx + 1;
                    var relsName = name.replace('slides/', 'slides/_rels/') + '.rels';
                    return Promise.all([readText(zip, name), readText(zip, relsName)]).then(function (pair) {
                        var text = slideText(pair[0]);
                        var media = slideMedia(pair[1]).filter(function (p) { return zip.list[p]; });
                        mediaCount += media.length;
                        var page = { no: no, text: text, images: media };
                        if (!media.length) { results.push(page); return; }
                        return readBlob(zip, media[0], mimeOf(media[0])).then(function (blob) {
                            page.visual = blob;
                            results.push(page);
                        });
                    });
                });
            });
            return seq.then(function () {
                results.sort(function (a, b) { return a.no - b.no; });
                return {
                    pages: results,
                    slideCount: slideNames.length,
                    mediaCount: mediaCount,
                    withText: results.filter(function (p) { return p.text; }).length
                };
            });
        });
    }

    function supported(file) {
        return /\.pptx$/i.test(file && file.name || '');
    }

    return { supported: supported, read: readPptx, slideText: slideText, entries: entries };
}));
