import { html, paint, $, $$, actions, today, addDays, weekStart, monthOf, startOfDay, dayOf, fmtDate, fmtDateTime, fmtTime, relDay, ago, daysBetween, num, pct, money, waLink, digits, parseCsv, toCsv, download, phoneKey, phonesIn, trusted, local } from '../core.js';
import { icon } from '../icons.js';
import { app, all, myCalls, forgetCall, must, insert, update, remove, who, staff, findDuplicate, audit, insertQuiet, newOnce, updateRow } from '../data.js';
import { toast, fail, busy, dialog, ask, openForm, fields, read, table, tag, person, strip, meter, facts, route, columns, bars, needs, more } from '../ui.js';
import { attention } from './attention.js';
import { library } from '../template-library.js';

export const STAGES = [['new', 'New'], ['contacted', 'Contacted'], ['qualified', 'Interested'], ['quoted', 'Quoted'], ['won', 'Won'], ['lost', 'Lost']];
const stageName = s => (STAGES.find(x => x[0] === s) || STAGES[0])[1];
const QUALITY = [['hot', 'Hot'], ['warm', 'Warm'], ['cold', 'Cold']];
export const CALL_RESULTS = ['Connected', 'Not Reachable', 'Callback Later', 'Wrong Number'];
const quality = q => { const v = String(q || 'new').toLowerCase(); return tag(v[0].toUpperCase() + v.slice(1), { hot: 'bad', warm: 'due' }[v] || ''); };
const stageTag = s => tag(stageName(s), { won: 'good', lost: 'bad', new: '' }[s] ?? 'brand');
const myId = () => app.user.id;
const isAdmin = () => app.role === 'admin';
const callable = c => !['won', 'lost'].includes(c.stage) && !c.phone_wrong && digits(c.phone).length >= 10;
// The next day EPS works: Sundays are skipped.
export const workday = (n, from = today()) => { let d = addDays(from, n); if (new Date(d + 'T12:00:00Z').getUTCDay() === 0) d = addDays(d, 1); return d; };
const callLink = p => `tel:+${digits(p).length === 10 ? '91' : ''}${digits(p)}`;

const LEAD_FIELDS = () => [
  { k: 'name', label: 'Name', req: 1 }, { k: 'phone', label: 'Phone', type: 'tel', req: 1 }, { k: 'company', label: 'Company' }, { k: 'email', label: 'Email', type: 'email' }, { k: 'city', label: 'City' },
  { k: 'lead_status', label: 'Quality', type: 'select', options: QUALITY, value: 'warm', req: 1 },
  ...(app.v2 ? [{ k: 'source', label: 'Source', list: ['Cold call', 'Referral', 'BNI', 'Website', 'JustDial', 'IndiaMART', 'Exhibition', 'Existing client'] }, { k: 'expected_value', label: 'Expected value per month (₹)', type: 'number' }] : []),
  { k: 'notes', label: 'Notes', type: 'textarea', span: 1 }];

// ---------- Today ----------
async function myWork() {
  const [leads, follow, rem, meet, calls] = await Promise.all([
    all('contacts'), all('follow_ups', q => q.eq('user_id', myId()).eq('status', 'pending')), all('reminders', q => q.eq('created_by', app.user.email).eq('status', 'pending')),
    all('meetings', q => q.eq('created_by', app.user.email)), myCalls(myId(), startOfDay(addDays(today(), -90)))]);
  const byId = Object.fromEntries(leads.map(l => [l.id, l]));
  // A lead that was released or given to someone else is no longer this person's to follow up.
  const gone = x => byId[x.contact_id] && byId[x.contact_id].assigned_to !== myId();
  return { leads, byId, follow: follow.filter(f => !gone(f)), rem: rem.filter(r => !gone(r)), meet, calls, mine: leads.filter(l => l.assigned_to === myId()) };
}
const dueList = w => [
  ...w.follow.map(f => ({ kind: 'Follow-up', id: f.id, table: 'follow_ups', day: dayOf(f.follow_up_date), time: (f.follow_up_time || '').slice(0, 5), lead: w.byId[f.contact_id], note: f.follow_up_notes, type: f.follow_up_type || 'Call', row: f })),
  ...w.rem.map(r => ({ kind: 'Reminder', id: r.id, table: 'reminders', day: dayOf(r.reminder_date), time: clockOf(r.reminder_date), lead: w.byId[r.contact_id] || { name: r.contact_name }, note: r.reminder_text, type: 'Reminder', row: r })),
].sort((a, b) => a.day.localeCompare(b.day) || (a.time || '00').localeCompare(b.time || '00'));
const clockOf = d => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(new Date(d));
// Something promised for 4 pm is not due at 11 in the morning.
const dueNow = d => d.day < today() || (d.day === today() && (!d.time || d.time <= clockOf(new Date())));
const atTime = d => d.time ? `, ${fmtTime(d.time)}` : '';

export async function home(root, { go, refresh }) {
  const w = await myWork(), t = today(), T = app.targets.telecaller.daily, tc = w.calls.filter(c => dayOf(c.created_at) === t);
  const due = dueList(w).filter(d => d.day <= t), meets = w.meet.filter(m => m.status === 'scheduled' && dayOf(m.date) >= t).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).slice(0, 5);
  const free = w.leads.filter(l => !l.assigned_to && callable(l)).length;
  const week = [...Array(7)].map((_, i) => { const d = addDays(t, i - 6); return [fmtDate(d).split(' ').slice(0, 2).join(' '), w.calls.filter(c => dayOf(c.created_at) === d).length]; });
  paint(root, html`<div class="head"><h1>Today</h1><button class="btn" data-act="lead">${icon('plus')}Add lead</button><button class="btn primary" data-act="go" data-id="call">${icon('phone')}Start calling</button></div>
    ${strip([['Due now', due.length, due.length ? 'follow-ups and reminders' : 'all clear', due.length ? 'due' : '', 'followups'], ['My open leads', w.mine.filter(callable).length, '', '', 'leads'], ['Free leads', free, 'ready to claim', '', 'leads'], ['Interested this week', w.calls.filter(c => c.interested === 'Yes' && dayOf(c.created_at) >= weekStart()).length, '', '', 'calls']])}
    <div class="split"><div class="stack"><section class="panel flush"><div class="ph"><h2>Priority follow-ups</h2>${due.length > 7 ? html`<a href="#/followups">View all ${due.length}</a>` : ''}</div>${due.length ? html`<ul class="queue">${due.slice(0, 7).map(dueRow)}</ul>` : html`<p class="empty">Nothing is due. ${w.mine.length ? 'Start calling to work through your leads.' : 'Claim some leads to get going.'}</p>`}</section><section class="panel"><h2>Calls in the last 7 days</h2>${columns(week, { label: 'Calls per day', target: T.calls })}</section></div>
    <div class="stack"><section class="panel"><h2>Today against target</h2><div class="meters">${meter('Calls', tc.length, T.calls)}${meter('Connected', tc.filter(c => c.call_status === 'Connected').length, T.connected)}${meter('Meetings booked', w.meet.filter(m => dayOf(m.created_at) === t && m.status !== 'cancelled').length, T.meetings)}</div></section>
    <section class="panel flush"><h2>Upcoming meetings</h2>${meets.length ? html`<ul class="queue">${meets.map(m => html`<li><span class="when">${relDay(m.date)}<small>${fmtTime(m.time)}</small></span><div>${m.contact_name}<small>With ${who(m.assigned_to)}</small></div></li>`)}</ul>` : html`<p class="empty">No meetings booked.</p>`}</section></div></div>`);
  actions(root, { go: id => go(id), lead: () => addLead(refresh), open: id => openLead(id, refresh), done: (id, el) => finish(el, id, refresh), log: id => callForm(w.byId[id], refresh) });
}
const dueRow = d => html`<li><span class="when ${d.day < today() ? 'late' : ''}">${relDay(d.day)}${d.time ? html`<small>${fmtTime(d.time)}</small>` : ''}</span><div>${d.lead?.id ? html`<button class="link" data-act="open" data-id="${d.lead.id}">${d.lead.name}</button>` : d.lead?.name || 'Lead removed'} ${tag(d.type)}<small>${d.note || 'No note'}</small></div>
  <span class="acts">${d.lead?.phone ? html`<a class="btn small" href="${callLink(d.lead.phone)}">${icon('phone')}Call</a><button class="btn small" data-act="log" data-id="${d.lead.id}">${icon('pen')}Log call</button>` : ''}<button class="btn small" data-act="done" data-id="${d.id}" data-table="${d.table}">${icon('check')}Done</button></span></li>`;
