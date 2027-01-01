import * as cfg from './config.js';
import { local, phoneKey } from './core.js';

export const app = {
  sb: null, demo: false, v2: false, v3: false, v5: false, v6: false, v7: false, v8: false, v9: false, billing: false, user: null, email: '', role: null, name: '', profiles: [], nameOf: {},
  company: { ...cfg.COMPANY }, targets: cfg.TARGETS, tiers: cfg.INCENTIVE_TIERS,
};

// Columns that only exist after supabase/01_upgrade.sql. Until then they are left out,
// so the app also works on the current database.
const NEW_COLUMNS = {
  contacts: ['stage', 'source', 'expected_value', 'lost_reason', 'updated_at'], meetings: ['location'],
  orders: ['customer_state', 'customer_gstin', 'awb_no', 'expected_delivery', 'cancel_reason', 'shipment_status', 'created_by', 'payment_tracked', 'amount_paid'],
  client_registrations: ['status'], employee_incentives: ['achievement'], payroll_entries: ['leave_opening'],
};
// Columns from supabase/03_walk_in_xpresion.sql.
const V3_COLUMNS = { orders: ['receiver_state', 'receiver_country', 'xpresion_awb', 'xpresion_invoice_no', 'xpresion_invoice_date', 'xpresion_invoice_amount', 'xpresion_invoice_path', 'xpresion_invoice_by'] };
// Columns from supabase/05_safe_records.sql.
const V5_COLUMNS = { orders: ['amount_note', 'corporate_note'], collections: ['allow_over'], payroll_entries: ['gross_salary'], bill_files: ['columns_used'] };
// Columns from supabase/06_daily_work.sql.
const V6_COLUMNS = { contacts: ['phone_wrong'], meetings: ['phone'], collections: ['void_reason'] };
// Columns from supabase/07_corrections.sql.
const V7_COLUMNS = { orders: ['courier_partner'], follow_ups: ['follow_up_time'] };
// Columns from supabase/11_joining_and_cheques.sql.
const V11_COLUMNS = { payroll_employees: ['joined_on', 'left_on'] };
// Columns from supabase/09_hardening.sql.
const V9_COLUMNS = { payroll_entries: ['seen'] };
// Columns from supabase/08_controls.sql.
const V8_COLUMNS = { payroll_entries: ['payments'] };
const fit = (table, row) => {
  if (Array.isArray(row)) return row.map(r => fit(table, r));
  const skip = [...(app.v2 ? [] : NEW_COLUMNS[table] || []), ...(app.v3 ? [] : V3_COLUMNS[table] || []), ...(app.v5 ? [] : V5_COLUMNS[table] || []), ...(app.v6 ? [] : V6_COLUMNS[table] || []), ...(app.v7 ? [] : V7_COLUMNS[table] || []), ...(app.v8 ? [] : V8_COLUMNS[table] || []), ...(app.v9 ? [] : V9_COLUMNS[table] || []), ...(app.v11 ? [] : V11_COLUMNS[table] || [])];
  return skip.length ? Object.fromEntries(Object.entries(row).filter(([k]) => !skip.includes(k))) : row;
};

export async function init() {
  app.demo = !!window.EPS_DEMO || new URLSearchParams(location.search).has('demo');
  if (app.demo) app.sb = (await import('./demo.js')).demoClient();
  else app.sb = window.supabase.createClient(window.EPS_TEST_URL || cfg.SUPABASE_URL, window.EPS_TEST_KEY || cfg.SUPABASE_KEY);
}

