// Everything about Xpresion's own API is in this one file.
//
// BusiSoft has not given us their API document yet. So toRequest() and fromResponse()
// below are PLACEHOLDERS: the names in them are ours, not theirs. When the document
// arrives, change those two functions and fetchInvoice() to match it. Nothing else should need to change.
// Until the XPRESION_ settings are filled in, the CRM contacts nobody.
import { env } from './_lib.js';
import { chargeableWeight, volumetricWeight, xpresionProduct, xpresionService } from '../public/js/calc.js';

export const invoicesOn = () => !!(env('XPRESION_INVOICE_URL') && env('XPRESION_API_KEY'));
export const connected = () => !!(env('XPRESION_API_URL') && env('XPRESION_API_KEY') && env('XPRESION_WALKIN_CODE'));

const VENDOR = 'EPS_WORLDWIDE';

// One CRM order, arranged like Xpresion's AWB Entry screen.
export function toBooking(o, divisor = 5000) {
  return {
    reference_no: o.order_id, customer_code: env('XPRESION_WALKIN_CODE'),
    shipper: { name: o.customer_name, address: o.sender_address, pincode: o.sender_pincode, city: o.origin, state: o.customer_state, phone: o.phone, email: o.email, gstin: o.customer_gstin || null },
    consignee: { name: o.receiver_name, address: o.receiver_address, pincode: o.receiver_pincode, city: o.destination, state: o.receiver_state, country: o.receiver_country || 'India', phone: o.receiver_phone },
    product: xpresionProduct(o), vendor: VENDOR, service: xpresionService(o),
    pieces: Number(o.boxes), actual_weight: Number(o.weight), volumetric_weight: volumetricWeight(o, divisor), charge_weight: chargeableWeight(o, divisor),
    content: o.item_description,
    // Xpresion makes the invoice, so it must know what the walk-in client agreed to pay. Ask BusiSoft how to pass this.
    amount_including_gst: Number(o.amount), payment: o.payment_method,
  };
}
// The boxes marked * on Xpresion's AWB Entry screen.
export function missing(b) {
  const need = { 'customer name': b.shipper.name, 'pickup city': b.shipper.city, 'receiver name': b.consignee.name, 'delivery address': b.consignee.address, 'delivery pincode': b.consignee.pincode, 'delivery city': b.consignee.city, 'delivery state': b.consignee.state, 'receiver phone': b.consignee.phone, service: b.product, boxes: b.pieces > 0, weight: b.actual_weight > 0 };
  return Object.keys(need).filter(k => !need[k]);
}

// PLACEHOLDER: replace with BusiSoft's address, headers and field names.
const toRequest = b => ({ headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env('XPRESION_API_KEY') }, body: JSON.stringify(b) });
// PLACEHOLDER: replace with how their reply looks. Give back { awb } or { refused: 'reason' }.
const fromResponse = (status, d) => d?.awb_no ? { awb: String(d.awb_no) } : status >= 400 && status < 500 && status !== 408 && status !== 429 ? { refused: String(d?.error || 'No reason was given.') } : {};

// Gives back { awb }, { refused }, or { unsure: true } when the AWB may or may not exist.
export async function createAwb(booking) {
  try {
    const r = await fetch(env('XPRESION_API_URL'), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(Number(env('XPRESION_TIMEOUT_MS')) || 15000), ...toRequest(booking) });
    const out = fromResponse(r.status, await r.json().catch(() => null));
    if (out.awb || out.refused) return out;
    console.error('Xpresion: unclear reply', r.status, booking.reference_no);
  } catch (e) { console.error('Xpresion: no reply', e.name, booking.reference_no); }
  return { unsure: true };
}

// PLACEHOLDER: replace with how BusiSoft gives out an invoice for one AWB.
// Gives back null while there is no finalised invoice, or { no, date, amount, pdf }.
export async function fetchInvoice(awb) {
  const r = await fetch(`${env('XPRESION_INVOICE_URL')}?awb_no=${encodeURIComponent(awb)}`, { redirect: 'error', signal: AbortSignal.timeout(Number(env('XPRESION_TIMEOUT_MS')) || 15000), headers: { authorization: 'Bearer ' + env('XPRESION_API_KEY') } });
  if (r.status === 404) return null; if (!r.ok) throw new Error('Xpresion invoice reply ' + r.status);
  const d = await r.json(); if (!d.invoice_no || !d.finalised || !d.pdf_base64) return null;
  const pdf = Buffer.from(d.pdf_base64, 'base64'); if (pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error('Xpresion invoice is not a PDF');
  return { no: String(d.invoice_no), date: d.invoice_date || null, amount: Number(d.total) || null, pdf };
}