const finish = (el, id, after) => busy(el, async () => { await update(el.dataset.table, id, { status: 'completed' }); toast('Marked done'); after(); });

// ---------- Leads ----------
export async function leads(root, { arg, refresh, go }) {
  const rows = await all('contacts'), tab = local.get('eps_leadtab') || (isAdmin() ? 'all' : 'mine'), w = isAdmin() ? null : await myWork(), said = {}, nextOn = {};
  if (w) { for (const c of w.calls) if (!said[c.contact_id]) said[c.contact_id] = c; for (const d of dueList(w)) if (d.lead?.id && !nextOn[d.lead.id]) nextOn[d.lead.id] = d; }
  const free = rows.filter(l => !l.assigned_to), mine = rows.filter(l => l.assigned_to === myId());
  const tabs = [...(isAdmin() ? [['all', `All (${rows.length})`]] : [['mine', `Mine (${mine.length})`]]), ['free', `Free to claim (${free.length})`], ...(app.v2 ? [['board', 'Pipeline']] : [])];
  const now = tabs.some(x => x[0] === tab) ? tab : tabs[0][0];
  paint(root, html`<div class="head"><h1>Leads</h1><button class="btn" data-act="import">${icon('upload')}Import from a sheet</button>${isAdmin() && free.length ? html`<button class="btn" data-act="share">${icon('shuffle')}Share out free leads</button>` : ''}<button class="btn primary" data-act="add">${icon('plus')}Add lead</button></div>
    <div class="tabs" role="tablist">${tabs.map(x => html`<button role="tab" aria-selected="${String(x[0] === now)}" data-act="tab" data-id="${x[0]}">${x[1]}</button>`)}</div><div id="body"></div>`);
  const list = now === 'free' ? free : now === 'mine' ? mine : rows;
  if (now === 'board') board($('#body', root), (isAdmin() ? rows : mine), refresh);
  else table($('#body', root), { rows: list, ...(isAdmin() && app.v7 ? { select: { acts: [['Change owner', l => giveLeads(l, refresh)]] } } : {}), open: id => openLead(id, refresh), name: 'leads', memory: 'leads ' + now, empty: now === 'free' ? 'No free leads. Import a sheet or add one.' : free.length ? 'No leads yet. Claim one from “Free to claim”.' : 'No leads yet. Add one, import a sheet, or ask your admin to give you some.',
    filters: [{ k: 'q', label: 'Quality', options: QUALITY, test: (r, v) => String(r.lead_status).toLowerCase() === v }, ...(app.v2 ? [{ k: 's', label: 'Stage', value: now === 'mine' && mine.some(l => !['won', 'lost'].includes(l.stage)) ? 'open' : '', options: [['open', 'Open leads'], ...STAGES, ...(app.v6 ? [['wrong', 'Wrong number']] : []), ['nophone', 'No phone number']], test: (r, v) => v === 'open' ? !['won', 'lost'].includes(r.stage) : v === 'nophone' ? digits(r.phone).length < 10 : v === 'wrong' ? r.phone_wrong : r.stage === v }] : []), ...(isAdmin() ? [{ k: 'o', label: 'Owner', options: owners(rows), test: (r, v) => r.assigned_to === v }] : [])],
    columns: [{ h: 'Name', get: r => r.name, show: r => person(r.name, r.company), m: 'title' }, { h: 'Company', get: r => r.company, hide: true }, { h: 'Phone', get: r => r.phone, show: r => html`${r.phone ? html`<a href="${callLink(r.phone)}">${r.phone}</a>` : html`<span class="muted">No number</span>`}${r.phone_wrong ? html`<small style="color:var(--bad)">Wrong number</small>` : ''}`, m: 'sub' }, { h: 'City', get: r => r.city, phone: false }, { h: 'Quality', get: r => r.lead_status, show: r => quality(r.lead_status), m: 'side' },
      ...(app.v2 ? [{ h: 'Stage', get: r => stageName(r.stage), show: r => stageTag(r.stage), m: 'sum' }] : []), ...(now === 'mine' ? [] : [{ h: 'Owner', get: r => r.assigned_to ? who(r.assigned_to) : '', show: r => r.assigned_to ? who(r.assigned_to) : html`<span class="muted">Free</span>`, m: 'line', say: 1 }]), ...(now === 'mine' && w ? [{ h: 'Last call', get: r => said[r.id]?.created_at || '', show: r => said[r.id] ? html`${ago(said[r.id].created_at)}<small>${said[r.id].call_status}</small>` : html`<span class="muted">Not called</span>`, phone: false }, { h: 'Next follow-up', get: r => nextOn[r.id]?.day || '', show: r => nextOn[r.id] ? html`<span class="${nextOn[r.id].day < today() ? 'late' : ''}">${relDay(nextOn[r.id].day)}${atTime(nextOn[r.id])}</span>` : html`<span class="muted">None</span>`, keep: 1, m: 'line', say: 1 }] : []), { h: 'Added', hide: now === 'mine', get: r => dayOf(r.created_at), show: r => fmtDate(r.created_at), phone: false, keep: 1 },
      ...(now === 'free' && !isAdmin() ? [{ h: '', show: r => html`<button class="btn small primary" data-act="claim" data-id="${r.id}">Claim</button>`, m: 'act' }] : [])] });
  actions(root, { tab: id => { local.set('eps_leadtab', id); refresh(); }, add: () => addLead(refresh), import: () => importLeads(rows, refresh), share: () => shareOut(free, refresh), claim: (id, el) => busy(el, async () => { await claim(id); refresh(); }), open: id => openLead(id, refresh) });
  if (arg) root.addEventListener('shown', () => openLead(arg, refresh), { once: true });
}
// Everyone who holds leads, also people who no longer have the telecaller role.
const owners = rows => { const ids = [...new Set([...staff('telecaller').map(p => p.id), ...rows.map(r => r.assigned_to).filter(Boolean)])]; return ids.map(id => [id, `${who(id)}${staff('telecaller').some(p => p.id === id) ? '' : ' (no longer calling)'}`]); };
function giveLeads(list, after) {
  const n = list.length, team = staff('telecaller');
  openForm({ title: `Change the owner of ${n} ${n === 1 ? 'lead' : 'leads'}`, intro: 'Their open follow-ups go with them.', list: [{ k: 'to', label: 'New owner', type: 'select', blank: 'Free for anyone', options: team.map(p => [p.id, who(p.id)]) }], save: 'Change owner', after, onSave: async v => {
    let done = 0; const set = v.to ? { assigned_to: v.to, claimed_by: v.to, assigned_at: new Date().toISOString(), status: 'assigned' } : { assigned_to: null, claimed_by: null, assigned_at: null, status: 'new' };
    for (let i = 0; i < n; i += 100) done += (await must(app.sb.from('contacts').update(set).in('id', list.slice(i, i + 100).map(l => l.id)).select('id'))).length; toast(`${done} ${done === 1 ? 'lead' : 'leads'} ${v.to ? 'given to ' + who(v.to) : 'set free'}`); } });
}
async function claim(id) {
  const got = await must(app.sb.from('contacts').update({ assigned_to: myId(), claimed_by: myId(), assigned_at: new Date().toISOString(), status: 'assigned' }).eq('id', id).is('assigned_to', null).select());
  if (!got.length) throw new Error('Someone else claimed this lead just before you.');
  toast('Lead claimed. It is now in your list.');
}
function board(host, rows, refresh) {
  const by = Object.fromEntries(STAGES.map(s => [s[0], []])); rows.forEach(r => (by[r.stage] || by.new).push(r));
  paint(host, html`<p class="muted" style="margin-bottom:.8rem">${window.matchMedia('(pointer:coarse)').matches ? 'Open a card to change its stage.' : 'Drag a card to move it, or open it and choose a stage.'}</p><div class="board">${STAGES.map(([k, n]) => html`<section data-stage="${k}" aria-label="${n}"><h3><span>${n}</span><span class="muted">${by[k].length}</span></h3>${by[k].slice(0, 40).map(c => html`<article class="${String(c.lead_status).toLowerCase()}" draggable="true" tabindex="0" data-card="${c.id}"><strong>${c.name}</strong><small>${c.company || c.phone}</small>${c.expected_value ? html`<small>${money(c.expected_value)} a month</small>` : ''}</article>`)}${by[k].length > 40 ? html`<small>and ${by[k].length - 40} more in the list</small>` : ''}</section>`)}</div>`);
  let drag; const b = $('.board', host);
  b.ondragstart = e => { drag = e.target.dataset.card; }; b.ondragover = e => { const s = e.target.closest('section'); if (s) { e.preventDefault(); $$('.over', b).forEach(x => x.classList.remove('over')); s.classList.add('over'); } };
  b.ondragend = () => $$('.over', b).forEach(x => x.classList.remove('over'));
  b.ondrop = async e => { e.preventDefault(); const s = e.target.closest('section'); if (s && drag) { try { if (await setStage(rows.find(r => r.id === drag), s.dataset.stage)) refresh(); } catch (x) { fail(x); } } };
  b.onclick = e => { const c = e.target.closest('[data-card]'); if (c) openLead(c.dataset.card, refresh); }; b.onkeydown = e => { if (e.key === 'Enter' && e.target.dataset.card) openLead(e.target.dataset.card, refresh); };
}
const LOST = ['Price', 'Using another company', 'No requirement', 'Not reachable', 'Service area', 'Other'];
function setStage(lead, stage) {
  if (!lead || lead.stage === stage) return false;
  if (stage !== 'lost') return update('contacts', lead.id, { stage }).then(() => { toast(`${lead.name}: ${stageName(stage)}`); return true; });
  return new Promise(done => { let ok = false; const { d } = openForm({ title: `Why was ${lead.name} lost?`, list: [{ k: 'lost_reason', label: 'Reason', type: 'select', req: 1, blank: 'Choose', options: LOST }], save: 'Mark as lost', onSave: async (v, _f, once) => { await update('contacts', lead.id, { stage, ...v }); ok = true; toast('Marked as lost'); } }); d.addEventListener('close', () => done(ok)); });
}
export async function addLead(after) {
  const rows = await all('contacts');
  const list = [...LEAD_FIELDS(), ...(isAdmin() ? [] : [{ k: 'take', label: 'Who gets it', type: 'choice', options: [['me', 'Me'], ['pool', 'Free for anyone']], value: 'me', req: 1 }])];
  openForm({ title: 'Add lead', keep: 'lead', list, save: 'Add lead', wide: true, after, onSave: async (v, _f, once) => {
    const dup = findDuplicate(rows, v.phone); if (dup && !await ask('This phone number is already a lead', `${dup.name}${dup.company ? ', ' + dup.company : ''}, ${dup.assigned_to ? 'with ' + who(dup.assigned_to) : 'free to claim'}.`, 'Add anyway')) return false;
    const { take, ...lead } = v; await insert('contacts', { ...lead, user_id: myId(), created_by: myId(), ...(take === 'me' ? own() : { status: 'new' }) }, once); toast('Lead added');
  } });
}
const own = () => ({ status: 'assigned', assigned_to: myId(), claimed_by: myId(), assigned_at: new Date().toISOString() });

