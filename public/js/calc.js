import { num, round2, addDays } from './core.js';

export const COURIERS = ['DTDC', 'Blue Dart', 'Delhivery', 'FedEx', 'DHL', 'UPS', 'Aramex', 'DPD', 'Gati', 'Movin', 'DP World', 'India Post', 'Shree Maruti', 'Tej Courier', 'Linex', 'Airwings', 'Citinetwork', 'Allied Keymail'];
// 'dtdc ' and 'Dtdc' are the same courier, so the billing check and the filters see one name.
export const courierName = v => { const t = String(v || '').trim().replace(/\s+/g, ' '), flat = x => x.toLowerCase().replace(/[^a-z0-9]/g, ''); return COURIERS.find(c => flat(c) === flat(t)) || t; };
// The names Xpresion uses for a product and a service: Master > Product, and Master > Service Mapping.
export const xpresionProduct = o => ({ 'Domestic Document': 'DOX', 'Domestic Parcel': 'NDOX', 'International Document': 'DOC', 'International Parcel': 'NDOC' })[o.service_type];
export const xpresionService = o => ({ Surface: 'SURFACE', Train: 'TRAIN' }[o.shipping_method] || (/Document/.test(o.service_type) ? 'EXPRESS_DOX' : 'EXPRESS_PARCEL'));
// How many days a parcel usually takes. An admin can change these in Settings.
export const USUAL_DAYS = { 'One Day': 1, 'Within Maharashtra': 2, Express: 2, Air: 3, Train: 5, Surface: 6, International: 7 };
export const expectedOn = (o, day, usual = USUAL_DAYS) => { let d = addDays(day, Math.max(1, num(usual[/International/.test(o.service_type) ? 'International' : o.shipping_method] ?? 3))); if (new Date(d + 'T12:00:00Z').getUTCDay() === 0) d = addDays(d, 1); return d; };
// The state a pincode belongs to. Left out where one prefix covers two states.
const PIN = { 11: 'Delhi', 12: 'Haryana', 13: 'Haryana', 14: 'Punjab', 15: 'Punjab', 17: 'Himachal Pradesh', 18: 'Jammu and Kashmir', 20: 'Uttar Pradesh', 21: 'Uttar Pradesh', 22: 'Uttar Pradesh', 23: 'Uttar Pradesh', 27: 'Uttar Pradesh', 28: 'Uttar Pradesh', 30: 'Rajasthan', 31: 'Rajasthan', 32: 'Rajasthan', 33: 'Rajasthan', 34: 'Rajasthan', 36: 'Gujarat', 37: 'Gujarat', 38: 'Gujarat', 41: 'Maharashtra', 42: 'Maharashtra', 43: 'Maharashtra', 44: 'Maharashtra', 45: 'Madhya Pradesh', 46: 'Madhya Pradesh', 47: 'Madhya Pradesh', 48: 'Madhya Pradesh', 49: 'Chhattisgarh', 50: 'Telangana', 51: 'Andhra Pradesh', 52: 'Andhra Pradesh', 56: 'Karnataka', 57: 'Karnataka', 58: 'Karnataka', 59: 'Karnataka', 61: 'Tamil Nadu', 62: 'Tamil Nadu', 63: 'Tamil Nadu', 64: 'Tamil Nadu', 69: 'Kerala', 70: 'West Bengal', 71: 'West Bengal', 72: 'West Bengal', 75: 'Odisha', 76: 'Odisha', 77: 'Odisha', 78: 'Assam', 80: 'Bihar' };
const PIN3 = { 403: 'Goa', 737: 'Sikkim', 744: 'Andaman and Nicobar Islands', 795: 'Manipur', 796: 'Mizoram', 797: 'Nagaland', 799: 'Tripura', 390: 'Gujarat', 391: 'Gujarat', 392: 'Gujarat', 393: 'Gujarat', 394: 'Gujarat', 395: 'Gujarat', 400: 'Maharashtra', 401: 'Maharashtra', 402: 'Maharashtra', 600: 'Tamil Nadu', 601: 'Tamil Nadu', 602: 'Tamil Nadu', 603: 'Tamil Nadu', 604: 'Tamil Nadu', 734: 'West Bengal', 735: 'West Bengal', 736: 'West Bengal' };
export const stateOf = pin => { const p = String(pin || '').replace(/\s/g, ''); return /^[1-9]\d{5}$/.test(p) ? PIN3[p.slice(0, 3)] || PIN[p.slice(0, 2)] || '' : ''; };

