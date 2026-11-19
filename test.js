import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { dedupe, leadKey, mergeTargets, verifyInit, kommoCsv, KOMMO_HEADER, parseTargets, reportPdf, sameCo, parseCsv } from './lib.js';
const lead = { id: 'a', name: 'Sven', tgHandle: '@sven', position: 'PM', company: 'Solflare', priority: 'High', description: 'group; open', createdAt: '2026-11-16T10:05:00', event: 'Breakpoint 2026' };
const csv = kommoCsv([lead], 'Kristin');
const rows = parseCsv(csv);
assert.equal(rows[0].length, 30); assert.equal(rows[1].length, 30); assert.deepEqual(rows[0], KOMMO_HEADER);
assert.equal(rows[1][5], 'Breakpoint 2026'); assert.equal(rows[1][11], 'Outreached'); assert.equal(rows[1][2], 'Kristin');
assert.equal(rows[1][3], '11/16/2026 10:05 AM'); assert.equal(rows[1][6], 'group; open');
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
const sign = (fields, tok) => { const str = Object.entries(fields).map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const hash = createHmac('sha256', createHmac('sha256', 'WebAppData').update(tok).digest()).update(str).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString(); };
const f = { auth_date: '1000', user: JSON.stringify({ id: 42 }) };
assert.ok(verifyInit(sign(f, 'T'), 'T', 42, 1500));
assert.ok(!verifyInit(sign(f, 'T'), 'T', 43, 1500));          // not the owner
assert.ok(!verifyInit(sign(f, 'X'), 'T', 42, 1500));          // wrong signature
assert.ok(!verifyInit(sign(f, 'T'), 'T', 42, 1000 + 86401));  // expired
assert.ok(!verifyInit('', 'T', 42));
console.log('ok');