function shareOut(all, after) {
  const team = staff('telecaller'); if (!team.length) return toast('No telecaller logins found.', 'bad');
  const free = all.filter(l => !l.phone_wrong && !['won', 'lost'].includes(l.stage) && digits(l.phone).length >= 10), rest = all.length - free.length; if (!free.length) return toast('None of the free leads can be called: they are won, lost or have no right number.', 'bad');
  openForm({ title: 'Share out free leads', intro: `${free.length} free leads that can be called${rest ? `, without ${rest} that are won, lost or have a wrong number` : ''}. They are dealt out in turn, oldest first, so everyone gets the same number.`, list: [{ k: 'n', label: 'At most this many per person', type: 'number', req: 1, min: 1, step: 1, value: Math.min(20, Math.ceil(free.length / team.length)) }, { section: 'People' }, ...team.map(p => ({ k: 'p_' + p.id, label: who(p.id), type: 'choice', must: 1, options: [['1', 'Include'], ['0', 'Skip']], value: '1' }))], save: 'Share out', after, onSave: async v => {
    const people = team.filter(p => v['p_' + p.id] === '1'); if (!people.length) { toast('Include at least one person.', 'bad'); return false; }
    const queue = [...free].reverse().slice(0, v.n * people.length); let n = 0;
    for (const [i, p] of people.entries()) { const ids = queue.filter((_, k) => k % people.length === i).map(l => l.id); if (ids.length) { const got = await must(app.sb.from('contacts').update({ assigned_to: p.id, claimed_by: p.id, assigned_at: new Date().toISOString(), status: 'assigned' }).in('id', ids).is('assigned_to', null).select('id')); n += got.length; } }
    toast(`${n} leads shared with ${people.length} ${people.length === 1 ? 'person' : 'people'}`);
  } });
}

