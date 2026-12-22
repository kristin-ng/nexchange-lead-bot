import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { cleanContacts, parseContacts, dedupe, leadKey, mergeTargets, verifyInit, kommoCsv, KOMMO_HEADER, parseTargets, reportPdf, sameCo, parseCsv, dueDaily, dailyReport } from './lib.js';
const lead = { id: 'a', name: 'Sven', tgHandle: '@sven', position: 'PM', company: 'Solflare', priority: 'High', description: 'group; open', createdAt: '2026-11-16T10:05:00', event: 'Breakpoint 2026' };
const csv = kommoCsv([lead], 'Kristin');
const rows = parseCsv(csv);
assert.equal(rows[0].length, 30); assert.equal(rows[1].length, 30); assert.deepEqual(rows[0], KOMMO_HEADER);
assert.equal(rows[1][5], 'Breakpoint 2026'); assert.equal(rows[1][11], 'Outreach sent'); assert.equal(rows[1][2], 'Kristin');
assert.equal(rows[1][3], '11/16/2026 10:05 AM'); assert.equal(rows[1][6], 'Priority: High | group; open'); assert.equal(rows[1][7], '');
const t = parseTargets('Company,Fit,Notes\nSolflare,95,wallet\n"Phantom, Inc",98,\n');
assert.deepEqual(t.map((x) => x.fit), [95, 98]); assert.ok(sameCo('Solflare Wallet', 'solflare'));
const pdf = await reportPdf({ name: 'BP', start: '2026-11-15', end: '2026-11-17', targets: t }, [lead], 'K');
assert.equal(pdf.subarray(0, 5).toString(), '%PDF-'); assert.ok(pdf.length > 1500);
import { writeFileSync } from 'node:fs'; if (process.env.PDF_OUT) writeFileSync(process.env.PDF_OUT, pdf);
const m = mergeTargets(t, parseTargets('Solflare,,new note\nBrave,88\n'));
assert.equal(m.added, 1); assert.equal(m.updated, 1); assert.equal(m.targets.length, 3); assert.equal(m.targets[0].fit, 95); assert.equal(m.targets[0].notes, 'new note');
assert.equal(dedupe([lead, { ...lead, id: 'b', tgHandle: '@SVEN' }, { ...lead, tgHandle: '', name: 'Ann', company: 'X' }, { ...lead, tgHandle: '', name: 'ann', company: 'x ' }]).length, 2);
assert.equal(kommoCsv([lead, { ...lead, id: 'z' }], 'K').trim().split('\n').length, 2);       // header + 1 unique row
assert.equal(parseTargets('Namecheap, 85, hi', true)[0].fit, 85);
assert.deepEqual(parseContacts('@Bob, Bob@Co.com, whatsapp +44 7700 900123, t.me/x'), [{ type: 'telegram', value: '@Bob' }, { type: 'email', value: 'bob@co.com' }, { type: 'whatsapp', value: '+44 7700 900123' }, { type: 'telegram', value: '@x' }]);
assert.equal(cleanContacts([{ type: 'telegram', value: 'a' }, { type: 'telegram', value: '@A' }, { type: 'zz', value: 'q' }, { type: 'email', value: '' }]).length, 2);
const nl = { ...lead, tgHandle: undefined, contacts: [{ type: 'telegram', value: '@sven' }, { type: 'email', value: 's@x.co' }, { type: 'whatsapp', value: '+441' }, { type: 'phone', value: '+442' }] };
const kr = parseCsv(kommoCsv([nl], 'K'))[1];
assert.equal(kr[29], '@sven'); assert.equal(kr[21], 's@x.co'); assert.equal(kr[20], '+441'); assert.equal(kr[17], '+442'); assert.ok(!kr[6].includes('Contacts:'));      // all fit in columns → not repeated
assert.ok(parseCsv(kommoCsv([{ ...nl, contacts: [...nl.contacts, { type: 'other', value: 'x.com/s' }] }], 'K'))[1][6].includes('Contacts:'));
assert.equal(dedupe([lead, nl]).length, 1);      // legacy tgHandle lead and new contacts lead are the same person
// multi-line notes and emoji in the event name are kept and must not break the import
const messy = parseCsv(kommoCsv([{ ...lead, description: 'line1\nline2', event: 'ssf26🇸🇬' }], 'K'));
assert.equal(messy.length, 2); assert.equal(messy[1].length, 30); assert.equal(messy[1][5], 'ssf26🇸🇬'); assert.equal(messy[1][6], 'Priority: High | line1 line2');
assert.ok(!kommoCsv([{ ...lead, description: 'a\nb' }], 'K').slice(0, -1).split('\n').slice(1).some((x) => x === 'b'));
const sign = (fields, tok) => { const str = Object.entries(fields).map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const hash = createHmac('sha256', createHmac('sha256', 'WebAppData').update(tok).digest()).update(str).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString(); };
const f = { auth_date: '1000', user: JSON.stringify({ id: 42 }) };
assert.ok(verifyInit(sign(f, 'T'), 'T', 42, 1500));
assert.ok(!verifyInit(sign(f, 'T'), 'T', 43, 1500));          // not the owner
assert.ok(!verifyInit(sign(f, 'X'), 'T', 42, 1500));          // wrong signature
assert.ok(!verifyInit(sign(f, 'T'), 'T', 42, 1000 + 86401));  // expired
assert.ok(!verifyInit('', 'T', 42));
// daily reminder at 22:00, report for the finished day at midnight, each once
process.env.TZ = 'Asia/Singapore';
const at = (s) => new Date(s + '+08:00');
const sent = { reminded: '2026-11-15', reported: '2026-11-15' };
assert.deepEqual(dueDaily(at('2026-11-16T21:59:00'), sent), { remind: false, report: null });
assert.deepEqual(dueDaily(at('2026-11-16T22:00:00'), sent), { remind: true, report: null });
assert.deepEqual(dueDaily(at('2026-11-16T22:01:00'), { ...sent, reminded: '2026-11-16' }), { remind: false, report: null });
assert.deepEqual(dueDaily(at('2026-11-17T00:00:00'), sent), { remind: false, report: '2026-11-16' });
assert.equal(dueDaily(at('2026-11-17T09:00:00'), { reported: '2026-11-16' }).report, null);
assert.equal(dueDaily(at('2026-12-01T00:00:00'), { reported: '2026-11-29' }).report, '2026-11-30');
const dl = (iso, x = {}) => ({ name: 'A<b>', company: 'Solflare', priority: 'Low', event: 'e', createdAt: at(iso).toISOString(), ...x });
const evs = [{ id: 'e', name: 'BP', targets: t }];
const rep = dailyReport('2026-11-16', [dl('2026-11-16T00:00:00'), dl('2026-11-16T23:59:59', { name: 'Zed', priority: 'High' }), dl('2026-11-17T00:00:00', { name: 'Next' })], evs);
assert.ok(rep.includes('<b>2</b> leads') && rep.includes('A&lt;b&gt;') && rep.includes('fit 95') && !rep.includes('Next') && rep.indexOf('Zed') < rep.indexOf('A&lt;'));
assert.ok(dailyReport('2026-11-18', [], evs).includes('No leads'));
const big = dailyReport('2026-11-16', Array(200).fill(dl('2026-11-16T12:00:00')), evs);
assert.ok(big.length < 4096 && /…and \d+ more/.test(big));
console.log('ok');
