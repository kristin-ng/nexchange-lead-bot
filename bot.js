// Personal sales-lead bot: Add Lead (form) · My Leads (view/update) · Event (add, targets, report).
// Storage: data/store.json. Export per event → Kommo import CSV (stage Outreach sent, tag = event, responsible = you).
import { Telegraf, Markup } from 'telegraf';
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, renameSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import nodemailer from 'nodemailer';
import { kommoCsv, parseTargets, reportPdf, fitOf, mergeTargets, leadKey, dedupe, cleanContacts, parseContacts, contactsOf, ICON, verifyInit,
  parseDeal, dealFromForm, DEF_BPS, textPdf, editLead, STAGES, worth, usd, defaults, funnel, funnelText } from './lib.js';

const { BOT_TOKEN, OWNER_ID, RESPONSIBLE_USER = 'Me', PORT = 3000 } = process.env;
const { SMTP_URL, SMTP_FROM, REPORT_EMAIL = 'kristin@nexchange.co.uk' } = process.env;   // SMTP_URL e.g. smtps://user:app-password@smtp.gmail.com
const WEBAPP_URL = (process.env.WEBAPP_URL || '').replace(/\/$/, '');   // public https URL of this service → enables the one-page forms
if (!BOT_TOKEN) { console.error('Set BOT_TOKEN in lead-bot/.env'); process.exit(1); }

// ---------- storage ----------
const DIR = process.env.DATA_DIR || new URL('./data', import.meta.url).pathname;   // on Railway: point at the volume
mkdirSync(DIR, { recursive: true });
const FILE = `${DIR}/store.json`;
if (existsSync(FILE) && !existsSync(`${DIR}/store.pre-deals.json`)) copyFileSync(FILE, `${DIR}/store.pre-deals.json`);   // one-time safety copy
const db = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : { owner: null, active: null, events: [], leads: [] };
if (OWNER_ID) db.owner = Number(OWNER_ID);
const save = () => { writeFileSync(FILE + '.tmp', JSON.stringify(db, null, 1)); renameSync(FILE + '.tmp', FILE); };   // a crash mid-write can't truncate the store
const id = () => randomBytes(4).toString('hex');
const ev = (eid) => db.events.find((e) => e.id === eid);
const evName = (eid) => ev(eid)?.name || '';
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------- bot ----------
const bot = new Telegraf(BOT_TOKEN);
const flow = new Map();   // chatId → { kind, step, data }  (one form at a time)
const menu = Markup.keyboard([['➕ Add Lead', '📋 My Leads'], ['📍 Event', '📈 Funnel', '📄 Daily report']]).resize();

