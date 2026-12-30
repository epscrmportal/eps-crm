import { guard, need, user, db, store, json, Stop } from './_lib.js';
import { invoicesOn, fetchInvoice } from './_xpresion.js';
// Asks Xpresion for invoices that walk-in orders are still waiting for, and keeps a copy of each PDF.
// The CRM calls this when an order list is opened. With an order_id it looks up only that order.
export const POST = guard(async request => {
  need('SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY'); await user(request, ['orders', 'collections', 'accounts', 'admin']);
  if (!invoicesOn()) throw new Stop(503, 'The Xpresion link is not switched on yet.');
  const { order_id } = await request.json().catch(() => ({})); if (order_id !== undefined && !/^[\w-]{5,40}$/.test(order_id)) throw new Stop(400, 'Order number missing.');
  const due = await db('/rest/v1/rpc/xpresion_invoices_due', { method: 'POST', body: { one: order_id ?? null, lim: 20 } }), found = []; let problem = '';
  const get = async o => { try {
    const v = await fetchInvoice(o.xpresion_awb); if (!v) return;
    const path = `xpresion-invoices/${o.order_id}/${v.no.replace(/[^\w.-]+/g, '_')}.pdf`; await store(path, v.pdf, 'application/pdf');
    const how = await db('/rest/v1/rpc/save_xpresion_invoice', { method: 'POST', body: { p_order: o.order_id, p_awb: o.xpresion_awb, p_no: v.no, p_date: v.date, p_amount: v.amount, p_path: path } });
    if (how === 'saved') found.push(o.order_id); else if (how === 'shared') problem = `Invoice ${v.no} covers more than one customer, so it is not shown. Do not delete it in Xpresion. Ask accounts how to correct it.`;
  } catch (e) { console.error('Invoice', o.order_id, e.message); problem = 'Xpresion could not give the invoice right now. Try again later.'; } };
  for (let i = 0; i < due.length; i += 4) await Promise.all(due.slice(i, i + 4).map(get));
  if (order_id && !found.length && problem) throw new Stop(502, problem);
  const kept = found.length ? await db(`/rest/v1/orders?order_id=in.(${found.map(encodeURIComponent).join(',')})&xpresion_invoice_path=not.is.null&select=order_id`) : [];
  return json({ found: kept.map(o => o.order_id) });
});