export function explain(error) {
  const m = error?.message || String(error);
  if (error?.code === '42501' || /row-level security|permission denied/i.test(m)) return 'Your login is not allowed to do that. Ask an admin to check your role.';
  if (error?.code === '23505') return 'That already exists. Check for a duplicate.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'No connection. Check your internet and try again.';
  if (/JWT|expired|refresh token/i.test(m)) return 'You have been signed out. Log in again.';
  if (/Invalid login credentials/i.test(m)) return 'Wrong email or password.';
  if (error?.code === 'PGRST204' || error?.code === '42703') return `The database is missing a column (${m}). Run supabase/01_upgrade.sql.`;
  return m;
}
export async function must(query) {
  let res; try { res = await query; } catch (e) { res = { error: e }; }
  if (res.error) { const e = new Error(explain(res.error)); e.code = res.error.code; e.lost = /Failed to fetch|NetworkError|Load failed|network/i.test(res.error.message || ''); throw e; }
  return res.data;
}

// Reads every matching row, 1,000 at a time, so totals are never cut short.
export async function all(table, filter, order = 'created_at', ascending = false) {
  if (!filter && order === 'created_at' && LISTS[table] && app.v6 && !app.demo) return list(table);
  filter ??= q => q; const out = [];
  for (let from = 0; ; from += 1000) {
    let q = filter(app.sb.from(table).select('*'));
    if (order) q = q.order(order, { ascending });
    if (order && order !== 'id' && order !== 'sr_no' && table !== 'crm_settings') q = q.order('id', { ascending: true });
    const page = await must(q.range(from, from + 999));
    out.push(...page);
    if (page.length < 1000) return out;
  }
}
// The reply to a save can get lost on a bad connection. "once" is made when a form opens and stays the same however often
// Save is pressed, so the database refuses a second copy and staff get the first one back.
// Leads and orders are the big lists. They are downloaded once, without the long texts, and after that only the rows that
// changed are asked for. Opening a record always reads that record fresh.
const LISTS = {
  contacts: { cols: 'id,name,phone,company,city,email,lead_status,stage,status,assigned_to,source,expected_value,phone_wrong,created_by,created_at,updated_at', stamp: 'updated_at' },
  orders: { cols: 'id,order_id,forwarding_number,customer_name,phone,receiver_name,receiver_phone,origin,destination,boxes,amount,amount_paid,amount_refunded,payment_method,payment_tracked,status,shipment_status,cancel_reason,service_type,expected_delivery,awb_no,client_type,xpresion_awb,xpresion_status,xpresion_error,xpresion_invoice_no,xpresion_invoice_date,xpresion_invoice_amount,xpresion_invoice_path,xpresion_invoice_by,created_by,created_at,updated_at', stamp: 'updated_at' },
};
const kept = new Map(), OVERLAP = 120000; // a slow save can land with a slightly older time
// Every page must arrive: a short list would mean wrong totals, so the number of rows is checked at the end.
async function pages(q, n) {
  const out = [];
  if (n === null) for (let i = 0; ; i++) { const p = await must(q().order('id', { ascending: true }).range(i * 1000, i * 1000 + 999)); out.push(...p); if (p.length < 1000) return out; }
  const total = Math.max(1, Math.ceil(n / 1000)); for (let i = 0; i < total; i += 6) out.push(...(await Promise.all([...Array(Math.min(6, total - i))].map((_, j) => must(q().order('id', { ascending: true }).range((i + j) * 1000, (i + j) * 1000 + 999))))).flat()); 
  return out.length >= n ? out : pages(q, null);
}
const count = async q => { let r; try { r = await q.select('id', { count: 'exact', head: true }); } catch (e) { r = { error: e }; } if (r.error) await must(Promise.resolve(r)); return typeof r.count === 'number' ? r.count : null; };
async function list(table, key = table, where = q => q, def = LISTS[table]) {
  const from = () => app.sb.from(table), read = () => where(from().select(def.cols + (table === 'orders' && app.v7 ? ',courier_partner' : ''))); let c = kept.get(key);
  if (c?.first) await c.first;
  if (c?.rows) {
    const [n, fresh] = await Promise.all([def.grows ? null : count({ select: (...a) => where(from().select(...a)) }), all(table, q => where(q.gte(def.stamp, new Date(c.max - OVERLAP).toISOString())), 'id', true)]);
    for (const r of fresh) { c.rows.set(r.id, r); c.max = Math.max(c.max, Date.parse(r[def.stamp]) || 0); }
    if (def.grows || n === c.rows.size) return sorted(c);
  }
  c = { rows: null, max: 0 }; kept.set(key, c);                // the first time, or a row was deleted
  c.first = (async () => { const rows = await pages(read, await count({ select: (...a) => where(from().select(...a)) })); c.rows = new Map(rows.map(r => [r.id, r])); c.max = rows.reduce((m, r) => Math.max(m, Date.parse(r[def.stamp]) || 0), 0); })();
  try { await c.first; } catch (e) { kept.delete(key); throw e; } finally { c.first = null; }
  return sorted(c);
}
const sorted = c => [...c.rows.values()].sort((a, b) => a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0);
// A person's own calls only ever grow, so only the new ones are asked for.
export const myCalls = (user, from) => app.v6 && !app.demo ? list('calls', 'calls|' + user + from, q => q.eq('user_id', user).gte('created_at', from), { cols: '*', stamp: 'created_at', grows: true }) : all('calls', q => q.eq('user_id', user).gte('created_at', from));
export const forgetCall = id => { for (const [k, c] of kept) if (k.startsWith('calls|')) c.rows?.delete(id); };

