'use strict';
// Exports CSV / XLSX / PDF d'un tableau.
const C = require('../core');
const xlsx = require('../lib/xlsx');
const pdf = require('../lib/pdf');

function csv(headers, rows) {
  const q = v => { if (v == null) return ''; let s = typeof v === 'number' ? String(v).replace('.', ',') : String(v); if (/[;"\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"'; return s; };
  return '﻿' + [headers.map(q).join(';'), ...rows.map(r => r.map(q).join(';'))].join('\r\n') + '\r\n';
}
function render(data, format) {
  const s = C.settings();
  if (format === 'csv') return { buffer: Buffer.from(csv(data.headers, data.rows), 'utf8'), mime: 'text/csv; charset=utf-8', ext: 'csv' };
  if (format === 'xlsx') return { buffer: xlsx.build([{ name: data.title, headers: data.headers, rows: data.rows }]), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' };
  const blocks = [...(data.pre || []), { type: 'table', headers: data.headers, rows: data.rows.map(r => r.map(v => (typeof v === 'number' ? v : v ?? ''))) }, ...(data.post || [])];
  return { buffer: pdf.document({ title: data.title, subtitle: data.subtitle || C.today().split('-').reverse().join('/'), company: s.company_name, logo: s.logo_text, color: s.color_primary, landscape: data.headers.length > 6 || data.landscape, blocks }), mime: 'application/pdf', ext: 'pdf' };
}
module.exports = { render, csv };
