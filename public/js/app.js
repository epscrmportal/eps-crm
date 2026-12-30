import { html, paint, $, $$, actions, local, phoneKey, trusted, fmtDate, today } from './core.js';
import { app, init, login, logout, startSession, all, live, explain, must } from './data.js';
import { ROLES } from './config.js';
import { busy, fail, route, toast, forgetLists, forgetDrafts, openForm, dialog } from './ui.js';
import { icon } from './icons.js';
import * as sales from './views/sales.js';
import * as field from './views/field.js';
import * as orders from './views/orders.js';
import * as money from './views/collections.js';
import * as pay from './views/payroll.js';
import * as admin from './views/admin.js';
import * as reg from './views/registers.js';
import * as bill from './views/billing.js';
import { attention } from './views/attention.js';

// Every screen, who can open it, and which tables refresh it when they change.
const V = {
  home: ['Dashboard', null, null],
  leads: ['Leads', sales.leads, ['telecaller', 'admin'], ['contacts']],
  call: ['Calling', sales.calling, ['telecaller']],
  followups: ['Follow-ups', sales.followups, ['telecaller'], ['follow_ups']],
  meetings: ['Meetings', field.meetings, ['telecaller', 'field_exec', 'admin'], ['meetings']],
  calls: ['Call log', sales.callLog, ['telecaller']],
  templates: ['Email templates', sales.templates, ['telecaller', 'admin']],
  progress: ['My progress', sales.progress, ['telecaller']],
  cards: ['Business cards', field.cards, ['field_exec', 'admin']],
  activities: ['Activity log', field.activities, ['field_exec', 'admin']],
  clients: ['Client registration', field.registrations, ['field_exec', 'accounts', 'admin']],
  handover: ['Courier handover', orders.handover, ['orders', 'admin']],
  orders: ['Walk-in orders', orders.list, ['orders', 'admin'], ['orders']],
  'new-order': ['New order', orders.create, ['orders', 'admin']],
  outstanding: ['Outstanding', money.outstanding, ['collections', 'admin'], ['orders', 'collections']],
  refunds: ['Refunds', money.refunds, ['collections', 'accounts', 'admin'], ['orders']],
  invoices: ['Walk-in invoices', money.invoices, ['collections', 'accounts'], ['orders']],
  receipts: ['Receipts', money.receipts, ['collections', 'accounts', 'admin'], ['collections']],
  billing: ['Billing check', bill.check, ['admin', 'accounts']],
  payroll: ['Payroll', pay.payroll, ['accounts']],
  staff: ['Payroll staff', pay.staffList, ['accounts']],
  reports: ['Team reports', admin.reports, ['admin'], ['calls', 'meetings']],
  incentives: ['Incentives', admin.incentives, ['admin']],
  employees: ['Employees', reg.employees, ['admin']],
  vendors: ['Vendors', reg.vendors, ['admin']],
  contracts: ['Contracts', reg.contracts, ['admin']],
  vehicles: ['Vehicles', reg.vehicles, ['admin']],
  logins: ['Logins and roles', admin.logins, ['admin']],
  audit: ['Audit log', admin.auditLog, ['admin']],
  settings: ['Settings', admin.settings, ['admin']],
};
const HOME = { telecaller: sales.home, field_exec: field.home, orders: orders.home, collections: money.home, accounts: pay.home, admin: admin.home };
const NAV = {
  telecaller: 'home |Work call leads followups meetings |Records calls templates progress',
  field_exec: 'home |Field-work meetings cards activities clients',
  orders: 'home |Shipments new-order handover orders', collections: 'home |Payments outstanding receipts refunds |Records invoices', accounts: 'home |Payroll payroll staff |Records receipts refunds invoices billing clients',
  admin: 'home |Sales leads meetings |Operations orders handover outstanding receipts refunds billing |Performance reports incentives |Records clients cards activities templates |Company employees vendors contracts vehicles |System logins audit settings',
};
const SUB = { call: 'One lead at a time, most urgent first', leads: 'Everyone EPS is selling to', followups: 'What you promised to do next', meetings: 'Client visits, booked and held', calls: 'Every call you logged', templates: 'Emails ready to send', progress: 'Your numbers against target', cards: 'People met in the field', activities: 'Visits, BNI meetings and leads', clients: 'New client paperwork', orders: 'Walk-in clients. Corporate shipments are in Xpresion', 'new-order': 'Walk-in clients only', handover: 'Give booked parcels to a courier', outstanding: 'Money still to come in', receipts: 'Money received', refunds: 'Money to pay back, and what was paid back', invoices: 'Invoices from Xpresion, by customer', billing: 'What couriers charged against what clients were billed', payroll: 'Attendance and salaries', staff: 'Who is paid through payroll', reports: 'Calls and meetings against target', incentives: 'Monthly bonus from real results', employees: 'Staff records', vendors: 'Transporters and suppliers', contracts: 'Client agreements and renewals', vehicles: 'Papers and service dates', logins: 'Who can open the CRM, and what they see', audit: 'Who changed what, and when', settings: 'Company details, targets and incentives' };
const FIND = { telecaller: 'Search leads by name or phone', field_exec: 'Search meetings and cards', orders: 'Search orders, names or AWBs', collections: 'Search customers and orders', accounts: 'Search walk-in customers and orders', admin: 'Search leads, orders and pages' };
const initials = n => String(n || '?').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join('');
const root = $('#app');
let badge = {}, seq = 0, alarm;