bot.use((ctx, next) => {                                   // only the owner may use the bot
  if (!ctx.from) return;
  if (!db.owner) { db.owner = ctx.from.id; save(); }       // first person in claims it (set OWNER_ID to lock)
  return ctx.from.id === db.owner ? next() : ctx.reply('⛔ Private bot.');
});
// ---------- one-page forms (Telegram Mini App) ----------
const FORM = readFileSync(new URL('./form.html', import.meta.url), 'utf8');
const clip = (v, n = 500) => String(v ?? '').trim().slice(0, n);
createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  try {
    if (req.method === 'GET' && (path === '/lead' || path === '/event' || path === '/target' || path === '/deal' || path === '/edit')) return send(200, FORM, 'text/html; charset=utf-8');
    if (!path.startsWith('/api/')) return send(200, 'ok', 'text/plain');
    if (!verifyInit(req.headers['x-init'], BOT_TOKEN, db.owner)) {
      const why = !req.headers['x-init'] ? 'no Telegram data: open the form from the inline button or menu button' : 'not authorised for this bot';
      console.warn('401', why);
      return send(401, { error: why });
    }
    if (path === '/api/events') return send(200, { active: db.active, bps: DEF_BPS, events: db.events.filter((e) => !e.completed).map(({ id, name }) => ({ id, name })) });
    if (path === '/api/deal' && req.method === 'GET') {
      const l = leadOf(new URL(req.url, 'http://x').searchParams.get('l'));
      return l ? send(200, { name: l.name, deal: l.deal || null, bps: DEF_BPS }) : send(404, { error: 'lead not found' });
    }
    if (path === '/api/edit' && req.method === 'GET') {
      const l = leadOf(new URL(req.url, 'http://x').searchParams.get('l'));
      return l ? send(200, { name: l.name, contacts: contactsOf(l), position: l.position || '', company: l.company || '', priority: l.priority, description: l.description || '' }) : send(404, { error: 'lead not found' });
    }
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 1e5) return send(413, { error: 'too large' }); }
    const d = JSON.parse(raw || '{}');
    if (path === '/api/lead') {
      if (!clip(d.name)) return send(400, { error: 'name required' });
      if (!ev(d.event)) return send(400, { error: 'unknown event' });
      const lead = { id: id(), createdAt: new Date().toISOString(), event: d.event, name: clip(d.name), contacts: cleanContacts(d.contacts),
        position: clip(d.position), company: clip(d.company), priority: ['High', 'Medium', 'Low'].includes(d.priority) ? d.priority : 'Medium', description: clip(d.description, 2000) };
      const { deal, error } = dealFromForm(d, undefined);
      if (error) return send(400, { error });
      if (deal) lead.deal = deal;
      const dup = dupOf(lead);
      if (dup) return send(409, { error: `already added: ${dup.name}${dup.company ? ' (' + dup.company + ')' : ''}. Edit it in My Leads.` });
      db.leads.push(lead); db.active = lead.event; save();
      await bot.telegram.sendMessage(db.owner, `✅ Saved.\n\n${card(lead)}`, { parse_mode: 'HTML', ...leadKb(lead) });
      return send(200, { ok: true });
    }
    if (path === '/api/deal') {
      const l = leadOf(d.lead);
      if (!l) return send(404, { error: 'lead not found' });
      const { deal, error } = dealFromForm(d, l.deal);
      if (error || !deal) return send(400, { error: error || 'enter their volume or users' });
      l.deal = deal; save();
      await bot.telegram.sendMessage(db.owner, `✅ Deal saved.\n\n${card(l)}`, { parse_mode: 'HTML', ...leadKb(l) });
      return send(200, { ok: true });
    }
    if (path === '/api/edit') {
      const l = leadOf(d.lead);
      if (!l) return send(404, { error: 'lead not found' });
      editLead(l, d); save();
      await bot.telegram.sendMessage(db.owner, `✅ Updated.\n\n${card(l)}`, { parse_mode: 'HTML', ...leadKb(l) });
      return send(200, { ok: true });
    }
    if (path === '/api/event') {
      const D = /^\d{4}-\d{2}-\d{2}$/;
      if (!clip(d.name) || !D.test(d.start) || !D.test(d.end) || d.end < d.start) return send(400, { error: 'check name and dates' });
      const e = { id: id(), name: clip(d.name), start: d.start, end: d.end, targets: [], completed: false };
      db.events.push(e); db.active = e.id; save();
      const c = evCard(e);
      await bot.telegram.sendMessage(db.owner, `✅ Event added and set active.\n\n${c.text}`, { parse_mode: 'HTML', ...c.kb });
      return send(200, { ok: true });
    }
    if (path === '/api/target') {
      const e = ev(d.event);
      if (!e || !clip(d.company)) return send(400, { error: 'company required' });
      const m = mergeTargets(e.targets || [], [{ company: clip(d.company, 120), fit: Math.min(100, Math.max(0, Number(d.fit) || 0)), notes: clip(d.notes, 300) }]);
      e.targets = m.targets; save();
      return send(200, { ok: true, msg: `${m.added ? 'Added' : 'Updated'} ${clip(d.company, 120)}. ${m.targets.length} targets in ${e.name}.` });
    }
    return send(404, { error: 'not found' });
  } catch (e) { console.error('http', e.message); return send(500, { error: 'server error' }); }
}).listen(PORT, () => console.log(`forms on :${PORT} ${WEBAPP_URL ? '→ ' + WEBAPP_URL : '(WEBAPP_URL not set: chat forms only)'}`));

