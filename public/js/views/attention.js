import { today, addDays, addMonths, monthOf, dayOf, startOfDay, money, sum, num, relDay } from '../core.js';
import { app, all, must, who } from '../data.js';
import { cancelled, moving, late, outside, stuck, waiting, refundDue, unsorted, unclear, noCourierAwb, invoiceOff } from './orders.js';
import { customers, cheques as grouped } from './collections.js';

// What needs this person today. The bell, the menu badges and the dashboards all use this one list.
// tone: late (red), due (amber) or info. "to" is a page and, after |, the filters for its list.
export async function attention() {
  const t = today(), R = app.role, is = (...r) => r.includes(R), out = [], add = (n, text, to, tone = 'due', note = '') => { if (n) out.push({ n, text: text.includes('|') ? text.split('|')[n === 1 ? 0 : 1] : text, to, tone, note }); }; // 'one contract|contracts'
  const safe = p => p.catch(e => { console.warn(e.message); return []; });
  const [ords, rec, notes] = await Promise.all([is('orders', 'admin', 'collections', 'accounts') ? safe(all('orders')) : [], app.v2 && is('collections', 'admin') ? safe(all('collections', q => q.gte('received_on', addMonths(monthOf(t), -6) + '-01'))) : [], app.v6 && is('collections', 'admin') ? safe(all('payment_notes', q => q.gte('created_at', startOfDay(addDays(t, -120))))) : []]);
  const live = ords.filter(o => !cancelled(o));
  if (is('admin', 'collections', 'accounts')) add(live.filter(invoiceOff).length, 'invoice differs from its order|invoices differ from their order', R === 'admin' ? 'orders|orders?x=off' : 'invoices|walk-in-invoices?i=off', 'due', 'Money may be missing on one of them');
  if (is('orders', 'admin')) {
    { const n = live.filter(o => app.v3 && outside(o) && (stuck(o) || o.xpresion_status === 'failed')).length; add(n, `${n === 1 ? 'order' : 'orders'} refused by Xpresion, or not confirmed`, 'orders|orders?x=bad', 'late'); }
    add(live.filter(late).length, 'shipment past its expected date|shipments past their expected date', 'orders|orders?n=late', 'late');
    add(live.filter(o => app.v3 && outside(o)).length, 'order not in Xpresion yet|orders not in Xpresion yet', 'orders|orders?x=no');
    add(live.filter(noCourierAwb).length, 'order on the way without a courier AWB|orders on the way without a courier AWB', 'orders|orders?n=noawb', 'due', 'The billing check cannot match these');
    add(live.filter(o => app.v3 && waiting(o) && dayOf(o.created_at) < addDays(t, -2)).length, 'order waiting over 2 days for its invoice|orders waiting over 2 days for their invoice', 'orders|orders?x=wait');
  }
  if (is('collections', 'admin')) {
    const back = ords.filter(o => refundDue(o) > 0), people = customers(ords, rec, notes), cheques = rec.filter(r => r.status === 'cheque_pending');
    add(back.length, back.length === 1 ? 'refund to pay' : 'refunds to pay', 'refunds', 'late', money(sum(back, refundDue)));
    add(people.filter(p => p.broken).length, 'customer who did not pay when promised|customers who did not pay when they promised', 'outstanding|customers?w=broken', 'late');
    add(people.filter(p => p.promised === t).length, 'customer who promised to pay today|customers who promised to pay today', 'outstanding|customers?w=today', 'info');
    add(grouped(cheques).length, grouped(cheques).length === 1 ? 'cheque to clear' : 'cheques to clear', 'receipts|receipts?s=cheque_pending', 'due', money(sum(cheques, 'amount')));
    add(app.v5 ? ords.filter(unsorted).length : 0, 'unpaid order from the old CRM to sort out|unpaid orders from the old CRM to sort out', 'outstanding');
    add(people.filter(p => p.loose).length, 'customer paid without an order being chosen|customers paid without an order being chosen', 'outstanding', 'due', 'The money is not taken off what they owe');
    add(ords.filter(unclear).length, 'delivered order from the old CRM, payment not known|delivered orders from the old CRM, payment not known', 'outstanding', 'info');
    if (R === 'collections') add(people.filter(p => !p.contacted || p.contacted < addDays(t, -7)).length, 'customer not reminded in the last 7 days|customers not reminded in the last 7 days', 'outstanding|customers?w=quiet', 'info');
  }
  if (is('admin')) {
    const [meets, regs, veh, con] = await Promise.all([safe(all('meetings', q => q.eq('status', 'scheduled').lt('date', t))), safe(all('client_registrations', q => q, 'submitted_date')), safe(all('vehicles')), safe(all('client_contracts'))]), { vehicleDue, vehicleBlank, contractState } = await import('./registers.js');
    add(app.v6 ? rec.filter(r => r.status === 'void' && r.voided_at && dayOf(r.voided_at) >= addDays(t, -7)).length : 0, 'receipt voided in the last 7 days|receipts voided in the last 7 days', 'receipts|receipts?s=void');
    if (app.v7) add((await safe(all('refunds', q => q.gte('refunded_on', addDays(t, -7))))).filter(r => r.status === 'done' && live.some(o => o.order_id === r.order_id && String(o.amount_note || '').includes('given back:'))).length, 'part refund given in the last 7 days|part refunds given in the last 7 days', 'refunds', 'info');
    add(meets.length, 'past meeting with no result|past meetings with no result', 'meetings|meetings?s=late');
    add(app.v2 ? regs.filter(r => r.status === 'submitted').length : 0, 'client registration to approve|client registrations to approve', 'clients|client-registrations?s=submitted', 'info');
    add(veh.filter(x => vehicleDue(x).length).length, 'vehicle with papers or service due|vehicles with papers or service due', 'vehicles');
    add(veh.filter(x => vehicleBlank(x).length && !vehicleDue(x).length).length, 'vehicle without a PUC or insurance date|vehicles without a PUC or insurance date', 'vehicles');
    if (app.v2) add((await newLogins().catch(() => [])).length, 'login waiting for a role|logins waiting for a role', 'logins');
    const left = await leftWork(); add(left.length, 'person without access still holds leads or meetings|people without access still hold leads or meetings', 'logins', 'late', left.map(x => x.name).slice(0, 3).join(', '));
    add(con.filter(x => contractState(x).code === 'soon').length, 'contract ending soon|contracts ending soon', 'contracts');
    const same = (a, b) => String(a.company_name || a.client_name).trim().toLowerCase() === String(b.company_name || b.client_name).trim().toLowerCase(); add(con.filter(x => { const s = contractState(x); return s.code === 'over' && s.n >= -90 && !con.some(y => y !== x && same(x, y) && contractState(y).code !== 'over'); }).length, 'contract ended and not renewed|contracts ended and not renewed', 'contracts', 'late', 'Their parcels can now be booked as walk-ins');
    if (app.v5 && !(await safe(all('corporate_clients', q => q.limit(1), 'id'))).length) add('!', 'The corporate client list is not uploaded', 'clients', 'due', 'Without it, corporate clients can be booked as walk-ins');
  }
  if (is('admin', 'accounts') && app.billing) {
    const last = addMonths(monthOf(t), -1), files = await safe(all('bill_files', q => q.eq('month', last))), name = new Date(last + '-15').toLocaleDateString('en-IN', { month: 'long' });
    if (!files.some(f => f.side === 'courier')) add('!', `No courier bill added for ${name}`, 'billing'); else if (!files.some(f => f.side === 'client')) add('!', `Client billing for ${name} is not added`, 'billing');
    else if (app.v7) {
      const months = [0, -1, -2].map(n => addMonths(last, n)), sums = await safe(all('bill_summary', q => q.in('month', months), 'updated_at')), seen = sums.find(s => s.month === last), newest = files.map(f => f.created_at).sort().at(-1);
      if (!seen || seen.updated_at < newest) add('!', `The billing check for ${name} has not been looked at`, 'billing');
      for (const s of sums) { const m = new Date(s.month + '-15').toLocaleDateString('en-IN', { month: 'long' }), k = p => `billing|billing-check-${s.month}?p=${p}`, f = s.found; if (s === seen && seen.updated_at < newest) continue;
        add(f.unbilled, `${f.unbilled === 1 ? 'courier AWB' : 'courier AWBs'} not billed to clients, ${m}`, k('unbilled'), 'late', money(f.unbilled_cost)); add(f.loss, `${f.loss === 1 ? 'shipment' : 'shipments'} billed below cost, ${m}`, k('loss'), 'late', money(f.loss_amount) + ' lost'); add(f.twice, `courier ${f.twice === 1 ? 'charge' : 'charges'} to claim back, ${m}`, k('twiceCourier'), 'due', money(f.twice_amount)); }
    }
  }
  if (is('accounts')) {
    const last = addMonths(monthOf(t), -1), owed = await (await import('./payroll.js')).unpaid(last).catch(() => []), name = new Date(last + '-15').toLocaleDateString('en-IN', { month: 'long' });
    add(owed.length, `${owed.length === 1 ? 'salary' : 'salaries'} not fully paid for ${name}`, 'payroll|pay:' + last, dayOf(t).slice(8) > '07' ? 'late' : 'due', money(sum(owed, 'balance_salary')));
  }
  if (is('field_exec')) {
    const m = await safe(all('meetings', q => q.eq('assigned_to', app.user.email).eq('status', 'scheduled').lte('date', t)));
    add(m.filter(x => dayOf(x.date) < t).length, 'past meeting needs a result|past meetings need a result', 'meetings|meetings?s=late', 'late'); add(m.filter(x => dayOf(x.date) === t).length, 'meeting today|meetings today', 'meetings|meetings?s=today', 'info');
  }
  if (is('telecaller')) {
    const [f, r] = await Promise.all([safe(all('follow_ups', q => q.eq('user_id', app.user.id).eq('status', 'pending').lte('follow_up_date', t))), safe(all('reminders', q => q.eq('created_by', app.user.email).eq('status', 'pending').lte('reminder_date', new Date().toISOString())))]);
    const old = f.filter(x => dayOf(x.follow_up_date) < t).length; add(old, 'follow-up is late|follow-ups are late', 'followups|follow-ups?w=late', 'late'); add(f.length + r.length - old, 'follow-up for today|follow-ups and reminders for today', 'followups|follow-ups?w=today');
    if (app.v6) add((await safe(all('contacts', q => q.eq('assigned_to', app.user.id).eq('phone_wrong', true)))).length, 'lead needs a correct phone number|leads need a correct phone number', 'leads|leads?s=wrong', 'info');
  }
  return out;
}

