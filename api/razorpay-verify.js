import { guard, need, user, razorpay, record, json, env, same, hmac, Stop } from './_lib.js';
export const POST = guard(async request => {
  need('SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET'); await user(request, ['orders', 'admin', 'collections']);
  const b = await request.json().catch(() => ({})); if (!/^pay_\w+$/.test(b.razorpay_payment_id) || !/^order_\w+$/.test(b.razorpay_order_id)) throw new Stop(400, 'Payment details missing.');
  if (!same(hmac(env('RAZORPAY_KEY_SECRET'), `${b.razorpay_order_id}|${b.razorpay_payment_id}`), b.razorpay_signature)) throw new Stop(400, 'The payment could not be confirmed.');
  let p = await razorpay('/v1/payments/' + b.razorpay_payment_id); if (p.order_id !== b.razorpay_order_id) throw new Stop(400, 'The payment could not be confirmed.');
  if (p.status === 'authorized') p = await razorpay(`/v1/payments/${p.id}/capture`, { amount: p.amount, currency: p.currency });
  if (!await record(p)) throw new Stop(409, 'Razorpay has not completed this payment yet.');
  return json({ ok: true });
});