bot.catch((e, ctx) => console.error('error', ctx.updateType, e.message));
const EPHEMERAL = process.env.RAILWAY_ENVIRONMENT && !process.env.DATA_DIR;   // on Railway without a volume path, data dies on every redeploy
if (EPHEMERAL) console.warn('⚠️ DATA_DIR not set: events and leads are wiped on every redeploy. Add a volume and set DATA_DIR.');
bot.command('backup', (ctx) => ctx.replyWithDocument({ source: Buffer.from(JSON.stringify(db, null, 1)), filename: 'lead-bot-backup.json' }, { caption: `${db.events.length} events · ${db.leads.length} leads${EPHEMERAL ? '\n⚠️ DATA_DIR is not set, so this is NOT saved across redeploys' : ''}` }));
bot.start((ctx) => ctx.replyWithHTML(`${EPHEMERAL ? '⚠️ <b>Storage is temporary</b>: set DATA_DIR to a Railway volume or events/leads vanish on redeploy. Use /backup to download them.\n\n' : ''}👋 Ready. ➕ <b>Add Lead</b>, 📋 <b>My Leads</b>, 📍 <b>Event</b>.\n/cancel stops any form.`, menu));
bot.command('cancel', (ctx) => { flow.delete(ctx.chat.id); return ctx.reply('Cancelled.', menu); });

// A lead already in the same event (same @handle, or same name + company) is a duplicate.
const dupOf = (lead) => db.leads.find((l) => l.event === lead.event && leadKey(l) === leadKey(lead));

// ---------- Add lead (interactive form) ----------
const LEAD_STEPS = [
  ['name', "👤 Lead's <b>name</b>?"],
  ['contacts', '📱 <b>Contact</b>? @telegram, email, or phone/WhatsApp (several: separate with commas)', true],
  ['position', '💼 <b>Position / title</b>?', true],
  ['company', '🏢 <b>Company</b>?', true],
  ['priority', '🔥 <b>Priority</b>?'],
  ['description', '📝 <b>Notes</b>?', true],
];
const skipKb = (extra = []) => Markup.inlineKeyboard([[...extra, Markup.button.callback('⏭ Skip', 'skip')]]);
const prioKb = (pre) => Markup.inlineKeyboard([['High', 'Medium', 'Low'].map((p) => Markup.button.callback(({ High: '🔴', Medium: '🟡', Low: '🟢' })[p] + ' ' + p, `${pre}:${p}`))]);

function ask(ctx, f) {
  const [key, prompt, optional] = LEAD_STEPS[f.step];
  if (key === 'priority') return ctx.replyWithHTML(prompt, prioKb('fp'));
  return ctx.replyWithHTML(prompt, optional ? skipKb() : undefined);
}
async function startAdd(ctx) {
  if (WEBAPP_URL) return ctx.reply('Open the form:', Markup.inlineKeyboard([[Markup.button.webApp('📝 New lead', WEBAPP_URL + '/lead')]]));
  if (!db.active || !ev(db.active)) return ctx.reply('Pick or add an event first (📍 Event) so the lead gets tagged.');
  const f = { kind: 'lead', step: 0, data: {} };
  flow.set(ctx.chat.id, f);
  await ctx.replyWithHTML(`➕ New lead for <b>${esc(evName(db.active))}</b>`);
  return ask(ctx, f);
}
async function nextStep(ctx, f) {
  f.step++;
  if (f.step < LEAD_STEPS.length) return ask(ctx, f);
  flow.delete(ctx.chat.id);
  const lead = { id: id(), createdAt: new Date().toISOString(), event: db.active, priority: 'Medium', ...f.data };
  const dup = dupOf(lead);
  if (dup) return ctx.replyWithHTML(`⚠️ Not saved: <b>${esc(dup.name)}</b> is already in this event. Open it in 📋 My Leads to update it.`, menu);
  db.leads.push(lead); save();
  await ctx.replyWithHTML(`✅ Saved.\n\n${card(lead)}`, leadKb(lead));
  return ctx.reply('Next?', menu);
}
bot.hears('➕ Add Lead', startAdd);
bot.command('add', startAdd);
bot.action('skip', async (ctx) => {
  await ctx.answerCbQuery();
  const f = flow.get(ctx.chat.id);
  if (f?.kind !== 'lead') return;
  try { await ctx.editMessageReplyMarkup(); } catch {}
  return nextStep(ctx, f);
});
bot.action(/^fp:(High|Medium|Low)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const f = flow.get(ctx.chat.id);
  if (f?.kind !== 'lead') return;
  f.data.priority = ctx.match[1];
  try { await ctx.editMessageReplyMarkup(); } catch {}
  return nextStep(ctx, f);
});