// Payroll formulas, carried over unchanged from the accounts team's sheet.
// tests/unit.mjs compares them with the old page on thousands of random cases.
export function payroll(emp, totalDays) {
  const e = { ...emp }, a = e.attendance || {}, n = { P: 0, WO: 0, H: 0, A: 0, HD: 0 };
  for (let d = 1; d <= totalDays; d++) { const c = String(a[d] || 'P').toUpperCase(); if (c in n) n[c]++; }
  Object.assign(e, { present_days: n.P, weekly_off: n.WO, holidays: n.H, absent: n.A, halfday: n.HD, month_days: totalDays, total_halfday: n.HD * 0.5 });
  // The old sheet takes the half day off a second time, so a half day costs a day and a half. An admin can
  // choose in Settings from which month a half day costs half a day (e.fair).
  e.actual_present = n.P + n.WO + n.H + (e.fair ? 1 : -1) * e.total_halfday;
  e.actual_absent = n.A + e.total_halfday;
  e.total_days = e.actual_present + e.actual_absent;
  const perDay = num(e.gross_salary) / totalDays;
  e.per_day_calc = perDay;
  // Leave covers absences first; only what is left over is deducted.
  e.leave_available = num(e.leave_pending) + num(e.adding_leaves);
  e.leave_adjusted = Math.min(e.leave_available, e.actual_absent);
  e.leave_next = e.leave_available - e.leave_adjusted;
  e.paid_days = e.actual_present + e.leave_adjusted;
  e.deduction_days = e.actual_absent - e.leave_adjusted;
  e.monthly_salary = Math.round(e.paid_days * perDay);
  e.ot_salary = Math.round(num(e.ot_days) * perDay);
  e.total_earned = e.monthly_salary + e.ot_salary;
  // PF 12%, flat 1,800 above 15,000. ESIC 0.75% up to 21,000 earned.
  e.pf = Math.round(e.monthly_salary > 15000 ? 1800 : e.monthly_salary * 0.12);
  e.esic = e.total_earned <= 21000 ? Math.ceil(e.total_earned * 0.0075) : 0;
  e.p_tax = e.p_tax === undefined || e.p_tax === null || e.p_tax === '' ? 200 : num(e.p_tax);
  for (const k of ['income_tax', 'advance', 'loan', 'salary_paid']) e[k] = num(e[k]);
  e.total_deduction = e.pf + e.esic + e.p_tax + e.income_tax + e.advance + e.loan;
  e.net_salary = e.total_earned - e.total_deduction;
  e.balance_salary = e.net_salary - e.salary_paid;
  return e;
}

// The order amount already includes GST. Inside the home state it splits into
// CGST + SGST; for another state it is IGST. Rounding is shown on its own line.
export function gst(amount, rate, homeState, customerState) {
  const total = round2(amount), taxable = round2(total / (1 + rate / 100)), tax = round2(total - taxable);
  const inter = !!customerState && customerState !== homeState;
  const cgst = inter ? 0 : round2(tax / 2), sgst = inter ? 0 : round2(tax - cgst);
  const grand = Math.round(total);
  return { taxable, tax, inter, cgst, sgst, igst: inter ? tax : 0, total, grand, roundOff: round2(grand - total) };
}

export const volumetricWeight = (o, divisor = 5000) => round2(num(o.length) * num(o.width) * num(o.height) * (num(o.boxes) || 1) / divisor);
export const chargeableWeight = (o, divisor) => Math.max(num(o.weight), volumetricWeight(o, divisor));

// How much of a target was met, used by both the reports and the incentives. Each part counts up to 100%,
// so many unanswered calls cannot make up for meetings that were not booked.
export function targetMet(role, done, t) {
  const usable = (role === 'telecaller' ? ['calls', 'meetings'] : ['meetings']).filter(k => t[k] > 0);
  return usable.length ? usable.reduce((s, k) => s + Math.min(100, num(done[k]) / t[k] * 100), 0) / usable.length : 0;
}
export function incentive(role, salary, done, targets, tiers) {
  const achievement = targetMet(role, done, (targets[role] || {}).monthly || {});
  const tier = [...tiers].sort((a, b) => b.min - a.min).find(x => achievement >= x.min);
  return { achievement: Math.round(achievement * 10) / 10, pct: tier ? tier.pct : 0, amount: Math.round(num(salary) * (tier ? tier.pct : 0) / 100) };
}

// Code 128 (set B) barcode for shipping labels, as an SVG string.
const C128 = '212222222122222221121223121322131222122213122312132212221213221312231212112232122132122231113222123122123221223211221132221231213212223112312131311222321122321221312212322112322211212123212321232121111323131123131321112313132113132311211313231113231311112133112331132131113123113321133121313121211331231131213113213311213131311123311321331121312113312311332111314111221411431111111224111422121124121421141122141221112214112412122114122411142112142211241211221114413111241112134111111242121142121241114212124112124211411212421112421211212141214121412121111143111341131141114113114311411113411311113141114131311141411131211412211214211232';
export function barcode(text, h = 56) {
  const v = [104, ...[...text].map(c => c.charCodeAt(0) - 32)];
  v.push(v.reduce((s, x, i) => s + x * (i || 1), 0) % 103);
  const w = v.map(x => C128.substr(x * 6, 6)).join('') + '2331112';
  let x = 10, bars = '';
  [...w].forEach((d, i) => { if (i % 2 === 0) bars += `<rect x="${x}" y="0" width="${d}" height="${h}"/>`; x += +d; });
  return `<svg class="barcode" viewBox="0 0 ${x + 10} ${h}" preserveAspectRatio="none" role="img" aria-label="Barcode ${text.replace(/[^\w-]/g, '')}">${bars}</svg>`;
}