export const newOnce = () => ({ id: crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)), tried: new Set() });
const pause = ms => new Promise(r => setTimeout(r, ms)), unsure = 'The connection dropped. Open this again to see whether it was saved before you repeat it.';
export async function insert(table, row, once) {
  const put = r => must(app.sb.from(table).insert(fit(table, r)).select());
  if (!once || !app.v5) try { return await put(row); } catch (e) { if (e.lost) e.message = unsure; throw e; }
  const find = async () => { const r = await must(app.sb.from(table).select('*').eq('request_id', once.id)); r.again = true; return r; };
  if (once.tried.has(table)) { const r = await find(); if (r.length) return r; }
  once.tried.add(table);
  try { return await put({ ...row, request_id: once.id }); } catch (e) {
    if (e.code === '23505') { const r = await find(); if (r.length) return r; }
    if (!e.lost) throw e;
    for (const ms of [500, 1500, 3000]) { await pause(ms); let r; try { r = await find(); } catch { continue; } if (r.length) return r; e.message = 'The connection dropped and this was not saved. Press the button again.'; throw e; }
    e.message = 'The connection dropped, so we cannot tell whether this was saved. When you are online, press the button again. It will not be saved twice.'; throw e;
  }
}
// Saves several rows together or not at all, each only once, for example one payment that covers four orders.
export async function insertMany(table, rows, once, key) {
  if (!app.v5) { const out = []; for (const r of rows) out.push(...await insert(table, r)); return out; }
  once.parts ??= {}; const full = rows.map(r => ({ ...r, request_id: once.parts[r[key]] ??= newOnce().id })), ids = full.map(r => r.request_id), find = () => must(app.sb.from(table).select('*').in('request_id', ids));
  if (once.tried.has(table)) { const r = await find(); if (r.length) return r; } once.tried.add(table);
  try { return await must(app.sb.from(table).insert(full.map(r => fit(table, r))).select()); } catch (e) {
    if (e.code === '23505') { const r = await find(); if (r.length) return r; } if (!e.lost) throw e;
    for (const ms of [500, 1500, 3000]) { await pause(ms); let r; try { r = await find(); } catch { continue; } if (r.length) return r; e.message = 'The connection dropped and this was not saved. Press the button again.'; throw e; }
    e.message = 'The connection dropped, so we cannot tell whether this was saved. When you are online, press the button again. It will not be saved twice.'; throw e;
  }
}
// Changes an order only if nobody else changed the same details since it was opened.
const LABELS = { amount: 'amount', shipment_status: 'shipment status', customer_name: 'customer name', phone: 'phone', awb_no: 'courier AWB', notes: 'notes', xpresion_awb: 'Xpresion AWB' };
export async function updateOrder(o, changes) {
  const same = (a, b) => String(a ?? '') === String(b ?? ''), fresh = async () => (await must(app.sb.from('orders').select('*').eq('id', o.id)))[0]; let at = o;
  for (let i = 0; i < 4; i++) {
    let rows = []; try { let q = app.sb.from('orders').update(fit('orders', changes)).eq('id', o.id); if (at.updated_at) q = q.eq('updated_at', at.updated_at); rows = await must(q.select()); } catch (e) { if (!e.lost) throw e; await pause(800); }
    if (rows.length) return rows[0];
    let now; try { now = await fresh(); } catch (e) { if (e.lost) e.message = unsure; throw e; }
    if (!now) throw new Error('This order is no longer there.');
    if (Object.keys(changes).every(k => same(now[k], changes[k]))) return now; // it was saved, only the reply was lost
    if (now.shipment_status === 'cancelled' && o.shipment_status !== 'cancelled') throw new Error('Someone else cancelled this order while you had it open. Nothing was changed.');
    const clash = Object.keys(changes).filter(k => !same(now[k], o[k]) && !same(now[k], changes[k])); if (clash.length) throw new Error(`Someone else changed the ${clash.map(k => LABELS[k] || k.replaceAll('_', ' ')).join(', ')} while you had this order open. Nothing was saved. Close it, open it again and check.`);
    if (at.updated_at === now.updated_at) throw new Error('Nothing was changed. Your login may not be allowed to edit this order.'); at = now;
  }
  throw new Error('This order is being changed by several people. Try again in a moment.');
}
export const insertQuiet = (table, row) => must(app.sb.from(table).insert(fit(table, row)));
// Fails loudly when nothing was changed, instead of reporting a false success.
export async function update(table, id, changes, key = 'id') {
  let rows; try { rows = await must(app.sb.from(table).update(fit(table, changes)).eq(key, id).select()); } catch (e) { if (e.lost) e.message = unsure; throw e; }
  if (!rows.length) throw new Error('Nothing was changed. Someone else may have updated it, or your login is not allowed to edit it.');
  return rows[0];
}
// Saves only what this person changed, and only if nobody else changed the same detail since the form was opened.
export async function updateRow(table, row, values, key = 'id') {
  const plain = v => v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v), changes = Object.fromEntries(Object.entries(values).filter(([k, v]) => plain(v) !== plain(row[k]) && !(typeof v === 'number' && plain(row[k]) !== '' && Number(row[k]) === v)));
  if (!Object.keys(changes).length) return row;
  let q = app.sb.from(table).update(fit(table, changes)).eq(key, row[key]);
  for (const k of Object.keys(fit(table, changes))) { const was = row[k]; if (was === null) q = q.is(k, null); else if (was !== undefined && typeof was !== 'object' && String(was).length < 150) q = q.eq(k, was); }
  let rows; try { rows = await must(q.select()); } catch (e) { if (e.lost) e.message = unsure; throw e; }
  if (rows.length) return rows[0];
  const now = (await must(app.sb.from(table).select('*').eq(key, row[key])))[0]; if (!now) throw new Error('This record is no longer there.');
  const clash = Object.keys(changes).filter(k => plain(now[k]) !== plain(row[k])); if (!clash.length) throw new Error('Nothing was changed. Your login may not be allowed to edit this.');
  throw new Error(`Someone else changed the ${clash.map(k => k.replaceAll('_', ' ')).join(', ')} while you had this open. Nothing was saved. Close it, open it again and check.`);
}
export const remove = async (table, id) => {
  const rows = await must(app.sb.from(table).delete().eq('id', id).select());
  if (!rows.length) throw new Error('Not deleted. Your login may not be allowed to do that.');
};