// ---------- My leads (list, view, update) ----------
const PAGE = 8;
const dealLine = (l) => {
  const status = l.status === 'won' ? ' · 🏆 WON' : l.status === 'lost' ? ' · ❌ LOST' : '';
  if (!l.deal) return '💰 no deal yet' + status;
  const d = l.deal, def = defaults(db.leads);
  return `💰 ${usd(d.volume)}/mo × ${+(d.margin * 100).toFixed(2)} bps = ${usd(worth(d))}/mo · ${d.prob === undefined ? def.prob + '% (default)' : d.prob + '%'} · ${d.days ?? def.days}d${status}`;
};
const card = (l) =>
  `👤 <b>${esc(l.name)}</b>\n${contactsOf(l).map((c) => `${ICON[c.type]} ${esc(c.value)}`).join('\n') || '📱 —'}\n💼 ${esc(l.position || '—')}\n🏢 ${esc(l.company || '—')}\n🔥 ${l.priority}\n📝 ${esc(l.description || '—')}\n📍 ${esc(evName(l.event) || '—')}\n${dealLine(l)}`;
const FIELDS = { name: 'Name', contacts: 'Contacts', position: 'Position', company: 'Company', description: 'Notes' };
const leadKb = (l) => Markup.inlineKeyboard([
  ['High', 'Medium', 'Low'].map((p) => Markup.button.callback(({ High: '🔴', Medium: '🟡', Low: '🟢' })[p] + (l.priority === p ? '✅' : ''), `lp:${l.id}:${p}`)),
  WEBAPP_URL ? [Markup.button.webApp('✏️ Edit', `${WEBAPP_URL}/edit?l=${l.id}`)]
    : Object.entries(FIELDS).map(([k, label]) => Markup.button.callback('✏️ ' + label, `le:${l.id}:${k}`)),   // chat fallback without the web forms
  [WEBAPP_URL ? Markup.button.webApp('💰 Deal', `${WEBAPP_URL}/deal?l=${l.id}`) : Markup.button.callback('💰 Deal', `le:${l.id}:deal`), ...[['won', '🏆 Won'], ['lost', '❌ Lost']].map(([s, t]) => Markup.button.callback(t + (l.status === s ? ' ✅' : ''), `ls:${l.id}:${s}`))],
  ...(l.deal && !l.status ? STAGES.map(([p, t]) => [Markup.button.callback(`${l.deal.prob === p ? '✅ ' : ''}${t} ${p}%`, `ps:${l.id}:${p}`)]) : []),
  [Markup.button.callback('🗑 Delete', `ld:${l.id}`), Markup.button.callback('⬅️ List', 'll:0:' + (l.event || '*'))],
]);