const HEADS = { name: /^(full |contact |lead |customer |client |person )?name$|contact person|^(customer|client|person)$/i, phone: /phone|mobile|contact (no|number)|^number$/i, company: /company|firm|organi[sz]ation|business/i, email: /mail/i, city: /city|location/i, notes: /note|remark|comment/i, lead_status: /quality|status|priority/i, source: /source/i };
function importLeads(existing, after) {
  const d = dialog(html`<div class="dlg"><h2>Import leads from a sheet</h2><p>Choose an Excel or CSV file with one lead per row and column names above them. It needs a phone number and a name or company. Email, City, Notes, Quality and Source are used if present.</p><p><button class="link" data-act="sample">Download a sample sheet</button></p><input type="file" accept=".xlsx,.xls,.csv,.tsv" aria-label="Excel or CSV file"><div id="res"></div><footer><button class="btn" data-act="x">Cancel</button><button class="btn primary" data-act="go" disabled>Import</button></footer></div>`, { label: 'Import leads' });
  let good = [], skipped = [], head = [], done = 0, tried = -1;
  $('input', d).onchange = async e => {
    const f = e.target.files[0]; if (!f) return; let sheets; try { sheets = await (await import('./billing.js')).readFile(f); } catch (x) { return paint($('#res', d), html`<p class="tag bad">${x.message}</p>`); } good = []; skipped = []; done = 0; tried = -1;
    const tidy = r => r.map(c => c instanceof Date ? fmtDate(c.toISOString()) : typeof c === 'number' ? String(c) : String(c ?? '').trim());
    // The column names need not be in the first row, nor on the first sheet.
    let at = null, rows = [], top = 0;
    for (const s of sheets) { const all = s.rows.map(tidy); for (let i = 0; i < Math.min(30, all.length) && !at; i++) { const m = {}; all[i].forEach((h, c) => { for (const [k, re] of Object.entries(HEADS)) if (!(k in m) && re.test(h)) { m[k] = c; break; } }); if (m.phone !== undefined && (m.name !== undefined || m.company !== undefined)) { at = m; top = i; rows = all; } } if (at) break; }
    if (!at) return paint($('#res', d), html`<p class="tag bad">No row with column names was found. The sheet needs a Phone column, and a Name or Company column.</p>`), $('.primary', d).disabled = true;
    const seen = new Set(existing.flatMap(c => phonesIn(c.phone).map(phoneKey))); let dup = 0;
    rows.slice(top + 1).forEach((r, i) => {
      if (!r.some(Boolean)) return; const g = k => at[k] === undefined ? '' : r[at[k]] || '', tel = phonesIn(g('phone')), name = g('name') || g('company'), skip = why => skipped.push([top + i + 2, why, ...r]);
      if (!name) return skip('No name or company'); if (!tel.length) return skip(g('phone') ? 'The phone number has fewer than 10 digits' : 'No phone number');
      const keys = tel.map(phoneKey); if (keys.some(k => seen.has(k))) { dup++; return skip('Already in the CRM, or twice in this sheet'); } keys.forEach(k => seen.add(k));
      const q = g('lead_status').toLowerCase(); good.push({ name, phone: tel[0], company: g('company'), email: g('email'), city: g('city'), notes: [g('notes'), tel.length > 1 ? `Other phone: ${tel.slice(1).join(', ')}` : ''].filter(Boolean).join('. '), source: g('source') || 'Import', lead_status: ['hot', 'warm', 'cold'].includes(q) ? q : 'warm', status: 'new', user_id: myId(), created_by: myId() });
    });
    head = rows[top]; paint($('#res', d), html`${strip([['Ready to import', good.length], ['Already in the CRM', dup, 'skipped'], ['Cannot be used', skipped.length - dup, 'skipped']])}${skipped.length ? html`<p style="margin-top:.7rem"><button type="button" class="link" data-act="skipped">Download the ${skipped.length} skipped ${skipped.length === 1 ? 'row' : 'rows'} with the reason</button></p>` : ''}`); $('.primary', d).disabled = !good.length;
  };
  actions(d, { skipped: () => download('leads-skipped.csv', toCsv([['Row', 'Why it was skipped', ...head], ...skipped])), x: () => d.close(), sample: () => download('leads-sample.csv', toCsv([['Name', 'Phone', 'Company', 'Email', 'City', 'Quality', 'Source', 'Notes'], ['Asha Mehta', '9800000001', 'Mehta Textiles', 'asha@example.com', 'Bhiwandi', 'warm', 'Referral', 'Ships weekly to Delhi']])),
    go: (_, el) => busy(el, async () => {
      // 500 at a time. If the connection drops, pressing Import again goes on where it stopped.
      if (app.v5) good.forEach(r => { r.request_id ??= newOnce().id; });
      for (; done < good.length; done += 500) { const part = good.slice(done, done + 500);
        if (tried === done && app.v5 && (await must(app.sb.from('contacts').select('id').eq('request_id', part[0].request_id))).length) continue;
        tried = done; try { await insertQuiet('contacts', part); } catch (e) { if (done) e.message = `${done} of ${good.length} leads are saved. ${e.message} Press Import again to add the rest; none is added twice.`; throw e; } } toast(`${good.length} leads imported. They are free to claim.`); d.close(); after(); }) });
}

// ---------- One lead ----------
export async function openLead(id, after) {
  let d; const page = location.hash.split('/')[1];
  const load = async () => {
    const [[lead], calls, meets, fol] = await Promise.all([all('contacts', q => q.eq('id', id)), all('calls', q => q.eq('contact_id', id)), all('meetings', q => q.eq('contact_id', id)), all('follow_ups', q => q.eq('contact_id', id))]);
    if (!d && location.hash.split('/')[1] !== page) return;
    if (!lead) return toast('That lead was not found.', 'bad'), d?.close();
    const mine = lead.assigned_to === myId(), free = !lead.assigned_to, edit = mine || isAdmin();
    const log = [...calls.map(c => ({ at: c.created_at, t: `Call: ${callName(c.call_status).toLowerCase()}`, s: `${who(c.user_id)}, ${num(c.duration_minutes)} min, interested: ${c.interested || 'not asked'}`, n: c.discussion_notes })), ...meets.map(m => ({ at: m.created_at, t: `Meeting ${{ attended: 'held', not_met: 'missed, client was not there', cancelled: 'cancelled' }[m.status] || 'booked'}, ${fmtDate(m.date)}, ${fmtTime(m.time)}`, s: `With ${who(m.assigned_to)}`, n: m.feedback || m.agenda })), { at: lead.created_at, t: 'Lead added', s: 'By ' + who(lead.created_by) }].sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const next = fol.filter(f => f.status === 'pending').sort((a, b) => String(a.follow_up_date).localeCompare(b.follow_up_date))[0];
    const body = html`<div class="dlg"><header class="row"><div class="grow"><h2>${lead.name}</h2><span class="muted">${[lead.company, lead.city].filter(Boolean).join(', ')}</span></div>${quality(lead.lead_status)}<button class="btn small" data-act="x">Close</button></header>
      ${app.v2 ? html`${lead.stage === 'lost' ? '' : route(STAGES.slice(0, 5).map(s => s[1]), Math.max(0, STAGES.findIndex(s => s[0] === lead.stage)))}${lead.stage === 'lost' ? html`<p class="tag bad">Lost: ${lead.lost_reason || 'no reason given'}</p>` : ''}` : ''}
      ${lead.phone_wrong ? html`<p class="tag bad">Wrong number. It is out of the calling list until you edit the phone number.${edit ? html` <button class="link" data-act="right">The number is right, put it back</button>` : ''}</p>` : ''}<div class="row">${free && !isAdmin() ? html`<button class="btn primary" data-act="claim">${icon('check')}Claim this lead</button>` : ''}${digits(lead.phone).length >= 10 ? html`<a class="btn ${free ? '' : 'primary'}" href="${callLink(lead.phone)}">${icon('phone')}Call ${lead.phone}</a><a class="btn" target="_blank" rel="noopener" href="${waLink(lead.phone)}">${icon('chat')}WhatsApp</a>` : html`<span class="tag due">No phone number yet. Press Edit to add one.</span>`}${lead.email ? html`<button class="btn" data-act="mail">${icon('templates')}Email</button>` : ''}</div>
      ${edit ? html`<div class="row">${mine ? html`<button class="btn" data-act="log">${icon('pen')}Log call</button><button class="btn" data-act="remind">${icon('clock')}Set reminder</button>` : ''}<button class="btn" data-act="meet">${icon('meetings')}Book meeting</button><button class="btn" data-act="edit">${icon('edit')}Edit</button>${app.v2 ? html`<label class="row">Stage <select data-stage-pick>${STAGES.map(s => html`<option value="${s[0]}" ${s[0] === lead.stage ? trusted('selected') : ''}>${s[1]}</option>`)}</select></label>` : ''}${mine ? html`<button class="btn" data-act="release">Release</button>` : ''}${more(isAdmin() ? html`<button data-act="assign">${icon('shuffle')}Change owner</button>` : '', isAdmin() ? html`<button class="danger" data-act="del">${icon('trash')}Delete</button>` : '')}</div>` : ''}
      ${facts([['Email', lead.email], ['Owner', lead.assigned_to ? who(lead.assigned_to) : 'Free to claim'], ['Source', lead.source], ['Expected value', lead.expected_value ? money(lead.expected_value) + ' a month' : ''], ['Next follow-up', next ? `${fmtDate(next.follow_up_date)}${next.follow_up_time ? ', ' + fmtTime(next.follow_up_time) : ''}: ${next.follow_up_notes || next.follow_up_type || ''}` : 'None set'], ['Notes', lead.notes]])}
      <h3>History</h3><ol class="log">${log.map(x => html`<li><strong>${x.t}</strong><small>${fmtDateTime(x.at)}. ${x.s}</small>${x.n ? html`<p>${x.n}</p>` : ''}</li>`)}</ol></div>`;
    if (!d) { d = dialog(body, { side: true, label: lead.name }); d.addEventListener('close', () => { if (d.dataset.changed) after?.(); }); } else paint(d, body);
    const again = () => { d.dataset.changed = 1; load().catch(fail); };
    const pick = $('[data-stage-pick]', d); if (pick) pick.onchange = async () => { try { await setStage(lead, pick.value); again(); } catch (e) { fail(e); again(); } };
    actions(d, { x: () => d.close(), claim: (_, el) => busy(el, async () => { await claim(id); again(); }), right: (_, el) => busy(el, async () => { await update('contacts', id, { phone_wrong: false }); toast(`${lead.name} is back in the calling list`); again(); }), log: () => callForm(lead, again), meet: () => bookMeeting(lead, again), mail: () => emailTo(lead),
      remind: () => openForm({ title: `Reminder for ${lead.name}`, list: [{ k: 'day', label: 'Date', type: 'date', req: 1, value: addDays(today(), 1) }, { k: 'time', label: 'Time', type: 'time', req: 1, value: '10:00' }, { k: 'text', label: 'What to do', type: 'textarea', span: 1 }], save: 'Set reminder', after: again, onSave: async (v, _f, once) => { await insert('reminders', { contact_id: id, contact_name: lead.name, reminder_date: new Date(`${v.day}T${v.time}:00+05:30`).toISOString(), reminder_text: v.text || 'Follow up', status: 'pending', created_by: app.user.email }); toast('Reminder set'); } }),
      edit: () => openForm({ title: 'Edit lead', list: LEAD_FIELDS(), values: { ...lead, lead_status: String(lead.lead_status || 'warm').toLowerCase() }, wide: true, after: again, onSave: async (v, _f, once) => { await updateRow('contacts', { ...lead, lead_status: lead.lead_status }, { ...v, ...(v.lead_status === String(lead.lead_status || 'warm').toLowerCase() ? { lead_status: lead.lead_status } : {}), ...(v.phone !== lead.phone ? { phone_wrong: false } : {}) }); toast('Lead saved'); } }),
      release: async () => { if (!await ask('Release this lead?', 'It goes back to the free list. Whoever claims it also gets its open follow-ups.', 'Release')) return; try { await update('contacts', id, { assigned_to: null, claimed_by: null, assigned_at: null, status: 'new' }); toast('Lead released'); again(); } catch (e) { fail(e); } },
      assign: () => openForm({ title: 'Change owner', list: [{ k: 'to', label: 'New owner', type: 'select', blank: 'Free for anyone', options: staff('telecaller').map(p => [p.id, who(p.id)]), value: lead.assigned_to || '' }], save: 'Change owner', after: again, onSave: async (v, _f, once) => { await update('contacts', id, v.to ? { assigned_to: v.to, claimed_by: v.to, assigned_at: new Date().toISOString(), status: 'assigned' } : { assigned_to: null, claimed_by: null, assigned_at: null, status: 'new' }); if (v.to) await must(app.sb.from('follow_ups').update({ user_id: v.to }).eq('contact_id', id).eq('status', 'pending')); toast('Owner changed'); } }),
      del: async () => { if (!await ask(`Delete ${lead.name}?`, 'This removes the lead for everyone and cannot be undone.', 'Delete', true)) return; try { await remove('contacts', id); audit('DELETE', 'Leads', { record: lead.name }); d.dataset.changed = 1; d.close(); toast('Lead deleted'); } catch (e) { fail(e); } } });
  };
  try { await load(); } catch (e) { fail(e); }
}

