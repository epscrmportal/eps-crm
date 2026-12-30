import { guard, need, user, db, json, Stop } from './_lib.js';
import { connected, invoicesOn, toBooking, missing, createAwb } from './_xpresion.js';
const KEYS = ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY'], ROLES = ['orders', 'admin'], SEE = ['orders', 'collections', 'accounts', 'admin'];

// Is the link switched on?
export const GET = guard(async request => { need(...KEYS); await user(request, SEE); return json({ connected: connected(), invoices: invoicesOn() }); });

// Books one walk-in order in Xpresion and keeps the AWB number.
// "again" is sent only after someone has looked in Xpresion and not found the order there.
export const POST = guard(async request => {
  need(...KEYS); await user(request, ROLES); if (!connected()) throw new Stop(503, 'The Xpresion link is not switched on yet.');
  const { order_id, again } = await request.json().catch(() => ({})); if (typeof order_id !== 'string' || !/^[\w-]{5,40}$/.test(order_id)) throw new Stop(400, 'Order number missing.');
  const [o] = await db(`/rest/v1/orders?order_id=eq.${encodeURIComponent(order_id)}&select=*`);
  if (!o) throw new Stop(404, 'That order was not found.');
  if (o.client_type !== 'walk_in') throw new Stop(409, 'Only walk-in orders are sent to Xpresion from the CRM.');
  if (o.shipment_status === 'cancelled') throw new Stop(409, 'That order is cancelled.');
  if (o.xpresion_awb) throw new Stop(409, `Already in Xpresion as AWB ${o.xpresion_awb}.`);
  const [co] = await db('/rest/v1/crm_settings?key=eq.company&select=value'), booking = toBooking(o, Number(co?.value?.volumetric_divisor) || 5000), gaps = missing(booking);
  if (gaps.length) throw new Stop(422, `Xpresion needs the ${gaps.join(', ')}. Edit the order, then send it.`);

  // Take the order before sending, so two clicks cannot book it twice.
  const save = (filter, body) => db(`/rest/v1/orders?id=eq.${o.id}${filter}`, { method: 'PATCH', prefer: 'return=representation', body });
  const claim = async filter => (await save(filter + '&xpresion_awb=is.null', { xpresion_status: 'sending', xpresion_error: null })).length > 0;
  const got = await claim(`&xpresion_status=in.(not_sent,failed${again === true ? ',check' : ''})`)
    || (again === true && await claim(`&xpresion_status=eq.sending&updated_at=lt.${encodeURIComponent(new Date(Date.now() - 2 * 60000).toISOString())}`)); // left hanging by a lost connection
  if (!got) throw new Stop(409, 'This order may already be in Xpresion. Look for it there before sending it again.');

  const r = await createAwb(booking);
  if (r.awb) { const [x] = await save('', { xpresion_awb: r.awb, xpresion_status: 'sent', xpresion_sent_at: new Date().toISOString(), xpresion_error: null }); return json({ awb: x.xpresion_awb }); }
  if (r.refused) { await save('&xpresion_status=eq.sending', { xpresion_status: 'failed', xpresion_error: r.refused.slice(0, 300) }); throw new Stop(422, 'Xpresion refused the order: ' + r.refused.slice(0, 200)); }
  await save('&xpresion_status=eq.sending', { xpresion_status: 'check', xpresion_error: null });
  throw new Stop(504, `Xpresion did not give a clear answer. Look for reference ${o.order_id} there before sending again.`);
});