function listView(page, eid) {                              // eid '*' = all events
  const all = db.leads.filter((l) => eid === '*' || l.event === eid).reverse();
  const slice = all.slice(page * PAGE, page * PAGE + PAGE);
  const rows = slice.map((l) => [Markup.button.callback(`${l.name}${l.company ? ' · ' + l.company : ''}`, `lv:${l.id}`)]);
  const nav = [];
  if (page > 0) nav.push(Markup.button.callback('◀️', `ll:${page - 1}:${eid}`));
  if ((page + 1) * PAGE < all.length) nav.push(Markup.button.callback('▶️', `ll:${page + 1}:${eid}`));
  if (nav.length) rows.push(nav);
  rows.push([Markup.button.callback(eid === '*' ? '📍 This event only' : '🌐 All events', `ll:0:${eid === '*' ? db.active || '*' : '*'}`)]);
  const scope = eid === '*' ? 'all events' : evName(eid);
  return { text: `📋 <b>${all.length}</b> lead${all.length === 1 ? '' : 's'} · ${esc(scope)}${all.length > PAGE ? ` (page ${page + 1})` : ''}`, kb: Markup.inlineKeyboard(rows) };
}
bot.hears('📋 My Leads', (ctx) => { const v = listView(0, db.active || '*'); return ctx.replyWithHTML(v.text, v.kb); });
bot.command('leads', (ctx) => { const v = listView(0, db.active || '*'); return ctx.replyWithHTML(v.text, v.kb); });
bot.action(/^ll:(\d+):(\S+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const v = listView(Number(ctx.match[1]), ctx.match[2]);
  try { await ctx.editMessageText(v.text, { parse_mode: 'HTML', ...v.kb }); } catch {}
});
const leadOf = (lid) => db.leads.find((l) => l.id === lid);
bot.action(/^lv:(\w+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const l = leadOf(ctx.match[1]);
  if (!l) return ctx.reply('Lead not found.');
  try { await ctx.editMessageText(card(l), { parse_mode: 'HTML', ...leadKb(l) }); } catch {}
});
bot.action(/^lp:(\w+):(High|Medium|Low)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const l = leadOf(ctx.match[1]);
  if (!l) return;
  l.priority = ctx.match[2]; save();
  try { await ctx.editMessageText(card(l), { parse_mode: 'HTML', ...leadKb(l) }); } catch {}
});
bot.action(/^le:(\w+):(\w+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const l = leadOf(ctx.match[1]);
  if (!l || !(FIELDS[ctx.match[2]] || ctx.match[2] === 'deal')) return;
  flow.set(ctx.chat.id, { kind: 'edit', data: { id: l.id, field: ctx.match[2] } });
  if (ctx.match[2] === 'deal') return ctx.replyWithHTML(`💰 Deal for ${esc(l.name)}: <code>monthly volume USD, margin bps, close probability %, days to close</code>\ne.g. <code>500k</code> (margin ${DEF_BPS} bps) or <code>500k 25 30 60</code>. Only volume is required (send <code>-</code> to remove the deal).`);
  return ctx.replyWithHTML(ctx.match[2] === 'contacts'
    ? `New <b>contacts</b> for ${esc(l.name)}? Replaces the current ones. One per line or comma-separated, e.g. <code>@handle, name@co.com, whatsapp +44 7700 900123</code> (send <code>-</code> to clear)`
    : `New <b>${FIELDS[ctx.match[2]]}</b> for ${esc(l.name)}? (send <code>-</code> to clear)`);
});
bot.action(/^ps:(\w+):(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const l = leadOf(ctx.match[1]);
  if (!l?.deal) return;
  l.deal.prob = Number(ctx.match[2]); save();
  try { await ctx.editMessageText(card(l), { parse_mode: 'HTML', ...leadKb(l) }); } catch {}
});
bot.action(/^ls:(\w+):(won|lost)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const l = leadOf(ctx.match[1]);
  if (!l) return;
  if (l.status === ctx.match[2]) { delete l.status; delete l.closedAt; }          // tap again to reopen
  else { l.status = ctx.match[2]; l.closedAt = new Date().toISOString(); }
  save();
  try { await ctx.editMessageText(card(l), { parse_mode: 'HTML', ...leadKb(l) }); } catch {}
});
bot.action(/^ld:(\w+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const l = leadOf(ctx.match[1]);
  if (!l) return;
  try { await ctx.editMessageText(`Delete <b>${esc(l.name)}</b>?`, { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('✅ Yes, delete', `ldy:${l.id}`), Markup.button.callback('Cancel', `lv:${l.id}`)]]) }); } catch {}
});
bot.action(/^ldy:(\w+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  db.leads = db.leads.filter((l) => l.id !== ctx.match[1]); save();
  try { await ctx.editMessageText('🗑 Deleted.'); } catch {}
});

