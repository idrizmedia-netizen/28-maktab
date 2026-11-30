'use strict';
/* Oylik hisobot PDF (pdfkit). Shrift: _fontdata.js (lotin/kirill + ʻ ʼ belgilari). Hech qanday tashqi manba kerak emas. */
const PDFDocument = require('pdfkit');
const FONT = require('./_fontdata');

const NAVY = '#143A7B', GOLD = '#F2B632', INK = '#1B2A41', MUTED = '#6B7A90', LINE = '#DCE3EE', SOFT = '#F1F5FB', GREEN = '#1E7A4F', RED = '#B3261E';
const W = 595.28, H = 841.89, M = 36, CW = W - 2 * M;

function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }

function section(doc, title, y) {
  doc.rect(M, y + 1, 4, 14).fill(GOLD);
  doc.font('B').fontSize(12).fillColor(NAVY).text(title, M + 12, y, { lineBreak: false });
  return y + 24;
}
function kpi(doc, x, y, w, big, label, color) {
  doc.roundedRect(x, y, w, 62, 10).fill(SOFT);
  doc.font('B').fontSize(24).fillColor(color || NAVY).text(String(big), x + 12, y + 10, { width: w - 24, lineBreak: false });
  doc.font('R').fontSize(8.8).fillColor(MUTED).text(label, x + 12, y + 41, { width: w - 24, height: 22 });
}
function bars(doc, x, y, w, rows, color) {
  const max = Math.max(1, ...rows.map((r) => r.n)), lblW = 150, valW = 36, rowH = 21, tw = w - lblW - valW;
  rows.forEach((r, i) => {
    const yy = y + i * rowH;
    doc.font('R').fontSize(9.6).fillColor(INK).text(clip(r.k, 34), x, yy + 4, { width: lblW - 8, height: 12, lineBreak: false, ellipsis: true });
    doc.roundedRect(x + lblW, yy + 3, tw, 12, 6).fill(SOFT);
    doc.roundedRect(x + lblW, yy + 3, Math.max(8, tw * r.n / max), 12, 6).fill(color || NAVY);
    doc.font('B').fontSize(9.6).fillColor(INK).text(String(r.n), x + w - valW + 8, yy + 4, { width: valW - 8, lineBreak: false });
  });
  return y + rows.length * rowH;
}
function columns(doc, x, y, w, h, vals) {
  const n = vals.length, max = Math.max(1, ...vals), gap = 3, bw = (w - gap * (n - 1)) / n;
  doc.moveTo(x, y + h).lineTo(x + w, y + h).lineWidth(0.8).strokeColor(LINE).stroke();
  vals.forEach((v, i) => {
    const bx = x + i * (bw + gap), bh = v ? Math.max(3, (h - 14) * v / max) : 0;
    if (bh) { doc.roundedRect(bx, y + h - bh, bw, bh, Math.min(3, bw / 2)).fill(v === max ? GOLD : NAVY); doc.font('B').fontSize(7.5).fillColor(INK).text(String(v), bx - 4, y + h - bh - 10, { width: bw + 8, align: 'center', lineBreak: false }); }
    if ((i + 1) % 5 === 0 || i === 0 || i === n - 1) doc.font('R').fontSize(7.5).fillColor(MUTED).text(String(i + 1), bx - 4, y + h + 4, { width: bw + 8, align: 'center', lineBreak: false });
  });
  return y + h + 18;
}