export const go = path => { if (location.hash === '#/' + path) render(); else location.hash = '#/' + path; };
const canOpen = v => V[v] && (v === 'home' || V[v][2].includes(app.role));

function theme(set) { const t = set || local.get('eps_theme') || 'light'; document.documentElement.dataset.theme = t; if (set) local.set('eps_theme', set); return t; }

// Larger text, for this computer or phone.
const SIZES = [['normal', '100%'], ['large', '115%'], ['very large', '130%']], size = set => { const n = Number(local.get('eps_size')) || 0; if (set) { document.documentElement.style.fontSize = n ? SIZES[n][1] : ''; document.documentElement.dataset.zoom = n; } return n; };

// ---------- Screen lock ----------
// A counter computer is used by several people. After a while without a key or a click the CRM asks for the password
// again, so that orders and money are saved under the right name. What was typed stays behind the lock.
const IDLE = { orders: 10, collections: 10, accounts: 10, admin: 15, telecaller: 30, field_exec: 60 }; // minutes
let watch, locked = false, unlock = () => {};
// Two tabs of the same person open together: one password is enough.
window.addEventListener('storage', e => { if (e.key === 'eps_open' && locked && local.get('eps_open')?.by === app.email) unlock(); });
const alive = () => { if (!locked) local.set('eps_seen', Date.now()); }, idle = () => Date.now() - (Number(local.get('eps_seen')) || Date.now()) > IDLE[app.role] * 6e4;
for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => { if (!app.role || app.demo || locked) return; if (idle()) lock(); else if (Date.now() - (alive.at || 0) > 5000) { alive.at = Date.now(); alive(); } }, true);
function lock() {
  if (locked || app.demo || !app.role) return; locked = true; local.set('eps_lock', 1); $$('[popover]').forEach(p => p.matches(':popover-open') && p.hidePopover());
  const d = dialog(html`<form class="dlg" novalidate><h2>Locked</h2><p>${app.name} is logged in here. Type the password to go on where you stopped.</p><input type="email" autocomplete="username" value="${app.email}" hidden readonly><div class="field"><label for="lk">Password for ${app.email}</label><input id="lk" type="password" autocomplete="current-password"><small class="err" role="alert"></small></div><footer><button type="button" class="btn" data-other>I am someone else</button><button class="btn primary">Unlock</button></footer></form>`, { label: 'Locked' });
  d.classList.add('lock'); d.addEventListener('cancel', e => e.preventDefault()); d.addEventListener('mousedown', e => { if (e.target === d) e.stopImmediatePropagation(); }, true); d.addEventListener('close', () => { if (locked) { locked = false; lock(); } });
  const say = t => { $('.err', d).textContent = t; }, open = () => { locked = false; local.del('eps_lock'); alive(); d.close(); }; unlock = open;
  $('form', d).onsubmit = e => { e.preventDefault(); const pw = $('#lk', d).value; if (!pw) return say('Type your password.'); say(''); busy($('.primary', d), async () => { const { error } = await app.sb.auth.signInWithPassword({ email: app.email, password: pw }); if (error) { $('#lk', d).select(); return say(explain(error)); } open(); local.set('eps_open', { by: app.email, at: Date.now() }); }); };
  $('[data-other]', d).onclick = async () => { if (typed() && !confirm(`${app.name} has unsaved changes here. Log out anyway?`)) return; window.epsUnsaved = false; open(); clearInterval(watch); forgetDrafts(); await logout(); location.hash = ''; gate(); };
  $('#lk', d).focus();
}

