import crypto from 'node:crypto';
export const env = k => (process.env[k] || '').trim();
export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
export class Stop extends Error { constructor(status, message) { super(message); this.status = status; } }
export const need = (...keys) => { const gone = keys.filter(k => !env(k)); if (gone.length) { console.error('Missing settings:', gone.join(', ')); throw new Stop(503, 'This is not set up yet. An admin needs to add the server settings in Vercel.'); } };
export const guard = fn => async request => { try { return await fn(request); } catch (e) { if (e instanceof Stop) return json({ error: e.message }, e.status); console.error(e); return json({ error: 'Something went wrong on the server. Please try again.' }, 500); } };

export async function db(path, { method = 'GET', body, token, prefer } = {}) {
  const key = token ? env('SUPABASE_PUBLISHABLE_KEY') : env('SUPABASE_SECRET_KEY'), headers = { apikey: key, 'content-type': 'application/json' };
  // New-style sb_secret_ keys go in "apikey" only; older service_role keys are also a bearer token.
  if (token) headers.authorization = 'Bearer ' + token; else if (key.startsWith('eyJ')) headers.authorization = 'Bearer ' + key;
  if (prefer) headers.prefer = prefer;
  const r = await fetch(env('SUPABASE_URL') + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), text = await r.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { /* not json */ }
  if (!r.ok) { const e = new Error(`${method} ${path.split('?')[0]} ${r.status} ${text.slice(0, 300)}`); e.code = data?.code; e.status = r.status; e.detail = data?.msg || data?.message; throw e; }
  return data;
}
// Puts a file in the private file store.
export async function store(path, bytes, type) {
  const key = env('SUPABASE_SECRET_KEY'), r = await fetch(`${env('SUPABASE_URL')}/storage/v1/object/crm-documents/${path.split('/').map(encodeURIComponent).join('/')}`, { method: 'POST', headers: { apikey: key, authorization: 'Bearer ' + key, 'content-type': type, 'x-upsert': 'true' }, body: bytes });
  if (!r.ok) throw new Error(`storage ${r.status} ${(await r.text()).slice(0, 200)}`);
}
export async function user(request, roles) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer /, ''); if (!token) throw new Stop(401, 'Log in again.');
  let u; try { u = await db('/auth/v1/user', { token }); } catch { throw new Stop(401, 'Log in again.'); }
  // The Accounts login is known by its email, as in crm_role() in the database.
  const role = String(u.email || '').toLowerCase() === 'accounts@epsworldwide.in' ? 'accounts' : (await db(`/rest/v1/user_profiles?id=eq.${encodeURIComponent(u.id)}&select=role`))[0]?.role; if (!roles.includes(role)) throw new Stop(403, 'Your login is not allowed to do that.');
  return { ...u, token };
}
export const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
export const hmac = (secret, text) => crypto.createHmac('sha256', secret).update(text).digest('hex');
export async function razorpay(path, body) {
  const r = await fetch((env('RAZORPAY_API') || 'https://api.razorpay.com') + path, { method: body ? 'POST' : 'GET', headers: { authorization: 'Basic ' + Buffer.from(`${env('RAZORPAY_KEY_ID')}:${env('RAZORPAY_KEY_SECRET')}`).toString('base64'), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({})); if (!r.ok) { console.error('Razorpay', r.status, JSON.stringify(d).slice(0, 300)); throw new Stop(502, 'Razorpay did not accept the request. The order is still saved as unpaid.'); } return d;
}
// Saves one receipt per Razorpay payment, however many times it is reported.
export async function record(payment) {
  if (payment.status !== 'captured') return false;
  const find = q => db(`/rest/v1/orders?${q}&select=order_id,customer_name,phone`);
  let [o] = await find('razorpay_order_id=eq.' + encodeURIComponent(payment.order_id));
  // Checkout opened twice: the first link is no longer on the order, so ask Razorpay which order it was for.
  if (!o && env('RAZORPAY_KEY_SECRET')) { const r = await razorpay('/v1/orders/' + encodeURIComponent(payment.order_id)); if (r.receipt) [o] = await find('order_id=eq.' + encodeURIComponent(r.receipt)); }
  if (!o) throw new Stop(404, 'No matching order was found for this payment.');
  if ((await db(`/rest/v1/collections?mode=eq.Razorpay&reference=eq.${encodeURIComponent(payment.id)}&select=id`)).length) return true;
  try { await db('/rest/v1/collections', { method: 'POST', body: { receipt_no: 'RZP-' + payment.id.replace(/^pay_/, ''), order_id: o.order_id, customer_name: o.customer_name, phone: o.phone, amount: payment.amount / 100, mode: 'Razorpay', reference: payment.id, status: 'received', created_by: 'razorpay' } }); } catch (e) { if (e.code !== '23505') throw e; }
  return true;
}