/* d = { label, total, seen, byKind:[{k,n}], byClass:[{k,n}], byReason:[{k,n}], byDay:[n...], prevTotal, school, footer } */
function monthlyPdf(d) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: 'Oylik hisobot — ' + d.label, Author: d.school || '28-maktab' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    doc.registerFont('R', Buffer.from(FONT.regular, 'base64')); doc.registerFont('B', Buffer.from(FONT.bold, 'base64'));
    // sarlavha
    doc.rect(0, 0, W, 112).fill(NAVY); doc.rect(0, 112, W, 6).fill(GOLD);
    doc.font('B').fontSize(26).fillColor('#FFFFFF').text('Oylik hisobot', M, 30, { lineBreak: false });
    doc.font('R').fontSize(14).fillColor('#F2D48A').text(cap(d.label) + ' · ogohlantirish va boshqa xatlar', M, 66, { lineBreak: false });
    doc.font('B').fontSize(13).fillColor('#FFFFFF').text((d.school || '28-maktab').toUpperCase(), M, 34, { width: CW, align: 'right', lineBreak: false });
    doc.font('R').fontSize(9).fillColor('#BFD0EE').text('TARBIYA · BILIM · KELAJAK', M, 54, { width: CW, align: 'right', lineBreak: false });
    // ko'rsatkichlar
    let y = 140;
    const seenPct = d.total ? Math.round(1000 * d.seen / d.total) / 10 : 0, diff = d.prevTotal ? Math.round(100 * (d.total - d.prevTotal) / d.prevTotal) : null;
    const kw = (CW - 3 * 10) / 4;
    kpi(doc, M, y, kw, d.total, 'Jami xat (shu oy)');
    kpi(doc, M + (kw + 10), y, kw, seenPct + '%', 'Ota-ona ko‘rgan xatlar (' + d.seen + ' ta)', seenPct >= 70 ? GREEN : (seenPct >= 40 ? NAVY : RED));
    kpi(doc, M + 2 * (kw + 10), y, kw, d.byClass.length, 'Xat berilgan sinflar soni');
    kpi(doc, M + 3 * (kw + 10), y, kw, diff === null ? '—' : (diff > 0 ? '+' : '') + diff + '%', diff === null ? 'O‘tgan oy ma’lumoti yo‘q' : 'O‘tgan oyga nisbatan (' + d.prevTotal + ' ta edi)', diff === null ? MUTED : (diff > 0 ? RED : GREEN));
    y += 62 + 24;
    // sinflar
    y = section(doc, 'Eng ko‘p xat olgan sinflar', y);
    y = bars(doc, M, y, CW, d.byClass.slice(0, 7), NAVY) + 10;
    // turlar
    if (d.byKind.length) { y = section(doc, 'Xat turlari', y); y = bars(doc, M, y, CW, d.byKind.slice(0, 4), GOLD) + 10; }
    // sabablar
    y = section(doc, 'Eng ko‘p uchragan sabablar', y);
    const rs = d.byReason.slice(0, 6), tot = Math.max(1, d.total);
    rs.forEach((r, i) => {
      const yy = y + i * 24;
      if (i % 2 === 0) doc.roundedRect(M, yy - 3, CW, 24, 6).fill(SOFT);
      doc.font('B').fontSize(9.6).fillColor(NAVY).text(String(i + 1), M + 8, yy + 4, { width: 16, lineBreak: false });
      doc.font('R').fontSize(9.4).fillColor(INK).text(clip(r.k, 96), M + 28, yy + 4, { width: CW - 28 - 90, height: 12, lineBreak: false, ellipsis: true });
      doc.font('B').fontSize(9.6).fillColor(INK).text(r.n + ' ta · ' + (Math.round(1000 * r.n / tot) / 10) + '%', M + CW - 86, yy + 4, { width: 80, align: 'right', lineBreak: false });
    });
    y += rs.length * 24 + 10;
    // kunlar
    if (y < H - 130) { y = section(doc, 'Kunlar bo‘yicha', y); y = columns(doc, M, y + 8, CW, 70, d.byDay); }
    // pastki qism
    doc.moveTo(M, H - 40).lineTo(W - M, H - 40).lineWidth(0.6).strokeColor(LINE).stroke();
    doc.font('R').fontSize(8).fillColor(MUTED).text((d.footer || 'Avtomatik hisobot') + ' · ' + new Date().toISOString().slice(0, 10), M, H - 32, { width: CW, lineBreak: false });
    doc.end();
  });
}
module.exports = { monthlyPdf };