function gate(message) {
  document.title = 'Log in, EPS CRM';
  const side = html`<aside><div class="logo" style="padding:0"><img src="icon.svg" alt=""><span>EPS CRM</span></div><h1>From first call to final delivery</h1>${route(['Lead', 'Meeting', 'Order', 'Delivery', 'Payment'], 2)}</aside>`;
  if (app.demo) {
    paint(root, html`<main class="gate">${side}<div class="pick"><h2>Practice mode</h2><p class="muted">Made-up sample data. Nothing here touches your real CRM, and it resets when you reload.</p>${Object.entries(ROLES).map(([k, v]) => html`<button class="btn" data-act="as" data-id="${k}">${icon({ telecaller: 'call', field_exec: 'map', orders: 'orders', collections: 'outstanding', accounts: 'payroll', admin: 'logins' }[k])}<span class="grow" style="text-align:left">${v}</span>${icon('right')}</button>`)}</div></main>`);
    actions(root, { as: r => enter(() => login(r === 'accounts' ? 'accounts@epsworldwide.in' : r + '@demo.eps', 'demo')) });
    return;
  }
  paint(root, html`<main class="gate">${side}<form novalidate><h2>Log in</h2><div class="field"><label for="em">Email</label><input id="em" type="email" autocomplete="username" required></div>
    <div class="field"><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" required></div><label class="row"><input type="checkbox" id="showpw"> Show password</label>
    <p class="err" role="alert" style="color:var(--bad)">${message || ''}</p><button class="btn primary">Log in</button><button type="button" class="link" data-act="forgot">Forgot password?</button></form></main>`);
  const form = $('form', root), say = t => { $('.err', form).textContent = t; };
  $('#showpw').onchange = e => { $('#pw').type = e.target.checked ? 'text' : 'password'; };
  form.onsubmit = e => { e.preventDefault(); const em = $('#em').value.trim(), pw = $('#pw').value; if (!em || !pw) return say('Enter your email and password.'); say(''); busy($('.primary', form), async () => { try { await login(em, pw); } catch (x) { return say(x.message); } local.del('eps_lock'); alive(); opened(); }); };
  actions(root, { forgot: async () => { const em = $('#em').value.trim(); if (!em) return say('Type your email above first.'); const { error } = await app.sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + location.pathname }); say(error ? explain(error) : `If ${em} has a login, a reset link is on its way.`); } });
}
async function enter(work) { try { await work(); opened(); } catch (e) { fail(e); } }

function newPassword() {
  paint(root, html`<main class="gate"><aside><div class="logo" style="padding:0"><img src="icon.svg" alt="">EPS CRM</div><h1>Choose a new password</h1></aside><form><div class="field"><label for="np">New password</label><input id="np" type="password" minlength="8" autocomplete="new-password" required><small>At least 8 characters.</small></div><button class="btn primary">Save password</button></form></main>`);
  $('form', root).onsubmit = e => { e.preventDefault(); busy($('.primary', root), async () => { await must(app.sb.auth.updateUser({ password: $('#np').value })); toast('Password saved'); history.replaceState(null, '', location.pathname); await boot(); }); };
}