// ---------- Events ----------
const eventsView = () => {
  const rows = db.events.map((e) => [Markup.button.callback(`${e.id === db.active ? '✅ ' : ''}${e.name}${e.completed ? ' 🏁' : ''}`, `ev:${e.id}`)]);
  rows.push([WEBAPP_URL ? Markup.button.webApp('➕ Add event', WEBAPP_URL + '/event') : Markup.button.callback('➕ Add event', 'evadd')]);
  return { text: db.events.length ? '📍 <b>Events</b> — tap one to open it. ✅ = active (new leads get this tag).' : '📍 No events yet.', kb: Markup.inlineKeyboard(rows) };
};
const showEvents = (ctx) => { const v = eventsView(); return ctx.replyWithHTML(v.text, v.kb); };
bot.hears('📍 Event', showEvents);
bot.command('event', showEvents);
bot.action('evadd', async (ctx) => {
  await ctx.answerCbQuery();
  flow.set(ctx.chat.id, { kind: 'event', step: 0, data: {} });
  return ctx.replyWithHTML('🆕 Event <b>name</b>?');
});
const evCard = (e) => {
  const n = db.leads.filter((l) => l.event === e.id).length;
  const kb = Markup.inlineKeyboard([
    [Markup.button.callback(e.id === db.active ? '✅ Active' : '▶️ Set active', `eva:${e.id}`), Markup.button.callback(`🎯 Targets (${e.targets?.length || 0})`, `evt:${e.id}`)],
    ...(WEBAPP_URL ? [[Markup.button.webApp('➕ Add one target', `${WEBAPP_URL}/target?e=${e.id}`)]] : []),
    [Markup.button.callback('📥 Kommo CSV', `evk:${e.id}`), Markup.button.callback(e.completed ? '🏁 Re-run report' : '🏁 Complete event', `evc:${e.id}`)],
    [Markup.button.callback('⬅️ Events', 'evl')],
  ]);
  return { text: `📍 <b>${esc(e.name)}</b>${e.completed ? ' 🏁' : ''}\n🗓 ${e.start} → ${e.end}\n👥 ${n} lead${n === 1 ? '' : 's'} · 🎯 ${e.targets?.length || 0} targets`, kb };
};
bot.action('evl', async (ctx) => { await ctx.answerCbQuery(); const v = eventsView(); try { await ctx.editMessageText(v.text, { parse_mode: 'HTML', ...v.kb }); } catch {} });
bot.action(/^ev:(\w+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const e = ev(ctx.match[1]);
  if (!e) return;
  const c = evCard(e);
  try { await ctx.editMessageText(c.text, { parse_mode: 'HTML', ...c.kb }); } catch {}
});
bot.action(/^eva:(\w+)$/, async (ctx) => {
  await ctx.answerCbQuery('Active event set');
  db.active = ctx.match[1]; save();
  const c = evCard(ev(db.active));
  try { await ctx.editMessageText(c.text, { parse_mode: 'HTML', ...c.kb }); } catch {}
});
bot.action(/^evt:(\w+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  flow.set(ctx.chat.id, { kind: 'targets', data: { id: ctx.match[1] } });
  return ctx.replyWithHTML('🎯 Upload the target list as a <b>.csv file</b>.\nColumns: <code>company, fit, notes</code> (fit = 0-100 score; header row optional).\nOr type one per message: <code>Company, 85, notes</code>.\nFiles <b>add to</b> the existing list: new companies are appended, matching ones get their fit/notes updated. Upload as many as you like.', Markup.inlineKeyboard([[Markup.button.callback('🗑 Clear all targets', 'evtclr:' + ctx.match[1])]]));
});
bot.action(/^evtclr:(\w+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  ev(ctx.match[1]).targets = []; save();
  return ctx.reply('🗑 Targets cleared.');
});
bot.on('document', async (ctx) => {
  const f = flow.get(ctx.chat.id);
  if (f?.kind !== 'targets') return ctx.reply('Open 📍 Event → an event → 🎯 Targets first, then upload.');
  try {
    const url = await ctx.telegram.getFileLink(ctx.message.document.file_id);
    const targets = parseTargets(await (await fetch(url)).text());
    if (!targets.length) return ctx.reply("Couldn't read any companies from that file. Check it has a company column.");
    const e = ev(f.data.id), m = mergeTargets(e.targets || [], targets);
    e.targets = m.targets; save();     // stays in "upload" mode so you can send more files
    const have = db.leads.filter((l) => l.event === e.id);
    const hit = m.targets.filter((t) => have.some((l) => fitOf(l, [t]))).length;
    return ctx.replyWithHTML(`🎯 <b>${m.added}</b> new, <b>${m.updated}</b> updated → <b>${m.targets.length}</b> targets total (${hit} matched by your leads).\nSend another file to add more, or /cancel when done.`);
  } catch (e) { return ctx.reply('Upload failed: ' + e.message); }
});
bot.action(/^evk:(\w+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const e = ev(ctx.match[1]), ls = db.leads.filter((l) => l.event === e.id);
  if (!ls.length) return ctx.reply('No leads in this event yet.');
  return ctx.replyWithDocument({ source: Buffer.from(kommoCsv(ls.map((l) => ({ ...l, event: e.name })), RESPONSIBLE_USER)), filename: `kommo_${e.name.replace(/\W+/g, '_')}.csv` },
    { caption: `${ls.length} leads · stage Outreach sent · tag "${e.name}" · responsible ${RESPONSIBLE_USER}` });
});
bot.action(/^evc:(\w+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const e = ev(ctx.match[1]);
  e.completed = true; if (db.active === e.id) db.active = null; save();
  const ls = db.leads.filter((l) => l.event === e.id);
  const pdf = await reportPdf(e, ls, RESPONSIBLE_USER, db.leads);
  await ctx.replyWithDocument({ source: pdf, filename: `${e.name.replace(/\W+/g, '_')}_report.pdf` },
    { caption: `🏁 ${e.name} completed.` });
  const csv = Buffer.from(kommoCsv(ls.map((l) => ({ ...l, event: e.name })), RESPONSIBLE_USER));
  await ctx.replyWithDocument({ source: csv, filename: `kommo_${e.name.replace(/\W+/g, '_')}.csv` }, { caption: 'Kommo import file' });
  if (!SMTP_URL) return ctx.reply(`📧 Email not set up (add SMTP_URL) — report was sent here only.`);
  try {
    await nodemailer.createTransport(SMTP_URL).sendMail({ from: SMTP_FROM || REPORT_EMAIL, to: REPORT_EMAIL, subject: `${e.name}: conference report`,
      text: `Report and Kommo import file for ${e.name} (${e.start} to ${e.end}). `,
      attachments: [{ filename: `${e.name.replace(/\W+/g, '_')}_report.pdf`, content: pdf }, { filename: `kommo_${e.name.replace(/\W+/g, '_')}.csv`, content: csv }] });
    return ctx.reply(`📧 Emailed to ${REPORT_EMAIL}`);
  } catch (x) { return ctx.reply('📧 Email failed: ' + x.message); }
});

