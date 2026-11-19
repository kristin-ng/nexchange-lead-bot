// Pure helpers: CSV in/out, target matching, report. No Telegram here so test.js can run them.
export const KOMMO_HEADER = ['Lead title', 'Lead sale', 'Responsible user', 'Created on (lead)', 'Created by (lead)', 'Lead Tags',
  'Lead Note', 'Lead Note', 'Lead Note', 'Lead Note', 'Lead Note', 'Lead status', 'Contact fullname', 'Company name', 'Position',
  'Company address', 'Web (company)', 'Work phone (contact)', 'Home phone (contact)', 'Fax (contact)', 'Other phone (contact)',
  'Work email (contact)', 'Private email (contact)', 'Other email (contact)', 'ICQ (contact)', 'Jabber (contact)',
  'Google Talk (contact)', 'Skype (contact)', 'MSN (contact)', 'Other IM (contact)'];

const q = (v) => { v = String(v ?? ''); return /[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
const kdate = (iso) => {
  const d = new Date(iso), p = (n) => String(n).padStart(2, '0'), h = d.getHours() % 12 || 12;
  return `${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()} ${h}:${p(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
};

/** Kommo import CSV (semicolon-delimited, same columns as import_example_leads_beta). Tag = event name, stage = Outreached. */
export function kommoCsv(leads, responsible) {
  const rows = leads.map((l) => {
    const r = Array(KOMMO_HEADER.length).fill('');
    const notes = [l.description, l.priority && `Priority: ${l.priority}`, l.tgHandle && `Telegram: ${l.tgHandle}`].filter(Boolean);
    r[0] = l.company || l.name; r[2] = responsible; r[3] = kdate(l.createdAt); r[4] = responsible;
    r[5] = (l.event || '').replace(/,/g, ' ');            // Kommo splits tags on commas
    notes.forEach((n, i) => { r[6 + i] = n; });
    r[11] = 'Outreached'; r[12] = l.name; r[13] = l.company; r[14] = l.position; r[29] = l.tgHandle;
    return r;
  });
  return [KOMMO_HEADER, ...rows].map((r) => r.map(q).join(';')).join('\n') + '\n';
}

/** Minimal CSV parser: auto-detects , ; or tab, handles "quoted, fields". */
export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/)[0] || '';
  const d = [';', '\t', ','].map((c) => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], f = '', inq = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inq) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else inq = false; } else f += c; }
    else if (c === '"') inq = true;
    else if (c === d) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** Target list CSV → [{company, fit, notes}]. Headers optional: company/name, fit/score, notes. */
export function parseTargets(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const h = rows[0].map((x) => x.trim().toLowerCase());
  const find = (...ks) => h.findIndex((x) => ks.some((k) => x.includes(k)));
  const hasHeader = find('company', 'name', 'fit', 'score') !== -1;
  let [ci, fi, ni] = hasHeader ? [find('company', 'name'), find('fit', 'score'), find('note')] : [0, 1, 2];
  if (ci === -1) ci = 0;
  return rows.slice(hasHeader ? 1 : 0).map((r) => ({
    company: (r[ci] || '').trim(), fit: Number(String(r[fi] ?? '').replace(/[^\d.]/g, '')) || 0, notes: ni >= 0 ? (r[ni] || '').trim() : '',
  })).filter((t) => t.company);
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const sameCo = (a, b) => { a = norm(a); b = norm(b); return !!a && !!b && (a === b || (Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a)))); };
export const fitOf = (lead, targets) => targets.find((t) => sameCo(t.company, lead.company)) || null;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const HIGH = 70;   // fit score at/above which a target counts as "high fit"
export const dayOf = (lead, ev) => Math.max(1, Math.floor((new Date(lead.createdAt) - new Date(ev.start + 'T00:00:00')) / 864e5) + 1);

/** Printable HTML report (open → Print → Save as PDF), modelled on the Breakpoint conference report. */
export function reportHtml(ev, leads, responsible) {
  const T = ev.targets || [];
  const by = new Map();                                         // company → leads
  for (const l of leads) { const k = norm(l.company) || 'x' + l.id; by.set(k, [...(by.get(k) || []), l]); }
  const cos = [...by.values()].map((ls) => ({ company: ls[0].company || ls[0].name, ls, fit: fitOf(ls[0], T)?.fit ?? null,
    days: [...new Set(ls.map((l) => dayOf(l, ev)))].sort() })).sort((a, b) => (b.fit ?? -1) - (a.fit ?? -1));
  const metT = T.filter((t) => leads.some((l) => sameCo(t.company, l.company)));
  const missed = T.filter((t) => !metT.includes(t)).sort((a, b) => b.fit - a.fit);
  const highMet = metT.filter((t) => t.fit >= HIGH).sort((a, b) => b.fit - a.fit);
  const highMissed = missed.filter((t) => t.fit >= HIGH);
  const nDays = Math.max(1, Math.round((new Date(ev.end) - new Date(ev.start)) / 864e5) + 1);
  const pr = (p) => leads.filter((l) => l.priority === p).length;
  const top = `${cos.length} companies met over ${nDays} day${nDays > 1 ? 's' : ''}; ${leads.length} contacts in total. ` +
    (T.length ? `${metT.length} of ${T.length} target companies reached (${Math.round(100 * metT.length / T.length)}%). ` : 'No target list uploaded, so fit is not scored. ') +
    (highMet.length ? `${highMet.length} high fit met: ${highMet.map((t) => t.company).join(', ')}. ` : '') +
    (highMissed.length ? `Biggest misses: ${highMissed.slice(0, 5).map((t) => `${t.company} (fit ${t.fit})`).join(', ')}. ` : '') +
    `Priority: ${pr('High')} high, ${pr('Medium')} medium, ${pr('Low')} low.`;
  const th = (...c) => `<tr>${c.map((x) => `<th>${x}</th>`).join('')}</tr>`;
  const td = (...c) => `<tr>${c.map((x) => `<td>${x}</td>`).join('')}</tr>`;
  return `<!doctype html><meta charset="utf-8"><title>${esc(ev.name)} report</title>
<style>body{font:14px/1.45 system-ui,sans-serif;max-width:900px;margin:32px auto;padding:0 16px;color:#111}h1{margin:0}h2{font-size:12px;letter-spacing:.08em;margin:28px 0 8px;color:#555}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #ddd;vertical-align:top}th{font-size:11px;color:#555}.sub{color:#666}</style>
<h1>${esc(ev.name)}: Conference Report</h1><div class="sub">${esc(ev.start)} to ${esc(ev.end)} · ${esc(responsible)}</div>
<h2>TOP LINE</h2><p>${esc(top)}</p>
<h2>LEADS MET (${cos.length}), BY FIT</h2><table>${th('Company', 'Contact', 'Days', 'Fit', 'Where it stands')}${cos.map((c) =>
    td(esc(c.company), esc(c.ls.map((l) => l.name).join('; ')), c.days.map((d) => 'D' + d).join(' '), c.fit ?? '–', esc(c.ls.map((l) => l.description).filter(Boolean).join(' / ')))).join('')}</table>
${missed.length ? `<h2>MISSED TARGETS</h2><table>${th('Company', 'Fit', 'Notes')}${missed.map((t) => td(esc(t.company), t.fit, esc(t.notes))).join('')}</table>` : ''}
<h2>ALL CONTACTS (${leads.length})</h2><table>${th('Company', 'Contact · Role', 'Telegram', 'Priority', 'Fit', 'Day')}${leads.map((l) =>
    td(esc(l.company), esc(l.name + (l.position ? ' · ' + l.position : '')), esc(l.tgHandle || '–'), esc(l.priority), fitOf(l, T)?.fit ?? '–', 'D' + dayOf(l, ev))).join('')}</table>`;
}

import { createHmac } from 'node:crypto';
/** Validate Telegram Mini App initData (HMAC, per core.telegram.org/bots/webapps) and that it's from `ownerId`. */
export function verifyInit(initData, token, ownerId, now = Date.now() / 1000) {
  const p = new URLSearchParams(initData || '');
  const hash = p.get('hash'); p.delete('hash');
  if (!hash) return false;
  const str = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  if (createHmac('sha256', secret).update(str).digest('hex') !== hash) return false;
  let user = {}; try { user = JSON.parse(p.get('user') || '{}'); } catch {}
  return now - Number(p.get('auth_date')) < 86400 && user.id === ownerId;
}