// ---------- Session ----------
export async function startSession(session) {
  app.user = session.user; app.email = (session.user.email || '').toLowerCase();
  const settings = await app.sb.from('crm_settings').select('*');
  const s = Object.fromEntries((settings.data || []).map(r => [r.key, r.value]));
  app.v2 = num2(s.schema?.version) >= 2; app.v3 = num2(s.schema?.version) >= 3; app.v5 = num2(s.schema?.version) >= 5; app.v6 = num2(s.schema?.version) >= 6; app.v7 = num2(s.schema?.version) >= 7; app.v8 = num2(s.schema?.version) >= 8; app.v9 = num2(s.schema?.version) >= 9; app.v10 = num2(s.schema?.version) >= 10; app.v11 = num2(s.schema?.version) >= 11; app.v12 = num2(s.schema?.version) >= 12; app.v13 = num2(s.schema?.version) >= 13; kept.clear(); app.oldCompany = s.old_invoice_company || null; app.billing = !!s.billing?.ready;
  app.company = { ...cfg.COMPANY, ...(s.company || {}) };
  app.targets = s.targets || cfg.TARGETS; app.usualDays = s.delivery_days || {}; app.tiers = s.incentive_tiers || cfg.INCENTIVE_TIERS;

  const profiles = await app.sb.from('user_profiles').select('*');
  app.profiles = profiles.data || [];
  const me = app.profiles.find(p => p.id === app.user.id);
  // Before the upgrade, a login without a profile counted as a telecaller; keep that until roles are enforced.
  app.role = app.email === cfg.ACCOUNTS_EMAIL ? 'accounts' : me?.role || (app.v2 || profiles.error || !settings.error ? null : 'telecaller');
  if (profiles.error && app.role !== 'accounts') throw new Error(explain(profiles.error));
  app.name = me?.full_name || app.email.split('@')[0].replace(/^./, c => c.toUpperCase());
  app.nameOf = {};
  for (const p of app.profiles) app.nameOf[p.id] = app.nameOf[(p.email || '').toLowerCase()] = p.full_name || p.email;
}
const num2 = v => Number(v) || 0;
export const who = key => key ? app.nameOf[key] || app.nameOf[String(key).toLowerCase()] || key : '–';