function opened() {
  if (!app.role) {
    paint(root, html`<main class="boot"><h1>Your login has no role yet</h1><p>Ask an admin to open Logins and roles and choose your role. Then log in again.</p><p><button class="btn" data-act="out">Log out</button></p></main>`);
    return actions(root, { out: async () => { await logout(); gate(); } });
  }
  // Long menus are split in groups that open and close. The groups used every day are open to start with.
  const nav = NAV[app.role].split(' '), groups = []; for (const n of nav) n[0] === '|' ? groups.push([n.slice(1).replace('-', ' '), []]) : groups.length ? groups.at(-1)[1].push(n) : groups.push(['', [n]]);
  const folds = nav.length > 16, isOpen = g => (local.get('eps_nav', null) || { Sales: 1, Operations: 1 })[g], link = n => html`<a href="#/${n}" data-nav="${n}" title="${V[n][0]}">${icon(n.replace('-', ''))}<span>${V[n][0]}</span></a>`;
  const mini = local.get('eps_mini') ? 'mini' : '', out = app.demo ? 'Change role' : 'Log out';
  paint(root, html`<div class="frame ${mini}"><div class="rail"><div class="logo"><img src="icon.svg" alt=""><span>EPS CRM</span></div><nav aria-label="Main">${groups.map(([g, l]) => !g ? l.map(link) : folds ? html`<button class="grp" data-act="grp" data-id="${g}" aria-expanded="${String(!!isOpen(g))}"><span>${g}</span>${icon('down')}</button><div class="grpin">${l.map(link)}</div>` : html`<p>${g}</p>${l.map(link)}`)}</nav>
    <button class="fold" data-act="fold" aria-label="Collapse or expand the menu">${icon('collapse')}<span>Collapse menu</span></button></div>
    <div class="main"><header class="top"><button class="icb menu" data-act="menu" aria-label="Open menu">${icon('menu')}</button><div class="find">${icon('search')}<input type="search" placeholder="${innerWidth < 600 ? 'Search' : FIND[app.role]}" aria-label="${FIND[app.role]}" title="${FIND[app.role]}" autocomplete="off"><kbd>Ctrl K</kbd><div class="found" hidden></div></div><span class="grow"></span>
      <button class="icb" popovertarget="pop-bell" aria-label="Alerts">${icon('bell')}</button><button class="icb" data-act="theme" aria-label="Switch between light and dark">${icon(theme() === 'dark' ? 'sun' : 'moon')}</button><button class="usr" popovertarget="pop-me" aria-label="Your account"><span class="ava">${initials(app.name)}</span><span>${app.name}<small>${ROLES[app.role]}</small></span></button></header>
    <div popover id="pop-bell"><h2>Needs attention</h2><div id="alerts"><p>Looking…</p></div></div><div popover id="pop-me"><p style="padding-top:.6rem">${app.email}</p>${app.demo ? '' : html`<button data-act="pass">${icon('logins')}Change password</button>`}<button data-act="size">${icon('pen')}Text size: <span data-size>${SIZES[size()][0]}</span></button>${app.demo ? '' : html`<button data-act="lock">${icon('logins')}Lock this screen</button>`}<button data-act="out">${icon('logout')}${out}</button></div>
    ${app.demo ? html`<div class="banner practice">Practice mode. Sample data only, and it resets when you reload.</div>` : !app.v2 && app.role === 'admin' ? html`<div class="banner">The database upgrade has not been run yet, so receipts, tracking, documents and access rules are off. The steps are in README.md.</div>` : ''}
    <main id="view" tabindex="-1"></main></div></div>`);
  clearInterval(alarm); alarm = sales.callAlarm();
  actions(root, {
    grp: (g, el) => { const on = el.getAttribute('aria-expanded') !== 'true', now = { ...(local.get('eps_nav', null) || { Sales: 1, Operations: 1 }), [g]: on ? 1 : 0 }; el.setAttribute('aria-expanded', String(on)); local.set('eps_nav', now); },
    pass: () => { $('#pop-me').hidePopover(); openForm({ title: 'Change your password', list: [{ k: 'a', label: 'New password', type: 'password', req: 1, span: 1, hint: 'At least 8 characters.', valid: v => !v || v.length >= 8 || 'Use at least 8 characters.' }, { k: 'b', label: 'Type it again', type: 'password', req: 1, span: 1, valid: (v, f) => !v || v === f.elements.a.value || 'The two passwords are different.' }], save: 'Change password', onSave: async v => { await must(app.sb.auth.updateUser({ password: v.a })); toast('Password changed'); } }); },
    size: () => { local.set('eps_size', (size() + 1) % 3); size(true); $('[data-size]').textContent = SIZES[size()][0]; }, lock: () => { $('#pop-me').hidePopover(); lock(); },
    out: async () => { if (!leaveOk()) return; clearInterval(watch); local.del('eps_lock'); forgetDrafts(); await logout(); location.hash = ''; gate(); }, menu: () => $('.frame').classList.toggle('open'),
    fold: () => { const f = $('.frame').classList.toggle('mini'); f ? local.set('eps_mini', 1) : local.del('eps_mini'); },
    theme: (_, el) => { const t = theme(theme() === 'dark' ? 'light' : 'dark'); paint(el, icon(t === 'dark' ? 'sun' : 'moon')); },
  });
  $('.frame').addEventListener('click', e => { if (e.target === $('.frame') || e.target.closest('.rail a')) $('.frame').classList.remove('open'); if (e.target.closest('#pop-bell a')) $('#pop-bell').hidePopover(); });
  finder();
  if (!app.demo) live(['contacts', 'calls', 'meetings', 'orders', 'collections', 'follow_ups'], () => { const v = current()[0]; if (!locked && V[v]?.[3] && !$('dialog[open]') && !window.epsUnsaved && !document.activeElement?.matches('#view input,#view textarea,#view select')) render(true); });
  render(); refreshBadges();
  clearInterval(watch); if (!app.demo) { if (local.get('eps_lock') || idle()) lock(); else alive(); watch = setInterval(() => { if (local.get('eps_lock') || idle()) lock(); else newDay(); }, 20000); }
}