// ---------- Funnel and daily report ----------
const today = () => new Date().toISOString().slice(0, 10);   // UTC
const showFunnel = (ctx) => ctx.replyWithHTML(['📈 <b>Funnel</b>', `<b>All</b>: ${funnelText(funnel(db.leads))}`,
  ...db.events.map((e) => [e, db.leads.filter((l) => l.event === e.id)]).filter(([, ls]) => ls.some((l) => l.deal))
    .map(([e, ls]) => `<b>${esc(e.name)}</b>: ${funnelText(funnel(ls, db.leads))}`)].join('\n\n'));
bot.hears('📈 Funnel', showFunnel);
bot.command('funnel', showFunnel);

function dailyText(notes) {
  const day = today(), e = ev(db.active), fresh = db.leads.filter((l) => l.createdAt.startsWith(day));
  const won = db.leads.filter((l) => l.status === 'won' && l.closedAt.startsWith(day));
  return [`Daily report ${day} (UTC)${e ? ' · ' + e.name : ''} · ${RESPONSIBLE_USER}`,
    `Today: ${fresh.length} new contacts, ${fresh.filter((l) => l.deal).length} new deals, ${won.length} won`,
    `Funnel: ${funnelText(funnel(db.leads))}`,
    ...(fresh.length ? ['', 'New contacts:', ...fresh.map((l) => `- ${l.name}${l.company ? ' (' + l.company + ')' : ''} [${l.priority}]${l.deal ? ' ' + usd(worth(l.deal)) + '/mo' : ''}${l.description ? ': ' + l.description : ''}`)] : []),
    ...(notes ? ['', 'Notes:', notes] : [])].join('\n');
}
async function sendDaily(notes) {
  const day = today();
  await bot.telegram.sendDocument(db.owner, { source: await textPdf(dailyText(notes)), filename: `daily_${day}.pdf` },
    { caption: `📄 Daily report ${day}. Forward it before 23:59 UTC, then tap Mark sent. To add notes: /daily your notes`,
      ...Markup.inlineKeyboard([[Markup.button.callback('✅ Mark sent', `dsent:${day}`)]]) });
}
bot.hears('📄 Daily report', () => sendDaily(''));
bot.command('daily', (ctx) => sendDaily(ctx.message.text.replace(/^\/daily(@\w+)?\s*/, '')));
bot.action(/^dsent:([\d-]+)$/, async (ctx) => {
  await ctx.answerCbQuery('Marked as sent');
  db.lastDaily = ctx.match[1]; save();
  try { await ctx.editMessageReplyMarkup(); } catch {}
});
// From 21:00 UTC on event days, send the PDF unasked unless today's is already marked sent.
// ponytail: event dates only, not travel days around them. Add travel dates to the event if you need those.
setInterval(() => {
  const day = today();
  if (!db.owner || new Date().getUTCHours() < 21 || db.lastDaily === day || db.reminded === day) return;
  if (!db.events.some((e) => !e.completed && e.start <= day && day <= e.end)) return;
  sendDaily('').then(() => { db.reminded = day; save(); }).catch((e) => console.warn('daily:', e.message));
}, 10 * 60e3);

