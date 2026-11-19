import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { verifyInit, kommoCsv, KOMMO_HEADER, parseTargets, reportHtml, sameCo, parseCsv } from './lib.js';
const lead = { id: 'a', name: 'Sven', tgHandle: '@sven', position: 'PM', company: 'Solflare', priority: 'High', description: 'group; open', createdAt: '2026-11-16T10:05:00', event: 'Breakpoint 2026' };
const csv = kommoCsv([lead], 'Kristin');
const rows = parseCsv(csv);
assert.equal(rows[0].length, 30); assert.equal(rows[1].length, 30); assert.deepEqual(rows[0], KOMMO_HEADER);
assert.equal(rows[1][5], 'Breakpoint 2026'); assert.equal(rows[1][11], 'Outreached'); assert.equal(rows[1][2], 'Kristin');
assert.equal(rows[1][3], '11/16/2026 10:05 AM'); assert.equal(rows[1][6], 'group; open');
const t = parseTargets('Company,Fit,Notes\nSolflare,95,wallet\n"Phantom, Inc",98,\n');
assert.deepEqual(t.map((x) => x.fit), [95, 98]); assert.ok(sameCo('Solflare Wallet', 'solflare'));
const html = reportHtml({ name: 'BP', start: '2026-11-15', end: '2026-11-17', targets: t }, [lead], 'K');
assert.ok(html.includes('1 of 2 target') && html.includes('Phantom, Inc') && html.includes('D2'));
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