// ---------- Logging a call ----------
const RESULT = [['Connected', 'Connected'], ['Not Reachable', 'Not reachable'], ['Callback Later', 'Call back later'], ['Wrong Number', 'Wrong number']];
const onlyLive = (v, f) => f.elements.call_status.value !== 'Connected' || !!v;
const callFields = () => CALL_FIELDS.filter(x => (!x.v7 || app.v7) && (!x.v2 || app.v2));
const CALL_FIELDS = [{ k: 'call_status', label: 'What happened?', type: 'choice', options: RESULT, req: 1, span: 1 }, { k: 'interested', label: 'Interested?', type: 'choice', options: ['Yes', 'Maybe', 'No'], span: 1, live: 1, must: 1, valid: (v, f) => onlyLive(v, f) || 'Choose Yes, Maybe or No.' },
  { k: 'lost', label: 'Close this lead?', type: 'select', blank: 'Keep it open', options: LOST.map(x => [x, 'Lost: ' + x.toLowerCase()]), no: 1, v2: 1, span: 1 }, { k: 'discussion_notes', label: 'What was said', type: 'textarea', rows: 2, span: 1 },
  { k: 'next', label: 'Next follow-up', type: 'date', later: 1, valid: (v, f) => !v || v >= today() || f.elements.call_status.value === 'Wrong Number' || 'Choose today or a later date.' }, { k: 'next_time', label: 'At', type: 'time', later: 1, v7: 1 }, { k: 'how', label: 'Follow up by', type: 'select', options: ['Call', 'Email', 'Meeting', 'SMS'], value: 'Call', live: 1 }, { k: 'duration_minutes', label: 'Minutes', type: 'number', step: 1, live: 1 }];
const GAP = { Connected: 3, 'Not Reachable': 1, 'Callback Later': 1 };
// Shows only what the chosen result needs, and offers a sensible next date.
function followResult(form) {
  const E = form.elements, quick = document.createElement('div'); quick.className = 'field span when-quick';
  const soon = () => { const d = new Date(Date.now() + 36e5); return [dayOf(d), clockOf(d)]; }, picks = () => [['In 1 hour', soon()], ...(clockOf(new Date()) < '15:45' ? [['Today, 4 pm', [today(), '16:00']]] : []), [`${workday(1) === addDays(today(), 1) ? 'Tomorrow' : fmtDate(workday(1)).replace(/ \d{4}$/, '')}, 11 am`, [workday(1), '11:00']]];
  if (app.v7) { E.discussion_notes.closest('.field').before(quick); quick.onclick = e => { const b = e.target.closest('button'); if (!b) return; [E.next.value, E.next_time.value] = b.dataset.at.split(' '); E.next.dispatchEvent(new Event('input', { bubbles: true })); mark(); }; form.addEventListener('input', e => { if (['next', 'next_time'].includes(e.target.name)) mark(); }); }
  const mark = () => [...quick.querySelectorAll('button')].forEach(b => b.setAttribute('aria-pressed', String(b.dataset.at === `${E.next.value} ${E.next_time?.value}`)));
  const show = () => { const v = form.elements.call_status.value; quick.hidden = v !== 'Callback Later'; if (!quick.hidden) { paint(quick, html`<span>When?</span><div class="row">${picks().map(([n, at]) => html`<button type="button" class="btn small" data-at="${at.join(' ')}">${n}</button>`)}</div>`); mark(); } for (const x of callFields()) if (x.no) E[x.k].closest('.field').hidden = v !== 'Connected' || E.interested.value !== 'No'; else if (x.live || x.later) form.querySelector(`[name="${x.k}"]`).closest('.field').hidden = x.live ? v !== 'Connected' : !v || v === 'Wrong Number'; };
  form.addEventListener('change', e => { if (e.target.name === 'interested') { const no = e.target.value === 'No'; if (no) E.next.value = ''; else { if (E.lost) E.lost.value = ''; if (!E.next.value) E.next.value = workday(GAP.Connected); } show(); return; } if (e.target.name !== 'call_status') return; form.elements.next.value = GAP[e.target.value] ? workday(GAP[e.target.value]) : ''; if (form.elements.next_time) form.elements.next_time.value = ''; show(); }); show();
}
// Saves the call, closes what was due, sets the next follow-up, and gives back a way to undo all of it.
async function saveCall(lead, v, once) {
  const live = v.call_status === 'Connected', wrong = v.call_status === 'Wrong Number', lost = live && v.interested === 'No' && v.lost, undo = [];
  const [call] = await insert('calls', { contact_id: lead.id, user_id: myId(), call_status: v.call_status, duration_minutes: live ? num(v.duration_minutes) : 0, interested: live ? v.interested : 'No', discussion_notes: v.discussion_notes, email_sent: 'No' }, once);
  undo.push(async () => { await remove('calls', call.id); forgetCall(call.id); });
  let due = app.sb.from('follow_ups').update({ status: 'completed' }).eq('contact_id', lead.id).eq('user_id', myId()).eq('status', 'pending'); if (!wrong && !lost) due = due.lte('follow_up_date', today());
  const closed = await must(due.select('id')); if (closed.length) undo.push(() => must(app.sb.from('follow_ups').update({ status: 'pending' }).in('id', closed.map(x => x.id))));
  if (v.next && !wrong && !lost) { const [f] = await insert('follow_ups', { contact_id: lead.id, user_id: myId(), follow_up_date: v.next, follow_up_time: v.next_time || null, follow_up_type: live ? v.how : 'Call', follow_up_notes: v.discussion_notes ? v.discussion_notes.slice(0, 200) : `After call: ${v.call_status}`, status: 'pending' }, once); undo.push(() => remove('follow_ups', f.id)); }
  const set = {}; if (app.v2 && ['new', 'contacted'].includes(lead.stage) && live) { const to = v.interested === 'Yes' ? 'qualified' : 'contacted'; if (to !== lead.stage) set.stage = to; } if (lost) Object.assign(set, { stage: 'lost', lost_reason: v.lost }); if (wrong && app.v6) set.phone_wrong = true;
  if (Object.keys(set).length && lead.assigned_to !== myId() && !isAdmin()) { const [now] = await all('contacts', q => q.eq('id', lead.id)); if (now?.assigned_to && now.assigned_to !== myId()) { setTimeout(() => toast(`${lead.name} is with ${who(now.assigned_to)} now, so only your call was saved.`), 100); return async () => { for (const f of undo.reverse()) await f(); }; } }
  if (Object.keys(set).length) { await update('contacts', lead.id, set); undo.push(() => update('contacts', lead.id, Object.fromEntries(Object.keys(set).map(k => [k, k === 'phone_wrong' ? false : lead[k] ?? null])))); }
  return async () => { for (const f of undo.reverse()) await f(); };
}
const said = v => v.lost && v.interested === 'No' ? `Closed as lost: ${v.lost.toLowerCase()}` : v.call_status === 'Wrong Number' ? 'Wrong number. Taken out of the calling list' : `${RESULT.find(x => x[0] === v.call_status)[1]}. ${v.next ? `Next call ${relDay(v.next).toLowerCase()}, ${fmtDate(v.next).replace(/ \d{4}$/, '')}${v.next_time ? ', ' + fmtTime(v.next_time) : ''}` : 'No follow-up set'}`;
export const callForm = (lead, after) => { const { form } = openForm({ title: `Log a call with ${lead.name}`, list: callFields(), save: 'Save call', after, onSave: async (v, _f, once) => { const undo = await saveCall(lead, v, once); toast(`Call saved. ${said(v)}`, 'ok', () => undo().then(() => { toast('Call removed'); after?.(); }).catch(fail)); } }); followResult(form); };

