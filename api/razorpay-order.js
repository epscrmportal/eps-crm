import { guard, need, user, db, razorpay, json, env, Stop } from './_lib.js';
// The amount is read from the database, never taken from the browser.
export const POST = guard(async request => {
  need('SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET'); await user(request, ['orders', 'admin', 'collections']);
  const { order_id } = await request.json().catch(() => ({})); if (typeof order_id !== 'string' || !/^[\w-]{5,40}$/.test(order_id)) throw new Stop(400, 'Order number missing.');
  const [o] = await db(`/rest/v1/orders?order_id=eq.${encodeURIComponent(order_id)}&select=*`); if (!o) throw new Stop(404, 'That order was not found.'); if (o.shipment_status === 'cancelled') throw new Stop(409, 'That order is cancelled.');
  const amount = Math.round((Number(o.amount) - Number(o.amount_paid) + Number(o.amount_refunded || 0)) * 100); if (amount < 100) throw new Stop(409, 'Nothing is left to pay on this order.');
  const r = await razorpay('/v1/orders', { amount, currency: 'INR', receipt: o.order_id, notes: { order_id: o.order_id } });
  await db(`/rest/v1/orders?id=eq.${o.id}`, { method: 'PATCH', body: { razorpay_order_id: r.id } });
  return json({ key_id: env('RAZORPAY_KEY_ID'), razorpay_order_id: r.id, amount });
});
