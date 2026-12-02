'use strict';
// Générateur PDF minimal (texte, tableaux, en-tête aux couleurs de la société), sans dépendance.

const WIN = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, 'œ': 0x9c, 'Œ': 0x8c, '™': 0x99 };
function enc(s) {
  s = String(s ?? '').replace(/✔|✓/g, 'OK').replace(/[  ]/g, ' ').replace(/›/g, '>').replace(/→/g, '->').replace(/↔/g, '<->').replace(/≥/g, '>=').replace(/≤/g, '<=');
  const out = [];
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (WIN[ch]) out.push(WIN[ch]);
    else if (c < 256) out.push(c);
    else out.push(63);
  }
  return Buffer.from(out).toString('latin1').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}
const hexRgb = h => { const m = String(h || '#1f5fae').replace('#', ''); return [0, 2, 4].map(i => (parseInt(m.substr(i, 2), 16) || 0) / 255); };
const width = (s, size, bold) => String(s ?? '').length * size * (bold ? 0.56 : 0.51);
function fit(s, w, size, bold) { s = String(s ?? ''); if (width(s, size, bold) <= w) return s; while (s.length > 1 && width(s + '…', size, bold) > w) s = s.slice(0, -1); return s + '…'; }
function wrap(s, w, size) {
  const words = String(s ?? '').split(/\s+/); const lines = []; let cur = '';
  for (const wd of words) { const t = cur ? cur + ' ' + wd : wd; if (width(t, size) > w && cur) { lines.push(cur); cur = wd; } else cur = t; }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

function document(opts) {
  const landscape = !!opts.landscape;
  const W = landscape ? 842 : 595, Hh = landscape ? 595 : 842, M = 36;
  const color = hexRgb(opts.color);
  const pages = []; let ops = []; let y = 0;
  const T = (x, yy, size, text, bold = false, rgb = [0, 0, 0]) => ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb.map(v => v.toFixed(3)).join(' ')} rg ${x.toFixed(1)} ${yy.toFixed(1)} Td (${enc(text)}) Tj ET`);
  const rect = (x, yy, w, h, rgb) => ops.push(`${rgb.map(v => v.toFixed(3)).join(' ')} rg ${x.toFixed(1)} ${yy.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f`);
  const line = (x1, y1, x2, y2, g = 0.8) => ops.push(`${g} G 0.5 w ${x1} ${y1} m ${x2} ${y2} l S`);
  function newPage() {
    if (ops.length) pages.push(ops);
    ops = [];
    rect(0, Hh - 54, W, 54, color);
    T(M, Hh - 24, 9, `${opts.logo || ''}  ${opts.company || ''}`, true, [1, 1, 1]);
    T(M, Hh - 42, 14, opts.title || '', true, [1, 1, 1]);
    if (opts.subtitle) T(W - M - width(opts.subtitle, 9), Hh - 42, 9, opts.subtitle, false, [1, 1, 1]);
    y = Hh - 78;
  }
  const ensure = h => { if (y - h < M + 20) newPage(); };
  newPage();
  for (const b of opts.blocks || []) {
    if (b.type === 'h') { ensure(24); y -= 6; T(M, y, 12, b.text, true, color); y -= 16; }
    else if (b.type === 'text') { for (const l of wrap(b.text, W - 2 * M, b.size || 9)) { ensure(13); T(M, y, b.size || 9, l, !!b.bold); y -= (b.size || 9) + 4; } y -= 4; }
    else if (b.type === 'kv') {
      for (const [k, v] of b.pairs) { ensure(13); T(M, y, 9, k, true); T(M + 170, y, 9, fit(v, W - 2 * M - 170, 9)); y -= 13; }
      y -= 6;
    } else if (b.type === 'table') {
      const n = b.headers.length;
      const total = W - 2 * M;
      const weights = b.widths || b.headers.map((h, i) => Math.max(String(h).length, ...b.rows.slice(0, 50).map(r => Math.min(String(r[i] ?? '').length, 40))) + 2);
      const sum = weights.reduce((a, c) => a + c, 0);
      const ws = weights.map(w => (w / sum) * total);
      const size = n > 9 ? 7 : 8;
      const head = () => { ensure(18); rect(M, y - 4, total, 15, color.map(c => 0.85 + c * 0.15)); let x = M; b.headers.forEach((h, i) => { T(x + 2, y, size, fit(h, ws[i] - 4, size, true), true); x += ws[i]; }); y -= 16; };
      head();
      b.rows.forEach((r, ri) => {
        if (y - 13 < M + 20) { newPage(); head(); }
        if (ri % 2) rect(M, y - 4, total, 13, [0.965, 0.97, 0.98]);
        let x = M;
        r.forEach((v, i) => {
          const s = v == null ? '' : String(v);
          const num = typeof v === 'number' || /^-?[\d\s ]+([,.]\d+)?\s?(€|%)?$/.test(s);
          const t = fit(typeof v === 'number' ? v.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) : s, ws[i] - 4, size, b.boldRows && b.boldRows.includes(ri));
          T(num ? x + ws[i] - 2 - width(t, size) : x + 2, y, size, t, b.boldRows && b.boldRows.includes(ri));
          x += ws[i];
        });
        y -= 13;
      });
      line(M, y + 9, M + total, y + 9);
      y -= 8;
    } else if (b.type === 'space') y -= b.h || 10;
  }
  pages.push(ops);
  // Pied de page
  const footer = opts.footer || `${opts.company || ''} — édité le ${new Date().toLocaleString('fr-FR')}`;
  pages.forEach((p, i) => { p.push(`BT /F1 7 Tf 0.4 0.4 0.4 rg ${M} 18 Td (${enc(footer)}) Tj ET`, `BT /F1 7 Tf 0.4 0.4 0.4 rg ${W - M - 40} 18 Td (${enc(`Page ${i + 1} / ${pages.length}`)}) Tj ET`); });

  const objs = [];
  const add = s => { objs.push(s); return objs.length; };
  const catalog = add('');
  const pagesObj = add('');
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids = [];
  for (const p of pages) {
    const content = Buffer.from(p.join('\n'), 'latin1');
    const c = add(`<< /Length ${content.length} >>\nstream\n${content.toString('latin1')}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${W} ${Hh}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

module.exports = { document };