// The call saved last, shown above the next one with its Undo, where it covers nothing.
let just = null;
const justLine = () => just && Date.now() - just.at < 9e5 && just.by === app.email ? html`<div class="banner row" id="did" role="status"><span class="grow">${just.text}</span><button class="btn small" data-act="undo">Undo</button></div>` : '';
const callName = v => (RESULT.find(x => x[0] === v) || [, v])[1];

export async function calling(root, { refresh, go }) {
  const undoIt = (_, el) => busy(el, async () => { const u = just; await u.undo(); just = null; toast('Call removed'); refresh(); });
  const w = await myWork(), lastCall = {}; w.calls.forEach(c => { if (!lastCall[c.contact_id]) lastCall[c.contact_id] = c; });
  const dueIds = new Map(dueList(w).filter(d => dueNow(d) && d.lead?.id).reverse().map(d => [d.lead.id, d]));
  const heat = { hot: 0, warm: 1, cold: 3 }, skip = local.get('eps_skip_' + today(), []), ahead = new Set(dueList(w).filter(d => !dueNow(d) && d.kind === 'Follow-up').map(d => d.row.contact_id)), later = dueList(w).filter(d => d.day === today() && !dueNow(d));
  const queue = w.mine.filter(l => callable(l) && !skip.includes(l.id) && (dueIds.has(l.id) || dayOf(lastCall[l.id]?.created_at) !== today()) && (dueIds.has(l.id) || !ahead.has(l.id)))
    .sort((a, b) => (dueIds.has(b.id) - dueIds.has(a.id)) || (!!lastCall[a.id] - !!lastCall[b.id]) || ((heat[String(a.lead_status).toLowerCase()] ?? 2) - (heat[String(b.lead_status).toLowerCase()] ?? 2)) || String(lastCall[a.id]?.created_at || '').localeCompare(lastCall[b.id]?.created_at || ''));
  const done = w.calls.filter(c => dayOf(c.created_at) === today()).length, first = queue[0], T = app.targets.telecaller.daily.calls;
  if (!first) { const free = w.leads.filter(l => !l.assigned_to && callable(l)).length; paint(root, html`<div class="head"><h1>Calling</h1>${justLine()}</div><div class="empty"><h2>${w.mine.length ? 'Your calling list is finished' : 'You have no leads yet'}</h2><p>${later.length ? `Next is ${later[0].lead?.name || 'a lead'} at ${fmtTime(later[0].time)}. ` : ''}${done} ${done === 1 ? 'call' : 'calls'} logged today.${free ? ` ${free} leads are free to claim.` : ''}</p>${skip.length ? html`<button class="btn" data-act="reset">Bring back ${skip.length} skipped</button> ` : ''}<a class="btn primary" href="#/leads">${free ? 'Claim a free lead' : 'Add or import leads'}</a></div>`); return actions(root, { undo: undoIt, reset: () => { local.del('eps_skip_' + today()); refresh(); } }); }
  const lead = (await all('contacts', q => q.eq('id', first.id)))[0] || first, due = dueIds.get(lead.id), lc = lastCall[lead.id];
  const why = l => dueIds.has(l.id) ? tag(dueIds.get(l.id).day < today() ? 'Late' : 'Due today', dueIds.get(l.id).day < today() ? 'bad' : 'due') : lastCall[l.id] ? '' : tag('New', 'brand');
  const same = due?.note && due.note === lead.notes;
  paint(root, html`<div class="head"><h1>Calling</h1>${justLine()}</div><div class="split" style="margin-top:0"><div class="caller panel">
    <div class="row whom"><div class="grow"><p class="who">${lead.name}</p><p>${[lead.company, lead.city].filter(Boolean).join(', ')} ${quality(lead.lead_status)}${due ? tag((relDay(due.day) === 'Today' ? 'Due today' : relDay(due.day)) + atTime(due), 'due') : ''}</p></div><div class="row"><a class="btn primary dial" href="${callLink(lead.phone)}">${icon('phone')}Call ${lead.phone}</a><a class="btn dial" target="_blank" rel="noopener" href="${waLink(lead.phone)}" aria-label="WhatsApp">${icon('chat')}<span>WhatsApp</span></a></div></div>
    ${facts([['Last call', lc ? `${fmtDateTime(lc.created_at)}, ${callName(lc.call_status)}` : 'Never called'], ['Last note', lc?.discussion_notes], ['Why now', due?.note], ['Lead notes', same ? '' : lead.notes]])}
    <form novalidate><fieldset class="results"><legend>What happened? <small>“Not reachable” and “Wrong number” save straight away.<i class="keys"> With the keys 1 to 4, Enter saves.</i></small></legend>${RESULT.map(([v, n], i) => html`<label><input type="radio" name="call_status" value="${v}"><span><kbd>${i + 1}</kbd>${n}</span></label>`)}<small class="err" id="f-call_status-e" aria-live="polite"></small></fieldset>
      <div class="fields">${fields(callFields().slice(1))}</div><div class="dock"><button type="button" class="btn" data-act="skip">Skip for today</button><button type="button" class="btn" data-act="open">Full history</button><button type="button" class="btn" data-act="meet">Book meeting</button><span class="grow"></span><button class="btn primary">Save and next${icon('right')}</button></div><div class="row also"><button type="button" class="btn" data-act="skip">Skip for today</button><button type="button" class="btn" data-act="open">Full history</button><button type="button" class="btn" data-act="meet">Book meeting</button></div></form></div>
    <div class="stack"><section class="panel">${meter('Calls today', done, T)}</section><section class="panel flush"><div class="ph"><h2>Up next</h2><span class="muted">${queue.length - 1} waiting</span></div>${queue.length > 1 ? html`<ul class="queue">${queue.slice(1, 8).map(l => html`<li><div>${l.name}<small>${l.company || l.city || ''}</small></div>${why(l)}</li>`)}</ul>` : html`<p class="empty">This is the last one.</p>`}</section>${later.length ? html`<section class="panel flush"><h2>Later today</h2><ul class="queue">${later.slice(0, 5).map(d => html`<li><span class="when">${fmtTime(d.time)}</span><div>${d.lead?.name || 'Lead'}<small>${d.note || ''}</small></div></li>`)}</ul></section>` : ''}</div></div>`);
  const form = $('form', root), once = newOnce(), E = form.elements; followResult(form);
  const wants = [...form.querySelectorAll('[name=interested]')]; wants.forEach((x, i) => x.nextElementSibling.insertAdjacentHTML('afterbegin', `<kbd>${i + 1}</kbd>`));
  form.addEventListener('input', () => { window.epsUnsaved = true; });
  const save = () => { const v = read(form, callFields()); if (v) busy($('.dock .primary', form), async () => { const undo = await saveCall(lead, v, once); window.epsUnsaved = false; just = { at: Date.now(), by: app.email, text: `${lead.name}: ${said(v)}`, undo }; refresh(); window.scrollTo(0, 0); }); };
  form.onsubmit = e => { e.preventDefault(); save(); };
  // quick: a click, which saves the two short answers at once. A key only chooses: a stray key must not count as a call.
  const pick = (v, quick) => { const el = [...form.querySelectorAll('[name=call_status]')].find(x => x.value === v); el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); if (v === 'Not Reachable' || v === 'Wrong Number') quick ? save() : $('.dock .primary', form).focus(); else (v === 'Connected' ? form.querySelector('[name=interested]') : form.querySelector('.when-quick button') || el).focus(); };
  $$('.results label', form).forEach(l => { l.onclick = e => { if (!e.detail) return; e.preventDefault(); pick($('input', l).value, true); }; });
  $$('.results input', form).forEach(x => { x.onkeydown = e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); pick(x.value, true); } }; });
  const keys = e => { if (!root.isConnected) return document.removeEventListener('keydown', keys); if (e.ctrlKey || e.metaKey || e.altKey || $('dialog[open]') || e.target.matches?.('input:not([type=radio]),textarea,select') || !'1234'.includes(e.key)) return; e.preventDefault();
    // After “Connected” the numbers answer “Interested?”, unless the cursor is back on the results.
    if (E.call_status.value === 'Connected' && !e.target.closest?.('.results')) { const x = wants[e.key - 1]; if (x) { x.checked = true; x.focus(); x.dispatchEvent(new Event('input', { bubbles: true })); x.dispatchEvent(new Event('change', { bubbles: true })); } return; }
    pick(RESULT[e.key - 1][0]); };
  root.addEventListener('shown', () => document.addEventListener('keydown', keys), { once: true });
  actions(root, { undo: undoIt, skip: async () => { if (E.discussion_notes.value.trim() && !await ask('Skip and drop your note?', `“${E.discussion_notes.value.trim().slice(0, 120)}” is not saved. To keep it, choose what happened and save the call.`, 'Skip and drop it', false, 'Go back', true)) return; window.epsUnsaved = false; local.set('eps_skip_' + today(), [...skip, lead.id]); refresh(); }, open: () => openLead(lead.id, refresh), meet: () => bookMeeting(lead, () => { if (!E.call_status.value) pick('Connected'); }) });
}