// Open leads and coming meetings of people who can no longer work on them.
export async function leftWork() {
  if (!app.v7) return []; const safe = p => p.catch(e => { console.warn(e.message); return []; }), mail = x => String(x || '').toLowerCase(), people = app.profiles;
  const gone = people.filter(p => !['telecaller', 'admin'].includes(p.role)).map(p => p.id), goes = new Set(people.filter(p => ['field_exec', 'admin'].includes(p.role)).map(p => mail(p.email)));
  const [leads, meets] = await Promise.all([gone.length ? safe(all('contacts', q => q.in('assigned_to', gone))) : [], safe(all('meetings', q => q.eq('status', 'scheduled').gte('date', today())))]), out = new Map();
  const put = (key, k, x) => { const o = out.get(key) || { key, name: who(key), leads: [], meets: [] }; o[k].push(x); out.set(key, o); };
  for (const l of leads) if (!['won', 'lost'].includes(l.stage)) put(mail(people.find(p => p.id === l.assigned_to)?.email) || l.assigned_to, 'leads', l);
  if (people.some(p => p.role === 'field_exec')) for (const m of meets) if (m.assigned_to && !goes.has(mail(m.assigned_to))) put(mail(m.assigned_to), 'meets', m);
  return [...out.values()];
}
// Logins nobody has given a role yet. Someone whose access was taken away on purpose is not one of them.
export const newLogins = async () => (await must(app.sb.rpc('crm_logins_without_role'))).filter(u => !app.profiles.some(p => p.id === u.id && p.full_name));