export async function login(email, password) {
  const { data, error } = await app.sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(explain(error));
  await startSession(data.session);
  if (app.role) logEntry('LOGIN');
}
export async function logout() {
  await logEntry('LOGOUT'); app.role = null;
  await app.sb.auth.signOut();
  ['eps_crm_user', 'eps_crm_user_role', 'eps_crm_user_email', 'eps_crm_currentUser'].forEach(local.del);
}
export const logEntry = async action => {
  try { await app.sb.from('audit_trail').insert({ user_email: app.email, user_role: app.role, action, module: 'Login', details: {}, timestamp: new Date().toISOString(), ip_address: 'browser' }); } catch { /* never block work on the log */ }
};
// After the upgrade the database writes this log itself. Before that, admin actions are logged from here.
export const audit = (action, module, details) => app.v2 ? null : app.sb.from('audit_trail').insert({ user_email: app.email, user_role: app.role, action, module, details, timestamp: new Date().toISOString(), ip_address: 'browser' }).then(() => {}, () => {});

// From step 9 the database gives the number while saving, so a save that fails leaves no gap.
export async function nextNumber(prefix, table, column) {
  if (app.v9) return 'NEW';
  if (app.v2) return must(app.sb.rpc('next_number', { prefix }));
  const { today } = await import('./core.js');
  const start = `${prefix}-${today().replaceAll('-', '')}-`;
  const rows = await must(app.sb.from(table).select(column).like(column, start + '%'));
  return start + String(Math.max(0, ...rows.map(r => parseInt(r[column].slice(start.length), 10) || 0)) + 1).padStart(4, '0');
}

export const staff = role => app.profiles.filter(p => p.role === role);
export const findDuplicate = (contacts, phone, exceptId) => { const k = phoneKey(phone); return k.length === 10 ? contacts.find(c => c.id !== exceptId && phoneKey(c.phone) === k) : null; };

export function live(tables, onChange) {
  let t; const ch = app.sb.channel('crm-live');
  for (const table of tables) ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => { clearTimeout(t); t = setTimeout(onChange, 1200); });
  ch.subscribe();
}