export function bookMeeting(lead, after) {
  const people = staff('field_exec').map(p => [p.email, who(p.email)]); if (!people.length || !app.v2) for (const e of ['sales@epsworldwide.in', 'fieldexec@epsworldwide.in']) if (!people.some(p => p[0] === e)) people.push([e, e]);
  openForm({ title: `Book a meeting with ${lead.name}`, list: [{ k: 'date', label: 'Date', type: 'date', req: 1, value: workday(1), valid: v => v >= today() || 'Choose today or a later date.' }, { k: 'time', label: 'Time', type: 'time', req: 1, value: '11:00' }, { k: 'assigned_to', label: 'Who will go', type: 'select', req: 1, blank: 'Choose', options: people }, ...(app.v2 ? [{ k: 'location', label: 'Address', span: 1 }] : []), { k: 'agenda', label: 'Agenda', type: 'textarea', span: 1 }], save: 'Book meeting', after, onSave: async (v, _f, once) => {
    const clash = (await all('meetings', q => q.eq('assigned_to', v.assigned_to).eq('date', v.date).eq('status', 'scheduled'))).find(m => Math.abs(mins(m.time) - mins(v.time)) < 60);
    if (clash && !await ask('That time looks busy', `${who(v.assigned_to)} already has ${clash.contact_name} at ${fmtTime(clash.time)}.`, 'Book anyway')) return false;
    await insert('meetings', { ...v, contact_id: lead.id, phone: lead.phone, contact_name: lead.company ? `${lead.name} (${lead.company})` : lead.name, status: 'scheduled', created_by: app.user.email }, once); toast(`Meeting booked with ${who(v.assigned_to)}`);
  } });
}
const mins = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + m; };

// ---------- Follow-ups ----------
export async function followups(root, { refresh }) {
  const w = await myWork(), rows = dueList(w).map(d => ({ ...d, name: d.lead?.name || 'Lead removed' })), t = today(), late = rows.filter(r => r.day < t).length;
  paint(root, html`<div class="head"><h1>Follow-ups</h1></div>${strip([['Late', late, '', late ? 'late' : ''], ['Today', rows.filter(r => r.day === t).length], ['Next 7 days', rows.filter(r => r.day > t && r.day <= addDays(t, 7)).length], ['Later', rows.filter(r => r.day > addDays(t, 7)).length]])}<div class="block" id="t"></div>`);
  table($('#t', root), { rows, name: 'follow-ups', empty: 'No follow-ups waiting. They are created when you log a call.', filters: [{ k: 'w', label: 'When', options: [['late', 'Late'], ['today', 'Today'], ['next', 'Coming up']], test: (r, v) => v === 'late' ? r.day < t : v === 'today' ? r.day === t : r.day > t }],
    columns: [{ h: 'Lead', m: 'title', get: r => r.name, show: r => r.lead?.id ? html`<button class="link" data-act="open" data-id="${r.lead.id}">${r.name}</button><small>${r.lead.company || ''}</small>` : r.name }, { h: 'Due', m: 'side', get: r => r.day + ' ' + (r.time || ''), show: r => html`<span class="${r.day < t ? 'late' : ''}">${relDay(r.day)}${atTime(r)}</span><small>${fmtDate(r.day)}</small>`, keep: 1 }, { h: 'Type', get: r => r.type, phone: false }, { h: 'Note', get: r => r.note, m: 'line' }, { h: '', m: 'act', show: r => html`<div class="row">${r.lead?.phone ? html`<a class="btn small" href="${callLink(r.lead.phone)}">${icon('phone')}Call</a><button class="btn small" data-act="log" data-id="${r.lead.id}">${icon('pen')}Log call</button>` : ''}<button class="btn small" data-act="move" data-id="${r.id}">Move</button><button class="btn small" data-act="done" data-id="${r.id}" data-table="${r.table}">${icon('check')}Done</button></div>` }] });
  actions(root, { open: id => openLead(id, refresh), log: id => callForm(w.byId[id], refresh), done: (id, el) => finish(el, id, refresh),
    move: id => { const r = rows.find(x => x.id === id); openForm({ title: `Move ${r.name}`, list: [{ k: 'day', label: 'New date', type: 'date', req: 1, value: workday(1) }, ...(app.v7 || r.table === 'reminders' ? [{ k: 'time', label: 'At', type: 'time', value: r.time }] : []), { k: 'note', label: 'Note', type: 'textarea', span: 1, value: r.note }], save: 'Move', after: refresh, onSave: async (v, _f, once) => { await update(r.table, id, r.table === 'follow_ups' ? { follow_up_date: v.day, follow_up_time: v.time || null, follow_up_notes: v.note } : { reminder_date: new Date(`${v.day}T${v.time || '10:00'}:00+05:30`).toISOString(), reminder_text: v.note }); toast('Moved to ' + fmtDate(v.day) + (v.time ? ', ' + fmtTime(v.time) : '')); } }); } });
}