// A tab left open overnight shows today's work in the morning.
let drawn = today(); const newDay = () => { if (drawn !== today() && !typed() && !$('dialog[open]')) { drawn = today(); render(true); refreshBadges(); } };
const current = () => { const [v, ...rest] = (location.hash.replace(/^#\/?/, '') || 'home').split('/'); return [v, rest.map(decodeURIComponent).join('/')]; };
const typed = () => window.epsUnsaved || $$('dialog[open]').some(d => d.dataset.dirty);
// Forms that keep what was typed do not need the question.
const atRisk = () => window.epsUnsaved && !$('#view form[data-kept]') || $$('dialog[open]').some(d => d.dataset.dirty && !$('form[data-kept]', d));
const leaveOk = () => { if (atRisk()) return confirm('You have unsaved changes. Leave without saving?') && !(window.epsUnsaved = false); if (typed()) { window.epsUnsaved = false; toast('Not saved yet. What you typed is kept in this tab until you come back.'); } return true; };
let last = '', shown = '', opening = '';
async function render(quiet) {
  if (!app.role || !$('#view')) return;
  let [v, arg] = current(); if (!canOpen(v)) { v = 'home'; arg = ''; }
  if (!quiet && last && last !== location.hash && !leaveOk()) { history.replaceState(null, '', last); return; }
  // A record from the search or a link opens once. After that, a refresh must not bring its panel back.
  if (!quiet) opening = arg; else if (opening !== arg) arg = '';
  if (v !== shown) { forgetLists(); $$('.toast.bad').forEach(t => t.remove()); } shown = v;
  last = location.hash; const me = ++seq;
  $$('dialog[open]:not(.lock)').forEach(d => d.close());
  $$('[data-nav]').forEach(a => a.dataset.nav === v ? (a.setAttribute('aria-current', 'page'), a.scrollIntoView({ block: 'nearest' })) : a.removeAttribute('aria-current'));
  // The group of this page is open; the others are as the person left them.
  $$('.grp').forEach(g => { const l = local.get('eps_nav', null) || { Sales: 1, Operations: 1 }; g.setAttribute('aria-expanded', String(!!l[g.dataset.id] || !!$(`[data-nav="${v}"]`, g.nextElementSibling))); }); $(`[data-nav="${v}"]`)?.scrollIntoView({ block: 'nearest' });
  document.title = `${V[v][0]}, EPS CRM`;
  const box = document.createElement('main'); box.id = 'view'; box.tabIndex = -1;
  if (!quiet) paint($('#view'), html`<p class="muted">Loading…</p>`);
  try { await (v === 'home' ? HOME[app.role] : V[v][1])(box, { arg, go, refresh: () => { render(true); refreshBadges(); } }); }
  catch (e) { console.error(e); paint(box, html`<div class="empty"><h2>This page could not load</h2><p>${e.message}</p><button class="btn" data-again>Try again</button></div>`); $('[data-again]', box).onclick = () => location.reload(); }
  if (me !== seq || !$('#view')) return;
  const h = $('.head h1', box); if (h) { const w = document.createElement('div'); w.className = 'ttl'; h.replaceWith(w); const sub = v === 'home' ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date()) : SUB[v]; w.innerHTML = String(html`<h1>${v === 'home' ? 'Dashboard' : h.textContent}</h1><p>${sub}</p>`); }
  // Someone may be typing in the search box of this page while it is refreshed. What they typed and the cursor stay.
  const f = document.activeElement, typing = quiet && f?.closest?.('#view') && f.matches('input,textarea,select') && (f.id ? '#' + CSS.escape(f.id) : f.name ? `[name="${CSS.escape(f.name)}"]` : f.getAttribute('aria-label') ? `[aria-label="${CSS.escape(f.getAttribute('aria-label'))}"]` : ''), was = typing && { v: f.value, a: f.selectionStart, b: f.selectionEnd };
  $('#view').replaceWith(box); if (typing) { const n = $(typing, box); if (n) { if (n.value !== was.v) { n.value = was.v; n.dispatchEvent(new Event('input', { bubbles: true })); } n.focus({ preventScroll: true }); try { n.setSelectionRange(was.a, was.b); } catch { /* not a text box */ } } }
  if (!quiet) { window.scrollTo(0, 0); box.focus({ preventScroll: true }); }
  if (arg) opening = '';
  box.dispatchEvent(new CustomEvent('shown'));
}
// Once its panel is closed, the record is taken out of the address too.
document.addEventListener('close', () => setTimeout(() => { const [v, arg] = current(); if (app.role && arg && !opening && !$('dialog[open]')) { history.replaceState(null, '', '#/' + v); last = location.hash; } }), true);
async function refreshBadges() {
  let list; try { list = await attention(); } catch (e) { return console.warn(e.message); }
  const by = {}; for (const x of list) if (x.tone !== 'info' && Number(x.n)) { const p = x.to.split('|')[0]; by[p] = p === 'followups' ? (by[p] || 0) + x.n : Math.max(by[p] || 0, x.n); } // the same order can be on several lines
  $$('.grp').forEach(g => { $('b', g)?.remove(); const n = $$('[data-nav]', g.nextElementSibling).reduce((s, a) => s + (by[a.dataset.nav] || 0), 0); if (n) $('span', g).insertAdjacentHTML('afterend', String(html`<b aria-label="${n} need attention">${n > 99 ? '99+' : n}</b>`)); });
  $$('[data-nav]').forEach(a => { $('b', a)?.remove(); const n = by[a.dataset.nav]; if (n) a.insertAdjacentHTML('beforeend', String(html`<b aria-label="${n} need attention">${n > 99 ? '99+' : n}</b>`)); });
  const bell = $('.icb[popovertarget]'); if (!bell) return; const n = list.filter(x => x.tone !== 'info').length; n ? bell.dataset.n = '' : delete bell.dataset.n; bell.setAttribute('aria-label', n ? 'Alerts, something needs attention' : 'Alerts');
  paint($('#alerts'), list.length ? list.map(x => { const [page, f] = x.to.split('|'); return html`<a href="#/${page}" ${f ? trusted(`data-preset="${f}"`) : ''}>${icon(page.replace('-', ''))}<span>${x.n === '!' ? '' : x.n + ' '}${x.text}</span></a>`; }) : html`<p>Nothing needs you right now.</p>`);
}

function finder() {
  const inp = $('.find input'), out = $('.found'); let data = null, t; // Read again each time the box is opened: an order saved a moment ago must be found.
  inp.onfocus = () => { data = null; };
  const run = async () => {
    const q = inp.value.trim().toLowerCase(); if (q.length < 2) { out.hidden = true; return; }
    if (!data) { const L = canOpen('leads'), O = canOpen('orders') || canOpen('outstanding') || canOpen('invoices'), F = app.role === 'field_exec'; data = Promise.all([L ? all('contacts') : [], O ? all('orders') : [], F ? all('meetings', q => q.eq('assigned_to', app.user.email)) : [], F ? all('business_cards', q => q.eq('field_exec_email', app.user.email)) : []]); const mine = data; setTimeout(() => { if (data === mine) data = null; }, 60000); }
    let leads, ords, meets, cards; try { [leads, ords, meets, cards] = await data; } catch (e) { data = null; return fail(e); }
    const ph = phoneKey(q), hit = (...s) => s.some(x => String(x || '').toLowerCase().includes(q)), tel = (...p) => ph.length >= 4 && p.some(x => phoneKey(x).includes(ph));
    const res = [
      ...NAV[app.role].split(' ').filter(n => n[0] !== '|' && V[n][0].toLowerCase().includes(q)).map(n => [n, V[n][0], 'Screen']),
      ...leads.filter(c => hit(c.name, c.company, c.email) || tel(c.phone)).slice(0, 8).map(c => ['leads/' + c.id, c.name, `Lead, ${c.company || c.phone}`]),
      ...ords.filter(o => hit(o.order_id, o.forwarding_number, o.awb_no, o.xpresion_awb, o.customer_name, o.receiver_name) || tel(o.phone, o.receiver_phone)).slice(0, 8).map(o => [(canOpen('orders') ? 'orders/' : canOpen('outstanding') ? 'outstanding/' : 'invoices/') + o.order_id, `${o.order_id}, ${o.customer_name}`, `${o.origin} to ${o.destination}`]),
      ...meets.filter(m => hit(m.contact_name, m.location)).slice(0, 8).map(m => ['meetings/' + m.id, m.contact_name, `Meeting on ${fmtDate(m.date)}`]),
      ...cards.filter(c => hit(c.contact_name, c.company) || tel(c.phone)).slice(0, 8).map(c => ['cards', c.contact_name, `Business card, ${c.company || c.phone || ''}`, 'business-cards?q=' + encodeURIComponent(c.contact_name)]),
    ];
    paint(out, res.length ? res.map(r => html`<a href="#/${r[0]}" ${r[3] ? trusted(`data-preset="${r[3]}"`) : ''}>${r[1]}<small>${r[2]}</small></a>`) : html`<p>No match for “${inp.value}”.</p>`); out.hidden = false;
  };
  inp.oninput = () => { clearTimeout(t); t = setTimeout(run, 180); };
  inp.onkeydown = e => { if (e.key === 'Enter') $('a', out)?.click(); if (e.key === 'Escape') { inp.value = ''; out.hidden = true; } if (e.key === 'ArrowDown') { e.preventDefault(); $('a', out)?.focus(); } };
  out.onclick = e => { if (e.target.closest('a')) { out.hidden = true; inp.value = ''; } };
  document.addEventListener('click', e => { if (!e.target.closest('.find')) out.hidden = true; });
}
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { const i = $('.find input'); if (i) { e.preventDefault(); i.focus(); } } });
window.addEventListener('hashchange', () => render());
window.addEventListener('eps:changed', () => refreshBadges());
window.addEventListener('beforeunload', e => { if (atRisk()) e.preventDefault(); });

