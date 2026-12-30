// Pure helpers: CSV in/out, target matching, report. No Telegram here so test.js can run them.
export const KOMMO_HEADER = ['Lead title', 'Lead sale', 'Responsible user', 'Created on (lead)', 'Created by (lead)', 'Lead Tags',
  'Lead Note', 'Lead Note', 'Lead Note', 'Lead Note', 'Lead Note', 'Lead status', 'Contact fullname', 'Company name', 'Position',
  'Company address', 'Web (company)', 'Work phone (contact)', 'Home phone (contact)', 'Fax (contact)', 'Other phone (contact)',
  'Work email (contact)', 'Private email (contact)', 'Other email (contact)', 'ICQ (contact)', 'Jabber (contact)',
  'Google Talk (contact)', 'Skype (contact)', 'MSN (contact)', 'Other IM (contact)'];

// Kommo's importer breaks on line breaks inside a cell: flatten every cell. Tags can't contain commas.
const flat = (v) => String(v ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
export const kommoTag = (s) => flat(s).replace(/,/g, ' ').replace(/\s+/g, ' ').trim();   // emoji kept; commas would split the tag
const q = (v) => { v = flat(v); return /[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
const kdate = (iso) => {
  const d = new Date(iso), p = (n) => String(n).padStart(2, '0'), h = d.getHours() % 12 || 12;
  return `${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()} ${h}:${p(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
};

export const CONTACT_TYPES = ['telegram', 'whatsapp', 'email', 'phone', 'other'];
export const ICON = { telegram: '📱', whatsapp: '💬', email: '✉️', phone: '📞', other: '🔗' };
const tgNorm = (v) => { v = String(v).trim().replace(/^(https?:\/\/)?(www\.)?t(elegram)?\.me\//i, '').replace(/^@/, ''); return v ? '@' + v : ''; };
/** Sanitise [{type, value}]: known types only, normalised values, no empties or repeats, max 8. */
export function cleanContacts(arr) {
  const out = [], seen = new Set();
  for (const c of Array.isArray(arr) ? arr : []) {
    const type = CONTACT_TYPES.includes(c?.type) ? c.type : 'other';
    let v = String(c?.value ?? '').trim().slice(0, 100);
    if (type === 'telegram') v = tgNorm(v); else if (type === 'email') v = v.toLowerCase();
    if (!v || seen.has(type + v.toLowerCase())) continue;
    seen.add(type + v.toLowerCase()); out.push({ type, value: v });
  }
  return out.slice(0, 8);
}
/** Free text → contacts. One per line / comma: "telegram @x", "email a@b.co", "+44 7…" (type auto-detected when omitted). */
export function parseContacts(text) {
  return cleanContacts(String(text).split(/[\n;,]+/).map((p) => p.trim()).filter(Boolean).map((p) => {
    const m = p.match(/^(telegram|tg|whatsapp|wa|email|mail|phone|tel|other)\s*[:\s]\s*(.+)$/i);
    if (m) { const t = m[1].toLowerCase(); return { type: { tg: 'telegram', wa: 'whatsapp', mail: 'email', tel: 'phone' }[t] || t, value: m[2] }; }
    if (/^@|t\.me\//i.test(p)) return { type: 'telegram', value: p };
    if (/^\S+@\S+\.\S+$/.test(p)) return { type: 'email', value: p };
    if (/^\+?[\d\s().-]{6,}$/.test(p)) return { type: 'whatsapp', value: p };
    return { type: 'other', value: p };
  }));
}
/** A lead's contacts; leads saved before this feature only have tgHandle. */
export const contactsOf = (l) => (l.contacts ? l.contacts : l.tgHandle ? [{ type: 'telegram', value: l.tgHandle }] : []);
export const contactsText = (l) => contactsOf(l).map((c) => `${c.type}: ${c.value}`).join(', ');

/** Identity of a lead: first telegram / email / phone, else name + company. */
export const leadKey = (l) => {
  const cs = contactsOf(l);
  const c = ['telegram', 'email', 'whatsapp', 'phone'].map((t) => cs.find((x) => x.type === t)).find(Boolean);
  if (c) return c.type + ':' + (c.type === 'whatsapp' || c.type === 'phone' ? c.value.replace(/\D/g, '') : c.value.toLowerCase().replace(/^@/, ''));
  return String(l.name || '').toLowerCase().replace(/[^a-z0-9]/g, '') + '|' + String(l.company || '').toLowerCase().replace(/[^a-z0-9]/g, '');
};
export const dedupe = (leads) => { const seen = new Set(); return leads.filter((l) => !seen.has(leadKey(l)) && seen.add(leadKey(l))); };

/** Kommo import CSV (semicolon-delimited, same columns as import_example_leads_beta). Tag = event name, stage = Outreach sent. */
export function kommoCsv(leads, responsible) {
  const rows = dedupe(leads).map((l) => {
    const r = Array(KOMMO_HEADER.length).fill('');
    // ONE note (priority first). Contacts are only repeated in it when the columns can't hold them all.
    const cs = contactsOf(l);
    const extra = cs.some((c) => c.type === 'other') || CONTACT_TYPES.some((t) => cs.filter((c) => c.type === t).length > 1);
    const note = [l.priority && `Priority: ${l.priority}`, flat(l.description), extra && `Contacts: ${contactsText(l)}`].filter(Boolean).join(' | ');
    r[0] = l.company || l.name; r[2] = responsible; r[3] = kdate(l.createdAt); r[4] = responsible;
    r[5] = kommoTag(l.event);                                // tag = event name (no emoji / commas)
    r[6] = note;
    r[11] = 'Outreach sent'; r[12] = l.name; r[13] = l.company; r[14] = l.position;
    // Kommo columns: phone → Work phone, whatsapp → Other phone, email → Work email, telegram → Other IM (several values: comma-joined)
    const put = (col, t) => { r[col] = contactsOf(l).filter((c) => c.type === t).map((c) => c.value).join(', '); };
    put(17, 'phone'); put(20, 'whatsapp'); put(21, 'email'); put(29, 'telegram');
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
export function parseTargets(text, noHeader = false) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const h = rows[0].map((x) => x.trim().toLowerCase());
  const find = (...ks) => h.findIndex((x) => ks.some((k) => x.includes(k)));
  const hasHeader = !noHeader && find('company', 'name', 'fit', 'score') !== -1;
  let [ci, fi, ni] = hasHeader ? [find('company', 'name'), find('fit', 'score'), find('note')] : [0, 1, 2];
  if (ci === -1) ci = 0;
  return rows.slice(hasHeader ? 1 : 0).map((r) => ({
    company: (r[ci] || '').trim(), fit: Number(String(r[fi] ?? '').replace(/[^\d.]/g, '')) || 0, notes: ni >= 0 ? (r[ni] || '').trim() : '',
  })).filter((t) => t.company);
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const sameCo = (a, b) => { a = norm(a); b = norm(b); return !!a && !!b && (a === b || (Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a)))); };
/** Add `incoming` targets onto `existing`: same company (fuzzy) → update fit/notes if given, else append. */
export function mergeTargets(existing, incoming) {
  const out = existing.map((t) => ({ ...t })); let added = 0, updated = 0;
  for (const n of incoming) {
    const t = out.find((x) => sameCo(x.company, n.company));
    if (!t) { out.push({ ...n }); added++; continue; }
    if ((n.fit && n.fit !== t.fit) || (n.notes && n.notes !== t.notes)) updated++;
    t.fit = n.fit || t.fit; t.notes = n.notes || t.notes;
  }
  return { targets: out, added, updated };
}
export const fitOf = (lead, targets) => targets.find((t) => sameCo(t.company, lead.company)) || null;

// ---------- deal funnel: worth x close probability = new revenue, after weighted time to close ----------
const DEF_PROB = 20, DEF_DAYS = 90;   // assumptions until there is history: tune to your numbers
export const DEF_BPS = 35;            // default margin in basis points (35 = 0.35%)

/** "500k 35 30 60" = monthly volume USD, [margin bps], [close probability %], [days to close]. Invalid → null. */
export function parseDeal(text) {
  const p = String(text).trim().split(/\s*[;|]\s*|,?\s+/);
  if (p.length > 4) return null;
  const n = p.map((x, i) => {
    let v = x.toLowerCase().replace(/^\$/, '').replace(/(bps|[%d])$/, '');
    if (/^\d{1,3}(,\d{3})+$/.test(v)) v = v.replace(/,/g, '');
    const m = v.match(/^(\d+(?:\.\d+)?)([km]?)$/);
    return m && (i === 0 || !m[2]) ? Number(m[1]) * ({ k: 1e3, m: 1e6 }[m[2]] || 1) : NaN;
  });
  const [volume, bps = DEF_BPS, prob, days] = n;
  if (n.some(Number.isNaN) || !volume || !(bps >= 1 && bps <= 10000) || prob > 100) return null;   // under 1 bps = typed a percent by mistake
  return { volume, margin: bps / 100, ...(prob !== undefined && { prob }), ...(days !== undefined && { days }) };
}
export const STAGES = [[5, 'Chat'], [15, 'Pain/pricing'], [30, 'Decision maker'], [60, 'Testing/terms'], [85, 'Agreed']];
const PER_USER = 30;   // assumption: $ swapped per monthly user (5% swap × $300 × 2 a month)
const amount = (s) => { const m = String(s ?? '').replace(/[$,%\s]/g, '').toLowerCase().match(/^(\d+(?:\.\d+)?)([km]?)$/); return m ? Number(m[1]) * ({ k: 1e3, m: 1e6 }[m[2]] || 1) : NaN; };
/** Form fields → deal, merged over `old`: a blank field never changes a saved value. Margin arrives in bps, is stored in %. */
export function dealFromForm(d, old) {
  const given = (k) => String(d[k] ?? '').trim() !== '';
  const out = { ...old };
  if (given('volume') || given('users')) {
    const total = given('volume') ? amount(d.volume) : amount(d.users) * PER_USER;
    const v = Math.round((total * (given('share') ? amount(d.share) : 100)) / 100);
    if (!(v > 0)) return { error: 'check volume / users, e.g. 500k' };
    out.volume = v;
  }
  if (!out.volume) return {};   // no volume, no deal
  if (given('margin')) {
    const bps = amount(d.margin);
    if (!(bps >= 1 && bps <= 10000)) return { error: 'margin is in bps, e.g. 35 = 0.35%' };
    out.margin = bps / 100;
  } else out.margin ??= DEF_BPS / 100;
  for (const k of ['prob', 'days']) if (given(k)) { const n = amount(d[k]); if (!(n >= 0 && (k === 'days' || n <= 100))) return { error: 'check ' + k }; out[k] = n; }
  return { deal: out };
}
export const worth = (d) => (d.volume * d.margin) / 100;   // estimated monthly
export const usd = (n) => '$' + (n >= 1e6 ? +(n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? +(n / 1e3).toFixed(1) + 'k' : Math.round(n));

/** Probability / days for deals that don't set their own: your history once it exists. */
export function defaults(all) {
  const closed = all.filter((l) => l.deal && l.status), won = closed.filter((l) => l.status === 'won');
  return {
    prob: closed.length >= 5 ? Math.round((100 * won.length) / closed.length) : DEF_PROB,
    days: won.length >= 3 ? Math.round(won.reduce((s, l) => s + (new Date(l.closedAt) - new Date(l.createdAt)) / 864e5, 0) / won.length) : DEF_DAYS,
  };
}
export function funnel(leads, all = leads) {
  const def = defaults(all), open = leads.filter((l) => l.deal && !l.status);
  let total = 0, expected = 0, wdays = 0;
  for (const { deal } of open) {
    const w = worth(deal), e = (w * (deal.prob ?? def.prob)) / 100;
    total += w; expected += e; wdays += e * (deal.days ?? def.days);
  }
  const won = leads.filter((l) => l.deal && l.status === 'won');
  return { deals: open.length, worth: total, prob: total ? Math.round((100 * expected) / total) : 0, expected, days: expected ? Math.round(wdays / expected) : 0,
    won: won.length, wonWorth: won.reduce((s, l) => s + worth(l.deal), 0) };
}
export const funnelText = (f) => `${f.deals} open deal${f.deals === 1 ? '' : 's'} · worth ${usd(f.worth)}/mo × ${f.prob}% = ${usd(f.expected)}/mo new revenue` +
  (f.deals ? ` after ~${f.days} days` : '') + (f.won ? ` · won ${f.won} (${usd(f.wonWorth)}/mo)` : '');

const HIGH = 70;   // fit score at/above which a target counts as "high fit"
export const dayOf = (lead, ev) => Math.max(1, Math.floor((new Date(lead.createdAt) - new Date(ev.start + 'T00:00:00')) / 864e5) + 1);

import pdfmake from 'pdfmake';
const font = (f) => new URL(`./node_modules/pdfmake/fonts/Roboto/Roboto-${f}.ttf`, import.meta.url).pathname;
pdfmake.setFonts({ Roboto: { normal: font('Regular'), bold: font('Medium'), italics: font('Italic'), bolditalics: font('MediumItalic') } });

/** PDF report (Buffer), modelled on the Breakpoint conference report: top line, leads by fit, missed targets, all contacts. */
export async function reportPdf(ev, leads, responsible, history = leads) {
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
  const table = (head, widths, rows) => ({ table: { headerRows: 1, widths, body: [head.map((t) => ({ text: t, style: 'th' })), ...rows.map((r) => r.map(String))] },
    layout: 'lightHorizontalLines', fontSize: 9, margin: [0, 0, 0, 6] });
  const h = (t) => ({ text: t, style: 'h', margin: [0, 14, 0, 6] });
  const doc = {
    pageMargins: [36, 36, 36, 40], defaultStyle: { font: 'Roboto', fontSize: 10 },
    styles: { th: { bold: true, fontSize: 8, color: '#555555' }, h: { bold: true, fontSize: 9, color: '#555555', characterSpacing: 1 } },
    footer: (p, n) => ({ text: `${p} / ${n}`, alignment: 'center', fontSize: 8, color: '#888888' }),
    content: [
      { text: `${ev.name}: Conference Report`, fontSize: 20, bold: true },
      { text: `${ev.start} to ${ev.end} · ${responsible}`, color: '#666666', margin: [0, 2, 0, 0] },
      h('TOP LINE'), { text: top, lineHeight: 1.25 },
      h('FUNNEL'), { text: funnelText(funnel(leads, history)), lineHeight: 1.25 },
      h(`LEADS MET (${cos.length}), BY FIT`),
      table(['Company', 'Contact', 'Days', 'Fit', 'Where it stands'], [85, 100, 40, 28, '*'],
        cos.map((c) => [c.company, c.ls.map((l) => l.name).join('; '), c.days.map((d) => 'D' + d).join(' '), c.fit ?? '-', c.ls.map((l) => l.description).filter(Boolean).join(' / ')])),
      ...(missed.length ? [h('MISSED TARGETS'), table(['Company', 'Fit', 'Notes'], [140, 30, '*'], missed.map((t) => [t.company, t.fit, t.notes]))] : []),
      h(`ALL CONTACTS (${leads.length})`),
      table(['Company', 'Contact · Role', 'Contact info', 'Priority', 'Fit', 'Day'], [70, '*', 110, 42, 22, 22],
        leads.map((l) => [l.company, l.name + (l.position ? ' · ' + l.position : ''), contactsOf(l).map((c) => c.value).join(', ') || '-', l.priority, fitOf(l, T)?.fit ?? '-', 'D' + dayOf(l, ev)])),
    ],
  };
  return Buffer.from(await pdfmake.createPdf(doc).getBuffer());
}

/** Plain text → one-page-style PDF (first line is the title). */
export async function textPdf(text) {
  const [title, ...rest] = text.split('\n');
  return Buffer.from(await pdfmake.createPdf({ pageMargins: [36, 36, 36, 40], defaultStyle: { font: 'Roboto', fontSize: 10, lineHeight: 1.25 },
    content: [{ text: title, fontSize: 14, bold: true, margin: [0, 0, 0, 10] }, { text: rest.join('\n') }] }).getBuffer());
}

/** Apply the edit form to a lead: only fields that actually changed are written, so untouched data stays byte-for-byte. */
export function editLead(l, d) {
  for (const k of ['name', 'position', 'company', 'description', 'priority']) {
    if (typeof d[k] !== 'string') continue;
    const v = d[k].trim().slice(0, 4096);
    if ((k === 'name' && !v) || (k === 'priority' && !['High', 'Medium', 'Low'].includes(v))) continue;
    if (v !== String(l[k] ?? '').trim().replace(/\r\n/g, '\n')) l[k] = v;
  }
  if (Array.isArray(d.contacts)) {
    const next = cleanContacts(d.contacts);
    if (JSON.stringify(next) !== JSON.stringify(cleanContacts(contactsOf(l)))) { l.contacts = next; delete l.tgHandle; }
  }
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