// ---------- free text drives the active form ----------
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
bot.on('text', async (ctx) => {
  const text = ctx.message.text.trim(), f = flow.get(ctx.chat.id);
  if (!f || text.startsWith('/')) return;
  if (f.kind === 'targets') {                  // typed one by one: "Company, 85, notes"
    const e = ev(f.data.id), m = mergeTargets(e.targets || [], parseTargets(text, true));
    e.targets = m.targets; save();
    return ctx.reply(`🎯 ${m.added ? 'Added' : 'Updated'}. ${m.targets.length} targets total. Send another, upload a CSV, or /cancel.`);
  }
  if (f.kind === 'lead') {
    const [key, , optional] = LEAD_STEPS[f.step];
    if (key === 'priority') return ctx.reply('Tap one of the priority buttons 👆');
    f.data[key] = key === 'contacts' ? parseContacts(text) : text;
    return nextStep(ctx, f);
  }
  if (f.kind === 'edit') {
    const l = leadOf(f.data.id);
    if (l && f.data.field === 'deal' && text !== '-' && !parseDeal(text)) return ctx.reply('Try e.g. 500k, or 500k 25 30 60 (volume, margin bps, probability %, days), or /cancel.');
    flow.delete(ctx.chat.id);
    if (!l) return ctx.reply('Lead not found.');
    if (f.data.field === 'deal') { if (text === '-') delete l.deal; else l.deal = parseDeal(text); }
    else if (f.data.field === 'contacts') { l.contacts = text === '-' ? [] : parseContacts(text); delete l.tgHandle; }
    else l[f.data.field] = text === '-' ? '' : text;
    save();
    return ctx.replyWithHTML(`✅ Updated.\n\n${card(l)}`, leadKb(l));
  }
  if (f.kind === 'event') {
    if (f.step === 0) { f.data.name = text; f.step = 1; return ctx.replyWithHTML('📅 <b>Start date</b>? (YYYY-MM-DD)'); }
    if (!DATE.test(text) || isNaN(new Date(text))) return ctx.reply('Use the format YYYY-MM-DD, e.g. 2026-11-15');
    if (f.step === 1) { f.data.start = text; f.step = 2; return ctx.replyWithHTML('📅 <b>End date</b>? (YYYY-MM-DD)'); }
    if (text < f.data.start) return ctx.reply('End date is before the start date. Try again.');
    const e = { id: id(), name: f.data.name, start: f.data.start, end: text, targets: [], completed: false };
    db.events.push(e); db.active = e.id; save(); flow.delete(ctx.chat.id);
    const c = evCard(e);
    return ctx.replyWithHTML(`✅ Event added and set active.\n\n${c.text}`, c.kb);
  }
});

if (WEBAPP_URL && db.owner) bot.telegram.setChatMenuButton({ chatId: db.owner, menuButton: { type: 'web_app', text: '📝 Add Lead', web_app: { url: WEBAPP_URL + '/lead' } } }).catch((e) => console.warn('menu button:', e.message));
bot.telegram.setMyCommands([{ command: 'add', description: 'Add a lead' }, { command: 'leads', description: 'My leads' },
  { command: 'event', description: 'Events' },
  { command: 'funnel', description: 'Deal funnel and expected revenue' }, { command: 'daily', description: 'Daily report PDF (add notes after it)' }, { command: 'cancel', description: 'Cancel the current form' }]).catch(() => {});
bot.launch().catch((e) => { console.error('launch failed:', e.message); process.exit(1); });
console.log(`lead-bot running · responsible user: ${RESPONSIBLE_USER}`);
process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