// Somebody else logged in on this computer, in another tab. This tab would save under the wrong name, so it stops.
function someoneElse(email) {
  const was = app.name; app.role = null; locked = false; clearInterval(watch); window.epsUnsaved = false; $$('dialog[open]').forEach(d => { delete d.dataset.dirty; d.close(); });
  paint(root, html`<main class="boot"><h1>${email} is logged in on this computer now</h1><p>This tab was open for ${was}. One computer can have one person logged in at a time, so that work is saved under the right name.</p><p class="row" style="justify-content:center;margin-top:1rem"><button class="btn primary" data-act="go">Go on as ${email}</button><button class="btn" data-act="out">Log in as ${was}</button></p></main>`);
  actions(root, { go: () => boot(), out: async () => { await logout(); gate(); } });
}

async function boot() {
  const { data } = await app.sb.auth.getSession();
  if (!data?.session) return gate();
  try { await startSession(data.session); } catch (e) { return gate(e.message); }
  opened();
}
theme(); size(true);
(async () => {
  try {
    await init(); let recovering = /type=(recovery|invite)/.test(location.hash);
    app.sb.auth.onAuthStateChange((ev, s) => { if (ev === 'PASSWORD_RECOVERY') { recovering = true; newPassword(); } if (s?.user && app.role && app.user && s.user.id !== app.user.id) return someoneElse(s.user.email); if (ev === 'SIGNED_OUT' && app.role) { app.role = null; locked = false; $$('dialog[open]').forEach(d => d.close()); gate('You have been signed out. Log in again.'); } });
    if (recovering) { await app.sb.auth.getSession(); newPassword(); } else await boot();
  } catch (e) { console.error(e); paint(root, html`<main class="boot"><h1>EPS CRM could not start</h1><p>${explain(e)}</p></main>`); }
})();
