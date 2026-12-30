import { guard, need, user, db, json, Stop } from './_lib.js';
const ROLES = ['telecaller', 'field_exec', 'orders', 'collections', 'accounts', 'admin'];
export const POST = guard(async request => {
  need('SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY'); await user(request, ['admin']);
  const { email, full_name, role } = await request.json().catch(() => ({})); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || '') || !full_name || !ROLES.includes(role)) throw new Stop(400, 'Name, email and role are needed.');
  let u; try { u = await db('/auth/v1/invite?redirect_to=' + encodeURIComponent(new URL(request.url).origin + '/'), { method: 'POST', body: { email } }); } catch (e) { throw new Stop(e.status === 422 ? 409 : 502, e.status === 422 ? 'That email already has a login. Look for it under Logins and roles.' : 'The invite could not be sent. Check the email settings in Supabase.'); }
  await db('/rest/v1/user_profiles', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { id: u.id, email: email.toLowerCase(), full_name, role } });
  return json({ ok: true });
});