// Tells a telecaller when a promised time has come, wherever they are in the CRM.
export function callAlarm() {
  const told = new Set(); return setInterval(async () => {
    if (app.role !== 'telecaller' || !app.v7 || document.hidden) return; const now = clockOf(new Date()), from = clockOf(new Date(Date.now() - 10 * 60000));
    try { for (const f of await must(app.sb.from('follow_ups').select('*').eq('user_id', myId()).eq('status', 'pending').eq('follow_up_date', today()).lte('follow_up_time', now))) { const t = (f.follow_up_time || '').slice(0, 5); if (told.has(f.id) || t < from) continue; told.add(f.id); const [l] = await all('contacts', q => q.eq('id', f.contact_id)); if (l && l.assigned_to === myId()) toast(`It is ${fmtTime(t)}: call ${l.name}, ${l.phone}`, 'due', () => { location.hash = '#/leads/' + l.id; }, 'Open'); } } catch (e) { console.warn(e.message); }
  }, 30000);
}

export async function callLog(root, { refresh }) {
  const w = await myWork(); paint(root, html`<div class="head"><h1>Call log</h1><span class="muted">Last 90 days</span></div><div id="t"></div>`);
  table($('#t', root), { rows: w.calls.map(c => ({ ...c, lead: w.byId[c.contact_id]?.name || 'Lead removed' })), name: 'calls', empty: 'No calls yet. Press “Calling” to start.', open: id => { const c = w.calls.find(x => x.id === id); if (w.byId[c.contact_id]) openLead(c.contact_id, refresh); }, filters: [{ k: 'r', label: 'Result', options: RESULT, test: (r, v) => r.call_status === v }],
    columns: [{ h: 'Lead', get: r => r.lead, m: 'title' }, { h: 'When', get: r => r.created_at, show: r => fmtDateTime(r.created_at), m: 'sub' }, { h: 'Result', get: r => callName(r.call_status), m: 'sum', show: r => tag(callName(r.call_status), r.call_status === 'Connected' ? 'good' : '') }, { h: 'Interested', get: r => r.interested, phone: false }, { h: 'Minutes', get: r => num(r.duration_minutes), show: r => num(r.duration_minutes), right: 1, phone: false }, { h: 'Notes', get: r => r.discussion_notes, m: 'line' }] });
}

export async function progress(root) {
  const w = await myWork(), T = app.targets.telecaller, t = today(), box = (name, from, k) => { const c = w.calls.filter(x => dayOf(x.created_at) >= from); return html`<section class="panel"><h2>${name}</h2><div class="meters">${meter('Calls', c.length, T[k].calls)}${meter('Connected', c.filter(x => x.call_status === 'Connected').length, T[k].connected)}${meter('Meetings booked', w.meet.filter(m => dayOf(m.created_at) >= from && m.status !== 'cancelled').length, T[k].meetings)}</div></section>`; };
  const month = w.calls.filter(c => monthOf(c.created_at) === monthOf(t)), live = month.filter(c => c.call_status === 'Connected');
  paint(root, html`<div class="head"><h1>My progress</h1></div><div class="two" style="margin-top:0">${box('Today', t, 'daily')}${box('This week', weekStart(), 'weekly')}${box('This month', t.slice(0, 8) + '01', 'monthly')}</div>
    <div class="two"><section class="panel"><h2>Call results this month</h2>${bars(CALL_RESULTS.map(r => [callName(r), month.filter(c => c.call_status === r).length]))}</section><section class="panel"><h2>This month in short</h2>${facts([['Connected rate', pct(live.length, month.length) + '%'], ['Said yes', live.filter(c => c.interested === 'Yes').length], ['Average call', live.length ? (live.reduce((s, c) => s + num(c.duration_minutes), 0) / live.length).toFixed(1) + ' min' : '–'], ['Leads won', w.mine.filter(l => l.stage === 'won').length]])}</section></div>`);
}

// ---------- Email templates ----------
const fill = (text, lead) => text.replaceAll('[Contact Name]', lead?.name || '[Contact Name]').replaceAll('[Company]', lead?.company || '[Company]').replaceAll('[Your Name]', app.name).replaceAll('[Email Address]', app.user.email).replace('Dear Sir/Madam', lead?.name ? `Dear ${lead.name}` : 'Dear Sir/Madam');
export async function emailTo(lead) {
  const mine = await all('email_templates', q => q.eq('user_id', myId())), opts = [...mine.map(t => [t.id, t.template_name]), ...Object.keys(library).map(k => ['lib:' + k, k])];
  const get = id => id.startsWith('lib:') ? library[id.slice(4)] : mine.find(t => t.id === id);
  const first = get(opts[0][0]);
  const { d, form } = openForm({ title: `Email ${lead.name}`, wide: true, intro: 'Opens in your own email app, ready to check and send.', list: [{ k: 't', label: 'Template', type: 'select', options: opts }, { k: 'subject', label: 'Subject', req: 1, span: 1, value: fill(first.subject, lead) }, { k: 'body', label: 'Message', type: 'textarea', rows: 14, req: 1, span: 1, value: fill(first.body, lead), hint: 'Replace anything left in [square brackets].' }], save: 'Open in email', onSave: async (v, _f, once) => { location.href = `mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent(v.subject)}&body=${encodeURIComponent(v.body.replace(/\n/g, '\r\n'))}`; } });
  form.elements.t.onchange = () => { const t = get(form.elements.t.value); form.elements.subject.value = fill(t.subject, lead); form.elements.body.value = fill(t.body, lead); };
}
export async function templates(root, { refresh }) {
  const mine = await all('email_templates', q => q.eq('user_id', myId())), F = [{ k: 'template_name', label: 'Name', req: 1, span: 1 }, { k: 'subject', label: 'Subject', req: 1, span: 1 }, { k: 'body', label: 'Message', type: 'textarea', rows: 14, req: 1, span: 1, hint: '[Contact Name], [Company], [Your Name] and [Email Address] are filled in for you.' }];
  const edit = (t, id) => openForm({ title: id ? 'Edit template' : 'New template', list: F, values: t, wide: true, after: refresh, onSave: async (v, _f, once) => { if (id) await update('email_templates', id, v); else await insert('email_templates', { ...v, user_id: myId() }); toast('Template saved'); } });
  paint(root, html`<div class="head"><h1>Email templates</h1><button class="btn primary" data-act="new">${icon('plus')}New template</button></div><p class="muted">To send one, open a lead and press Email.</p>
    <section class="block"><h2>Mine</h2>${mine.length ? html`<ul class="queue">${mine.map(t => html`<li><div><strong>${t.template_name}</strong><small>${t.subject}</small></div><button class="btn small" data-act="edit" data-id="${t.id}">Open</button><button class="btn small" data-act="del" data-id="${t.id}">${icon('trash')}Delete</button></li>`)}</ul>` : html`<p class="empty">None yet. Start from one below or write your own.</p>`}</section>
    <section class="block"><h2>Ready-made</h2><ul class="queue">${Object.entries(library).map(([k, t]) => html`<li><div><strong>${k}</strong><small>${t.subject}</small></div><button class="btn small" data-act="use" data-id="${k}">Use and edit</button></li>`)}</ul></section>`);
  actions(root, { new: () => edit({}), edit: id => edit(mine.find(t => t.id === id), id), use: k => edit({ template_name: k, ...library[k] }), del: async id => { if (await ask('Delete this template?', 'It cannot be brought back.', 'Delete', true)) try { await remove('email_templates', id); toast('Template deleted'); refresh(); } catch (e) { fail(e); } } });
}
