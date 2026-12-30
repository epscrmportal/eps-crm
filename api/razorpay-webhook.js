import { guard, need, record, json, env, same, hmac, Stop } from './_lib.js';
// Catches payments where the customer closed the page before it could report back.
export const POST = guard(async request => {
  need('SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'RAZORPAY_WEBHOOK_SECRET'); const raw = await request.text();
  if (!same(hmac(env('RAZORPAY_WEBHOOK_SECRET'), raw), request.headers.get('x-razorpay-signature') || '')) throw new Stop(400, 'Bad signature.');
  const e = JSON.parse(raw), p = e.payload?.payment?.entity;
  if (e.event === 'payment.captured' && p?.order_id) try { await record(p); } catch (x) { if (x.status !== 404 || !(x instanceof Stop)) throw x; /* a payment that is not from the CRM */ }
  return json({ ok: true });
});
