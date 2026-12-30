import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { cleanContacts, parseContacts, dedupe, leadKey, mergeTargets, verifyInit, kommoCsv, KOMMO_HEADER, parseTargets, reportPdf, sameCo, parseCsv } from './lib.js';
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
import { parseDeal, funnel } from './lib.js';
assert.deepEqual(parseDeal('500k, 50bps, 30%, 60d'), { volume: 500000, margin: 0.5, prob: 30, days: 60 });
assert.deepEqual(parseDeal('1,000,000 100'), { volume: 1000000, margin: 1 });
assert.deepEqual(parseDeal('500k'), { volume: 500000, margin: 0.35 });
for (const bad of ['', '500k 0.35', '500k 20000', '500k 35 101', 'abc 1', '500000,100 35', '5 5 5 5 5']) assert.equal(parseDeal(bad), null, bad);
const D = (deal, status) => ({ deal, status, createdAt: '2026-11-01', closedAt: '2026-11-11' });
const fn = funnel([D({ volume: 1e6, margin: 1, prob: 50, days: 30 }), D({ volume: 1e6, margin: 1, prob: 10, days: 90 }), D({ volume: 5, margin: 1 }, 'lost')]);
assert.deepEqual([fn.deals, fn.worth, fn.prob, fn.expected, fn.days], [2, 20000, 30, 6000, 40]);
const hist = [...Array(3).fill(D({ volume: 100, margin: 1 }, 'won')), ...Array(2).fill(D({ volume: 100, margin: 1 }, 'lost'))];
const h2 = funnel([D({ volume: 10000, margin: 1 })], hist);      // history: 3/5 won, 10 days to close
assert.deepEqual([h2.expected, h2.days], [60, 10]);
import { dealFromForm } from './lib.js';
assert.deepEqual(dealFromForm({ volume: '600k', share: '33', margin: '50', prob: '15', days: '90' }), { deal: { volume: 198000, margin: 0.5, prob: 15, days: 90 } });
assert.equal(dealFromForm({ users: '20k' }).deal.volume, 600000);
const saved = { volume: 500000, margin: 0.4, prob: 40, days: 45 };
assert.deepEqual(dealFromForm({ volume: '', share: '33', margin: '', prob: '', days: '' }, saved).deal, saved);   // blank changes nothing
assert.deepEqual(dealFromForm({ prob: '60' }, saved).deal, { ...saved, prob: 60 });
assert.deepEqual(dealFromForm({ share: '33', prob: '5', margin: '' }), {});                                      // no volume, no deal
assert.ok(dealFromForm({ volume: 'lots' }).error); assert.ok(dealFromForm({ volume: '5k', margin: '0.35' }).error);
assert.equal(dealFromForm({ volume: '5k' }).deal.margin, 0.35);                // default 35 bps
assert.equal(dealFromForm({ volume: '5k', margin: '20' }).deal.margin, 0.2);   // typed one wins
assert.equal(dealFromForm({ volume: '9m', margin: '' }, saved).deal.margin, 0.4);
import { editLead } from './lib.js';
const old = { id: 'o', name: 'Old', tgHandle: '@old', priority: 'High' };
const same = { ...old };
editLead(same, { name: 'Old', position: '', company: '', description: '', priority: 'High', contacts: [{ type: 'telegram', value: '@old' }] });
assert.deepEqual(same, old);                                   // saving without changes writes nothing
editLead(same, { name: '  ', company: 'Acme' });
assert.deepEqual(same, { ...old, company: 'Acme' });           // a blank name is ignored
console.log('ok');
