// Compares what the courier partners charged EPS with what EPS billed its clients.
// No screen code here, so tests/billing.mjs can check every rule.
// The guiding rule: when something is not certain, say "check" instead of giving an answer.
import { num, round2, phonesIn } from './core.js';

// ---------- Reading cells ----------
// The same AWB can be written "0123 456", "123456" or 123456.0, so compare a plain form.
export const awbKey = v => { const s = String(v ?? '').trim().replace(/\.0+$/, '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return /^\d+$/.test(s) ? s.replace(/^0+/, '') : s; };
// One cell can hold several numbers: "7000000002, 7000000006".
export const awbKeys = v => { const parts = text(v).split(/[,;/&|\n+]+/).map(awbKey).filter(k => k.length > 4 && /\d{4}/.test(k)); return parts.length ? [...new Set(parts)] : [awbKey(v)].filter(k => k.length > 4); };
const base = k => /^[A-Z]{0,3}\d{6,}(RTO|RET|RT|R)$/.test(k) ? k.replace(/(RTO|RET|RT|R)$/, '') : k; // a return leg
// Excel sometimes saves a long AWB as 1.23457E+11, which loses its last digits for good.
export const damaged = v => /^\d(\.\d+)?E\+?\d+$/i.test(String(v ?? '').trim());
export const text = v => v instanceof Date ? isoDate(v) || '' : typeof v === 'number' && Number.isInteger(v) ? v.toFixed(0) : String(v ?? '').trim();
export const amount = v => { if (typeof v === 'number') return isFinite(v) ? v : null; let s = String(v ?? '').trim().replace(/\/-+$|\/=$/, ''); if (!s) return null; const neg = /^\(.*\)$/.test(s) || /^-|-$|\bcr\.?$/i.test(s); s = s.replace(/(rs\.?|inr|₹|\bcr\.?$|\bdr\.?$|\b(kgs?|gms?|grams?|g)\.?$)/gi, '').replace(/(\d)(kgs?|gms?|g)$/i, '$1').replace(/[,\s()-]/g, ''); if (!/^\d*\.?\d+$|^\d+\.$/.test(s)) return null; return neg ? -Number(s) : Number(s); };
const pad = n => String(n).padStart(2, '0'), MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
export function isoDate(v, us = false) {
  if (v instanceof Date) { const d = new Date(v.getTime() + 12 * 36e5); return isNaN(d) ? null : d.toISOString().slice(0, 10); }
  const s = String(v ?? '').trim(); let m, y, mo, d;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = s.match(/^(\d{1,2})[-/. ](\d{1,2}|[A-Za-z]{3,9})[-/. ,]+(\d{2,4})/))) { mo = /\d/.test(m[2]) ? +m[2] : MON.indexOf(m[2].slice(0, 3).toLowerCase()) + 1; y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; d = +m[1]; if (us === true && /\d/.test(m[2])) [d, mo] = [mo, d]; } else return null;
  const t = new Date(Date.UTC(y, mo - 1, d)); return y > 2000 && y < 2100 && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : null; // 31 June is not a date
}

// ---------- Finding the columns ----------
const plain = h => text(h).toLowerCase().replace(/[_.:()\n\r%*#]+/g, ' ').replace(/\s+/g, ' ').trim();
const AWB = [/^(courier|vendor)?\s*(awb|airway\s*bill|air\s*way\s*bill|waybill|docket|consignment|con(signment)?\s*note|c\s*\/?\s*note|cn|lr|l\s*\/\s*r|lorry\s*receipt|gr|g\s*\/\s*r|pod)\s*(no|number|num)?$/, /awb|way\s*bill|docket|consignment\s*(no|num)|\b(cn|lr|gr)\s*no|c\s*\/?\s*note|tracking/, /shipment\s*(no|id|num)|^doc(ument)?\s*(no|number|num)$/];
const DATE = [/^(booking|book|bkg|pickup|pick\s*up|shipment|ship|awb)\s*(date|dt)$/, /^(date|dt)$/, /^(?!.*(invoice|inv|bill|due|payment|paid|deliver|pod|entry|upload|generat)).*date/], DEST = [/^dest(ination)?(\s*(city|name))?$/, /dest|to\s*city|consignee\s*city/];
const WEIGHT = [/(charge(able|d)?|chrg|chg|billed|billing|bill)\s*(weight|wt|wgt)/, /(weight|wt|wgt)\b.*\b(charged|chargeable|chrg|chg|billed)/, /^(?!.*(weight|wt|wgt)\s*(charges?|amount|amt|cost)$)(weight|wt|wgt)\b/, /^(?!.*(weight|wt|wgt)\s*(charges?|amount|amt|cost)$).*(weight|\bwt\b|wgt)/], NOTE = [/(charge|bill|transaction|shipment|entry)\s*(type|nature)|remark|narration|particular/];
export const FIELDS = {
  courier: [{ k: 'awb', label: 'Courier AWB number', req: 1, re: AWB }, { k: 'weight', label: 'Weight they charged', re: WEIGHT }, { k: 'ref_awb', label: 'Your own AWB or reference', re: [/(ref|reference|order)\s*(no|number|awb)?$/, /\bref/] }, { k: 'line_date', label: 'Date', re: DATE }, { k: 'destination', label: 'Destination', re: DEST }, { k: 'note', label: 'Charge type or remark', re: NOTE }, { k: 'invoice_no', label: 'The courier’s invoice number', re: [/^(tax\s*)?(invoice|inv|bill)\s*(no|number|num)$/] }],
  client: [{ k: 'ref_awb', label: 'Courier AWB (forwarding number)', re: [/(forward|forwarding|forwording|fwd)\w*\s*(awb|no|num|number)/, /^(forward|forwarding|forwording|fwd)$/, /(delivery|vendor|courier|partner)\s*(awb|no|number)/] }, { k: 'awb', label: 'EPS AWB number', req: 1, re: AWB }, { k: 'client', label: 'Client name', req: 1, re: [/(client|customer|party|account)\s*name/, /^(client|customer|party|billed?\s*to)$/, /client|customer|party/] }, { k: 'weight', label: 'Weight billed', re: WEIGHT }, { k: 'invoice_no', label: 'Invoice number', re: [/invoice\s*(no|number|num)|inv\s*no|bill\s*no/] }, { k: 'carrier', label: 'Courier partner', re: [/(delivery|forwarding|fwd)?\s*vendor(\s*name)?$/, /courier(\s*(name|partner))?$|carrier/] }, { k: 'line_date', label: 'Date', re: DATE }, { k: 'destination', label: 'Destination', re: DEST }],
};
// What kind of money column is this? Declared value, COD money and weights are never a cost.
export function moneyKind(h) {
  const n = plain(h); if (/%/.test(text(h)) && !/\d\s*%/.test(text(h))) return null; // "FSC%" is a rate, not rupees
  if (/\b(weight|wt|wgt)\s*(charges?|amount|amt|cost)$/.test(n)) return 'part';
  if (!n || /weight|\bwt\b|wgt|\bno\b|number|date|pincode|\bpcs\b|pieces|per\s*kg|\brate\b|\bslab\b|\bzone\b/.test(n)) return null;
  if (/taxable|before\s*(tax|gst)|excl|sub\s*total|(without|w\s*\/?\s*o|ex)\s*(tax|gst)/.test(n)) return 'before';
  if (/\b(igst|cgst|sgst|utgst|gst|tax|vat|cess)\b/.test(n) && !/incl|with\s*(gst|tax)/.test(n)) return 'tax';
  if (/declared|insured\s*value|(invoice|shipment|goods|product|customer|cod|consignment)\s*val|cod\s*am|collect|^value$|to\s*pay/.test(n)) return 'value';
  if (/discount|rebate/.test(n)) return 'less';
  if (/total|payable|incl|with\s*(gst|tax)|^net|bill\s*am|invoice\s*am|gross/.test(n)) return 'total';
  if (/freight|fuel|\bfsc\b|\bfov\b|\brov\b|risk|docket|\boda\b|handling|surcharge|charge|\bchr?g|premium|green|demurrage|insurance|misc|packing|\bess\b|\bcaf\b|\bidc\b|^fs$|\bras\b|\beas\b|\bdas\b|remote|out\s*of\s*delivery/.test(n)) return 'part';
  return /^(basic\s*)?(amount|amt|cost|price)$|amount|\bamt\b/.test(n) ? 'amount' : null;
}
// A discount written as a plain number is taken off; one written with a minus is simply added up.
const takenOff = (rows, i) => rows.reduce((s, r) => s + num(amount(r[i])), 0) > 0;
// Columns to subtract: the GST when only a total with GST is there, and discounts.
export function lessFor(amounts, head, rows) {
  const kinds = head.map(moneyKind), of = k => kinds.flatMap((x, i) => x === k && !amounts.includes(i) ? [i] : []);
  if (amounts.length === 1 && kinds[amounts[0]] === 'total') return of('tax');
  return amounts.some(i => kinds[i] === 'part') ? of('less').filter(i => takenOff(rows, i)) : [];
}
// The columns chosen last month for the same courier, if this sheet has the same names.
export const inGrams = h => /\b(gms?|grams?|g)\b/.test(plain(h));
export const rememberColumns = (at, head) => ({ ...(at.unit ? { unit: at.unit } : {}), fields: Object.fromEntries(Object.entries(at).filter(([k]) => !['amounts', 'less', 'unit'].includes(k)).map(([k, i]) => [k, plain(head[i])])), amounts: at.amounts.map(i => plain(head[i])), less: at.less.map(i => plain(head[i])) });
export function sameColumns(saved, found, rows) {
  if (saved?.fields?.line_date && !DATE.some(re => re.test(saved.fields.line_date))) saved = { ...saved, fields: Object.fromEntries(Object.entries(saved.fields).filter(([k]) => k !== 'line_date')) }; // an invoice date is not the day it was sent
  if (!saved?.amounts?.length || !saved.fields?.awb) return null; const need = [saved.fields.awb, ...saved.amounts, ...saved.less]; if (new Set(need).size !== need.length) return null;
  for (const [row, head] of [[found.row, found.head], ...rows.slice(0, 40).map((r, i) => [i, r])]) { const names = [...head].map(plain); if (row < 0 || !need.every(n => names.includes(n))) continue;
    const at = { amounts: saved.amounts.map(n => names.indexOf(n)), less: saved.less.map(n => names.indexOf(n)) }; for (const [k, n] of Object.entries(saved.fields)) if (names.includes(n)) at[k] = names.indexOf(n); if (saved.unit) at.unit = saved.unit; return { row, head: [...head], at }; }
  return null;
}
export function guess(side, head, rows = []) {
  const names = head.map(plain), at = {}, used = new Set();
  for (const f of FIELDS[side]) for (const re of f.re) { const i = names.findIndex((n, j) => n && !used.has(j) && re.test(n) && !(f.k === 'awb' && /date|weight|amount|charge|value|\b(chgs?|chrgs?|amt|wt|dt|fee|rate)\b/.test(n)) && !(f.k === 'carrier' && /awb|\bno\b|number|code/.test(n))); if (i >= 0) { at[f.k] = i; used.add(i); break; } }
  const of = kind => head.map((h, i) => i).filter(i => !used.has(i) && moneyKind(head[i]) === kind), before = of('before'), parts = of('part'), plainAmt = of('amount'), totals = of('total'), tax = of('tax');
  const pick = amounts => { const a = [...amounts]; if (a.some(i => moneyKind(head[i]) === 'part')) a.push(...of('less').filter(i => !takenOff(rows, i))); a.sort((x, y) => x - y); return { amounts: a, less: lessFor(a, head, rows) }; };
  const options = [...before.slice(-1).map(i => pick([i])), ...(parts.length ? [pick(parts), ...plainAmt.map(i => pick([...parts, i]))] : []), ...plainAmt.slice(0, 1).map(i => pick([i])), ...totals.slice(-1).map(i => pick([i]))];
  // If the sheet has its own total, the right choice is the one that adds up to it.
  const good = rows.length ? options.find(o => { const c = crossCheck(rows, { ...at, ...o }, head); return c && c.off === 0; }) : null;
  return Object.assign(at, good || options[0] || pick([]));
}
// Bills often start with an address block, and some use two rows for the column names.
const wordy = r => r.filter(c => text(c) && amount(c) === null && !(c instanceof Date)).length;
// "Weight (gm)" merged over Actual and Charged: the lower name alone does not say what it is.
const VAGUE = /^\(?(kgs?|gms?|grams?|nos?|number|name|date|rs|inr|₹|actual|act|charged?|chargeable|chrg|chg|billed|volumetric|vol|value|code|city)\.?\)?$/i;
function joinHead(top, low, row, merges) {
  const over = [...top]; for (const m of merges) if (m.s.r === row && m.e.r === row) for (let j = m.s.c; j <= m.e.c; j++) over[j] = top[m.s.c];
  return Array.from({ length: Math.max(top.length, low.length) }, (_, j) => {
    // A CSV file has lost its merged cells: an empty cell right of "Weight" over "Charged" still belongs to it.
    let up = text(over[j]); const down = text(low[j]); if (!up && !merges.length && /^\(?(actual|act|charged?|chargeable|chrg|chg|billed|volumetric|vol)\.?\)?$/i.test(down)) for (let k = j; k >= 0 && !up; k--) { up = text(over[k]); if (up && !/weight|\bwt\b|wgt/i.test(up)) { up = ''; break; } }
    return VAGUE.test(down) ? `${up} ${down}`.trim() : down || up; });
}
export function findHeader(side, rows, merges = []) {
  let best = { row: -1, head: [], at: { amounts: [], less: [] }, score: 0 };
  const test = (row, head) => { if (wordy(head) < 2) return; const at = guess(side, head), kinds = head.filter(h => moneyKind(h)).length, score = Object.keys(at).length + kinds + (at.awb !== undefined ? 8 : 0) + (at.amounts.length ? 8 : 0); if (score > best.score) best = { row, head, at, score }; };
  rows.slice(0, 40).forEach((r, i) => { if (r.some(c => /\d{5}/.test(text(c)))) return; const next = rows[i + 1] || []; test(i, [...r]); if (wordy(next) >= 2 && !next.some(c => /\d{4}/.test(text(c)))) test(i + 1, joinHead(r, next, i, merges)); });
  if (best.row >= 0) best.at = guess(side, best.head, rows.slice(best.row + 1));
  return best;
}
const hasAwb = v => !/^\W*((grand|sub|page|net|bill)[\s-]*)?total\b|^no\.?\s*of\s/i.test(text(v)) && awbKey(v).length > 4 && /\d{3}/.test(text(v));
const cost = (r, at) => { const got = at.amounts.map(i => amount(r[i])); if (got.every(x => x === null)) return null; return round2(got.reduce((s, x) => s + num(x), 0) - (at.less || []).reduce((s, i) => s + num(amount(r[i])), 0)); };
// Do the chosen columns plus GST equal the sheet's own total column?
export function crossCheck(rows, at, head) {
  const kinds = head.map(moneyKind), tax = kinds.flatMap((k, i) => k === 'tax' ? [i] : []), total = kinds.lastIndexOf('total'); if (total < 0 || at.amounts.includes(total) || !at.amounts.length) return null;
  let n = 0, off = 0, gap = 0; for (const r of rows) { if (!hasAwb(r[at.awb])) continue; const t = amount(r[total]), c = cost(r, at); if (t === null || c === null) continue; n++; const d = round2(t - c - tax.reduce((s, i) => s + num(amount(r[i])), 0)); if (Math.abs(d) > 1.01) { off++; gap += d; } }
  return n ? { n, off, gap: round2(gap), column: text(head[total]) } : null;
}
export function readLines(rows, header, at, head) {
  const lines = [], extra = []; let noAmount = 0, broken = 0; const grams = at.weight !== undefined && (at.unit ? at.unit === 'g' : inGrams(head[at.weight]));
  const kinds = head.map(moneyKind), tax = kinds.flatMap((k, i) => k === 'tax' ? [i] : []);
  // 11/25/2026 can only be the 25th of November: then the whole column is month first.
  const two = rows.slice(header + 1).map(r => at.line_date === undefined || r[at.line_date] instanceof Date ? null : text(r[at.line_date]).match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/)).filter(Boolean), us = two.some(m => +m[2] > 12) && !two.some(m => +m[1] > 12);
  // A sheet typed day first and opened in an Excel set to month first (or the other way round): days up to 12 became real
  // dates with day and month swapped, and only the others stayed text. Then no text has such a day, and no date a later one.
  const cells = at.line_date === undefined ? [] : rows.slice(header + 1).map(r => r[at.line_date]).filter(v => v instanceof Date).map(v => isoDate(v)).filter(Boolean), swap = s => `${s.slice(0, 4)}-${s.slice(8)}-${s.slice(5, 7)}`;
  const inText = new Set(two.map(m => pad(us ? +m[1] : +m[2]))), fit = f => cells.filter(s => inText.has(f(s).slice(5, 7))).length;
  const turned = cells.length > 0 && two.length > 0 && two.every(m => +m[us ? 2 : 1] > 12) && cells.every(s => +s.slice(8) <= 12) && fit(swap) > fit(s => s);
  const dated = v => { const s = isoDate(v, us); return turned && v instanceof Date && s ? swap(s) : s; };
  rows.slice(header + 1).forEach((r, n) => {
    const g = k => at[k] === undefined || at[k] === '' ? '' : r[at[k]], amt = cost(r, at), raw = g('awb'), ref = g('ref_awb');
    if (damaged(raw) || damaged(ref)) { broken++; return; }
    if (!hasAwb(raw)) { // totals, and charges for the whole bill such as "Fuel surcharge 35%"
      const label = r.filter(c => text(c) && amount(c) === null).map(text).join(' ').slice(0, 80), nums = r.map(amount).filter(x => x !== null && Math.abs(x) >= 1), money = amt ?? nums.at(-1) ?? null;
      if (label && money) extra.push({ client: text(g('client')) || null, invoice_no: text(g('invoice_no')) || null, label, amount: round2(money), row: header + n + 2, use: /charge|fee\b|discount|credit|debit|fuel|\bfsc\b|adjust/i.test(label) && !/total|gst\b|\btax\b|payable|balance|previous/i.test(label) });
      return;
    }
    if (amt === null) { noAmount++; return; }
    const cell = g('weight'), w = amount(cell), small = grams || /\d\s*(gms?|grams?|g)\.?$/i.test(text(cell));
    lines.push({ awb: text(raw), ref_awb: text(ref) || null, client: text(g('client')) || null, invoice_no: text(g('invoice_no')) || null, carrier: text(g('carrier')) || null, note: text(g('note')).slice(0, 120) || null, line_date: dated(g('line_date')), destination: text(g('destination')) || null, weight: w === null || w <= 0 ? null : round2(small ? w / 1000 : w), amount: amt, shared: 0 });
  });
  return { lines, extra, noAmount, broken, turned: turned ? cells.length : 0, total: round2(lines.reduce((s, l) => s + l.amount, 0)) };
}
// Spread charges made on the whole bill over its AWBs, in proportion to what each one cost.
export function spread(lines, whole) {
  const sum = lines.reduce((s, l) => s + Math.max(0, l.amount), 0); if (!whole || !sum) return lines.map(l => ({ ...l, shared: 0 }));
  let left = Math.round(whole * 100); const out = lines.map(l => { const p = Math.trunc(whole * 100 * Math.max(0, l.amount) / sum); left -= p; return { ...l, shared: p }; });
  for (let i = 0; left !== 0; i = (i + 1) % out.length) { if (out[i].amount > 0) { out[i].shared += Math.sign(left); left -= Math.sign(left); } }
  return out.map(l => ({ ...l, shared: l.shared / 100 }));
}

// Charges without an AWB. One that names a client or an invoice is shared over that client's AWBs only;
// the others over the whole sheet. Gives back the lines, and for each charge what it was shared over.
export function shareOut(lines, extras) {
  const add = lines.map(() => 0), over = [], ok = l => l.some(i => lines[i].amount > 0), every = lines.map((_, i) => i), names = [...new Set(lines.map(l => l.client).filter(Boolean))].sort((a, b) => name(b).length - name(a).length), groups = new Map();
  for (const e of extras) {
    const inv = e.invoice_no && every.filter(i => lines[i].invoice_no === e.invoice_no), said = name(e.client || ''), lab = name(e.label || ''), who = names.find(n => said && name(n) === said) || names.find(n => name(n).length > 3 && (said.startsWith(name(n)) || lab.startsWith(name(n)))), own = who && every.filter(i => lines[i].client === who);
    const [ids, on] = inv && ok(inv) ? [inv, `invoice ${e.invoice_no}`] : own && ok(own) ? [own, who] : [every, '']; over.push(on); const g = groups.get(on) || { ids, sum: 0 }; g.sum += e.amount; groups.set(on, g);
  }
  for (const { ids, sum } of groups.values()) spread(ids.map(i => lines[i]), round2(sum)).forEach((l, n) => { add[ids[n]] += l.shared; });
  return { lines: lines.map((l, i) => ({ ...l, shared: round2(add[i]) })), over };
}

// How much of a saved file is in a new one. Half of its AWBs or more: the new file is probably a later version of it.
export function overlap(was, now) {
  const a = new Set(was.map(l => awbKey(l.awb))), b = new Set(now.map(l => awbKey(l.awb))), both = [...a].filter(k => b.has(k)).length;
  return { both, of: a.size, gone: a.size - both, newer: both >= 3 && both >= a.size / 2 };
}
// One line of one invoice can be in two files, when a month is exported twice. It was billed once, so it counts once: the
// newest file's row stays. Without an invoice number nobody can tell, so those rows are all kept. A courier that lists an
// old invoice again in a later month may be charging twice, so that is not touched either.
export function onceOnly(lines) {
  const most = new Map(), files = new Map(), key = l => l.invoice_no ? [l.side, l.side === 'courier' ? name(l.party) + l.month : '', awbKey(l.awb), awbKey(l.ref_awb), String(l.invoice_no).trim().toUpperCase(), num(l.amount), num(l.weight), l.line_date || ''].join('|') : null;
  for (const l of lines) { const k = key(l); if (!k) continue; const f = k + '#' + l.file_id, n = (files.get(f) || 0) + 1; files.set(f, n); most.set(k, Math.max(most.get(k) || 0, n)); }
  const used = new Map(), out = []; for (let i = lines.length - 1; i >= 0; i--) { const k = key(lines[i]); if (k) { const n = used.get(k) || 0; if (n >= most.get(k)) continue; used.set(k, n + 1); } out.push(lines[i]); }
  return out.reverse();
}

// ---------- Comparing ----------
export const PROBLEMS = { unbilled: 'Not billed to client', loss: 'Billed below cost', twiceCourier: 'Courier charged twice', twiceClient: 'Client billed twice', weight: 'Client billed for less weight', heavy: 'Client billed for more weight', high: 'Unusually high margin', listed: 'Listed twice, check', match: 'Check the match', again: 'Charged again, check why', thin: 'Low margin', nocost: 'No courier bill yet', wait: 'Client billing not added yet' };
export const QUIET = ['nocost', 'wait']; // nothing to act on yet
const full = l => round2(num(l.amount) + num(l.shared)), tot = a => round2(a.reduce((s, l) => s + full(l), 0));
const order = (a, b) => String(a.month).localeCompare(String(b.month)) || String(a.line_date).localeCompare(String(b.line_date)) || num(a.amount) - num(b.amount) || String(a.awb).localeCompare(String(b.awb));
const billOf = l => l.side === 'courier' ? l.file_id : l.invoice_no || l.file_id, other = /rto|return|debit|differen|reweigh|re-?weigh|adjust|supplement/i;
// Takes away each credit and the charge it cancels, then looks at what is left.
function settle(list) { const plus = list.filter(l => l.amount > 0).sort(order); for (const c of list.filter(l => l.amount < 0).sort(order)) { const i = plus.findIndex(l => Math.abs(l.amount + c.amount) < 0.01); if (i >= 0) plus.splice(i, 1); } return plus; }
function repeats(list, sameDay) {
  const seen = new Map(), late = []; let sure = 0, unsure = false, month = null;
  for (const l of settle(list)) {
    const twin = [...(seen.get('a') || [])].find(x => billOf(x) !== billOf(l) && Math.abs(x.amount - l.amount) < 0.01 && num(x.weight) === num(l.weight) && (!sameDay || (x.line_date && x.line_date === l.line_date)) && !other.test(`${l.note || ''} ${x.note || ''} ${l.awb}`));
    if (twin) { sure += full(l); month = l.month; } else if (seen.get('a')?.some(x => billOf(x) !== billOf(l))) { unsure = true; late.push(l); }
    seen.set('a', [...(seen.get('a') || []), l]);
  }
  return { sure: round2(sure), unsure, late, month };
}
// Weight of one AWB. Identical rows are pieces, so they add up; otherwise rows are charges for the same parcel.
function weigh(list) { const all = list.filter(l => l.amount > 0 && l.weight), out = all.filter(l => !other.test(`${l.note || ''} ${l.awb}`) && base(awbKey(l.awb)) === awbKey(l.awb)), rows = out.length ? out : all; if (!rows.length) return null; const one = new Map(); for (const l of rows) { const k = billOf(l); one.set(k, [...(one.get(k) || []), l]); } return Math.max(...[...one.values()].map(r => r.every(l => num(l.weight) === num(r[0].weight) && Math.abs(l.amount - r[0].amount) < 0.01) ? round2(r.reduce((s, l) => s + num(l.weight), 0)) : Math.max(...r.map(l => num(l.weight))))); }
// Rows on one bill that are the same in every way: either separate pieces, or the same charge entered twice.
function twins(list) {
  const seen = new Map(); let n = 0, sum = 0; const rest = [];
  for (const l of settle(list)) { const k = [billOf(l), l.line_date, num(l.weight), l.amount].join('|'); if (seen.has(k) && !other.test(`${l.note || ''} ${l.awb}`)) { n++; sum += full(l); } else { seen.set(k, 1); rest.push(l); } }
  return { n, sum: round2(sum), rest };
}
const by = (a, f) => { const m = new Map(); for (const x of a) { const k = f(x); m.has(k) ? m.get(k).push(x) : m.set(k, [x]); } return m; };
const name = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''), sameParty = (a, b) => { const x = name(a), y = name(b); return x && y && (x.includes(y) || y.includes(x)); };
const days = (a, b) => Math.abs(new Date(a) - new Date(b)) / 864e5;

export function compare(courier, client, { minMargin = 10, maxMargin = 60, weightGap = 0.05 } = {}) {
  // Every courier AWB and every EPS AWB is a dot; a number they share draws a line; joined dots are one shipment.
  const C = [...by([...courier].sort(order), l => `${name(l.party)}|${base(awbKey(l.awb))}`).values()].map(lines => ({ lines, key: base(awbKey(lines[0].awb)), party: lines[0].party })), B = [...by([...client].sort(order), l => awbKey(l.awb)).values()].map(lines => ({ lines, key: awbKey(lines[0].awb), refs: [...new Set(lines.flatMap(l => l.ref_awb ? awbKeys(l.ref_awb).map(base) : []))], carrier: lines.find(l => l.carrier)?.carrier }));
  const up = new Map([...C, ...B].map(x => [x, x])), root = x => { while (up.get(x) !== x) { up.set(x, up.get(up.get(x))); x = up.get(x); } return x; }, doubt = new Map();
  const join = (a, b) => up.set(root(a), root(b)), wonder = (x, why) => doubt.set(x, why), byKey = by(C, c => c.key), linked = new Set();
  const link = (k, b) => { let hit = byKey.get(k); if (!hit) return; if (hit.length > 1) { const named = hit.filter(c => sameParty(c.party, b.carrier)); if (named.length !== 1) { [...hit, b].forEach(x => { wonder(x, `${hit.map(c => c.party).join(' and ')} both have an AWB with this number. The client billing does not say which one it was.`); linked.add(x); }); return; } hit = named; } hit.forEach(c => { join(c, b); linked.add(c); linked.add(b); }); };
  for (const b of B) for (const k of b.refs) link(k, b);
  // A courier may print the EPS AWB as its reference, or EPS may have used the courier's number as its own.
  const eps = new Map(B.map(b => [b.key, b]));
  for (const c of C) if (!linked.has(c)) for (const k of c.lines.flatMap(l => l.ref_awb ? awbKeys(l.ref_awb) : [])) { const b = eps.get(k); if (b) { join(c, b); linked.add(c); linked.add(b); } }
  for (const b of B) if (!linked.has(b) && !b.refs.length) link(b.key, b);
  // Same digits but a different prefix: probably one parcel, so ask instead of deciding.
  const digits = k => k.replace(/\D/g, '').replace(/^0+/, ''), loose = by(C.filter(c => !linked.has(c) && digits(c.key).length > 7), c => digits(c.key));
  for (const b of B) if (!linked.has(b)) for (const k of b.refs) { const hit = loose.get(digits(k)); if (hit?.length === 1) { join(hit[0], b); linked.add(b); linked.add(hit[0]); wonder(b, `The numbers differ slightly: ${hit[0].lines[0].awb} on the courier’s bill, ${b.lines[0].ref_awb} in the client billing.`); } }

  const clientMonths = new Set(client.filter(l => !l.walkIn).map(l => l.month)); // a month without its own client billing says nothing about what was missed
  return [...by([...C, ...B], root).values()].map(group => {
    const cs = group.filter(x => !x.refs), bs = group.filter(x => x.refs), cl = cs.flatMap(c => c.lines), bl = bs.flatMap(b => b.lines), charged = tot(cl), billed = tot(bl), flags = [], why = {};
    const rc = cs.map(c => repeats(c.lines, true)), rb = bs.map(b => repeats(b.lines, false)), again = round2(rc.reduce((s, r) => s + r.sure, 0)), over = round2(rb.reduce((s, r) => s + r.sure, 0));
    // Judge the rate without the repeats: a parcel charged twice is not also priced wrongly.
    const margin = round2(billed - charged), fair = round2((billed - over) - (charged - again)), pct = billed - over > 0 ? round2(fair / (billed - over) * 100) : null;
    const tc = cs.map(c => twins(c.lines)), tb = bs.map(b => twins(b.lines)), nc = tc.reduce((s, t) => s + t.n, 0), nb = tb.reduce((s, t) => s + t.n, 0);
    const add = xs => xs.some(x => x === null) || !xs.length ? null : round2(xs.reduce((s, x) => s + x, 0)), one = (sets, all) => add(sets.map((t, i) => weigh(t.n ? t.rest : all[i].lines)));
    let wc = add(cs.map(c => weigh(c.lines))), wb = add(bs.map(b => weigh(b.lines))), listedC = 0, listedB = 0;
    // Pieces are believed when the other side has as many rows, or its weight covers them all.
    if (nc !== nb && (bl.length || clientMonths.has(cl[0]?.month))) { if (nc > nb && !(wb && wc && wb >= wc - weightGap)) { listedC = tc.reduce((s, t) => s + t.sum, 0); wc = one(tc, cs); } if (nb > nc && !(wb && wc && wb <= wc + weightGap)) { listedB = tb.reduce((s, t) => s + t.sum, 0); wb = one(tb, bs); } }
    const real = round2(fair + listedC - listedB), sold = billed - over - listedB, realPct = sold > 0 ? round2(real / sold * 100) : null;
    const reason = group.map(x => doubt.get(x)).find(Boolean), dc = cl.find(l => l.line_date)?.line_date, db = bl.find(l => l.line_date)?.line_date, apart = dc && db && days(dc, db) > 60;
    if (reason || apart) { flags.push('match'); why.match = reason || `The courier’s date is ${dc}, the client billing says ${db}. They may be two different parcels.`; }
    const certain = !reason && !apart;
    if (!bl.length) { if (charged > 0 && certain) flags.push(cl.some(l => clientMonths.has(l.month)) ? 'unbilled' : 'wait'); }
    else if (cl.length) { if (real < -0.5) flags.push('loss'); else if (realPct !== null && realPct < minMargin) flags.push('thin'); else if (realPct !== null && realPct > maxMargin) flags.push('high'); if (wc && wb && wb < wc - weightGap) flags.push('weight'); if (wc && wb && wb - wc >= 1 && wb >= wc * 1.2) flags.push('heavy'); }
    else if (billed > 0 && certain) flags.push('nocost');
    if (listedC || listedB) { flags.push('listed'); why.listed = { courier: listedC ? { n: nc + 1, amount: round2(listedC) } : null, client: listedB ? { n: nb + 1, amount: round2(listedB) } : null }; }
    if (again) flags.push('twiceCourier'); if (over) flags.push('twiceClient');
    if (rc.some(r => r.unsure) || rb.some(r => r.unsure)) { flags.push('again'); const l = [...rc, ...rb].flatMap(r => r.late); why.again = l.map(x => ({ side: x.side, amount: full(x), month: x.month, note: x.note })); }
    const uniq = (a, k) => [...new Set(a.map(x => x[k]).filter(Boolean))].join(', '), months = [...new Set([...cl, ...bl].map(l => l.month))].sort();
    return { id: (cl[0] || bl[0]).id, key: cs.length ? cs.map(c => `${name(c.party)}|${c.key}`).sort().join('+') : 'eps|' + bs.map(b => b.key).sort().join('+'), courierLines: cl, clientLines: bl, flags: Object.keys(PROBLEMS).filter(f => flags.includes(f)), why, cost: charged, billed, margin, fair, pct, courierWeight: wc, clientWeight: wb, noWeight: !!(cl.length && bl.length && (wc === null || wb === null)), again, over, againMonth: rc.find(r => r.month)?.month, courierAwb: uniq(cl, 'awb') || uniq(bl, 'ref_awb'), epsAwb: uniq(bl, 'awb') || uniq(cl, 'ref_awb'), clientName: uniq(bl, 'client'), party: uniq(cl, 'party'), invoice: uniq(bl, 'invoice_no'), destination: uniq(cl, 'destination') || uniq(bl, 'destination'), date: dc || db || null,
      // Each shipment is counted in one month only: the first month a courier charged it.
      home: (cl.length ? cl : bl).map(l => l.month).sort()[0], months };
  }).sort((a, b) => a.margin - b.margin || a.key.localeCompare(b.key));
}
export function byClient(rows) {
  const m = new Map(); for (const r of rows) { if (!r.courierLines.length || !r.clientLines.length) continue; const k = r.clientLines[0].client || 'No name', x = m.get(k) || { client: k, n: 0, cost: 0, billed: 0 }; x.n++; x.cost += r.cost; x.billed += r.billed; m.set(k, x); }
  return [...m.values()].map(x => ({ ...x, cost: round2(x.cost), billed: round2(x.billed), margin: round2(x.billed - x.cost), pct: x.billed > 0 ? round2((x.billed - x.cost) / x.billed * 100) : null })).sort((a, b) => a.margin - b.margin);
}
// Invoice numbers that are missing from the series, for example 1203 when 1202 and 1204 are there.
// A year at the end, as in 1202/26-27, is part of the series name. Numbers that fit no series are given back as "unread".
export function invoiceSeries(numbers) {
  const sets = new Map(), unread = [];
  for (const n of new Set(numbers.filter(Boolean).map(x => String(x).trim().toUpperCase()))) { const m = n.match(/^(.*?)(\d{1,9})([/-](?:20)?\d{2}-\d{2})$/) || n.match(/^(.*?)(\d{1,9})()$/); if (!m) { unread.push(n); continue; } const k = m[1] + '\n' + m[3]; sets.set(k, [...(sets.get(k) || []), { n, v: +m[2], len: m[2].length }]); }
  const missing = []; for (const [k, list] of sets) {
    const v = [...new Set(list.map(x => x.v))].sort((a, b) => a - b), [pre, post] = k.split('\n'), width = Math.max(...list.map(x => x.len));
    if (v.length < 3 && (v.length < 2 || v[1] - v[0] > 20)) { unread.push(...list.map(x => x.n)); continue; }
    for (let i = 1; i < v.length; i++) for (let n = v[i - 1] + 1; n < v[i] && missing.length < 200; n++) missing.push(pre + String(n).padStart(list[0].len === width ? width : 0, '0') + post);
  }
  return { missing, unread };
}
export const missingInvoices = numbers => invoiceSeries(numbers).missing;

// Walk-in orders that the CRM itself knows were invoiced, for couriers' AWBs that the client billing does not have.
export function walkInLines(orders, courier, client, rate) {
  const keys = new Set(courier.map(l => base(awbKey(l.awb)))), have = new Set(client.flatMap(l => [awbKey(l.awb), ...(l.ref_awb ? awbKeys(l.ref_awb).map(base) : [])]));
  return orders.filter(o => o.xpresion_invoice_no && o.awb_no && o.shipment_status !== 'cancelled' && !have.has(awbKey(o.xpresion_awb)) && awbKeys(o.awb_no).map(base).some(k => keys.has(k) && !have.has(k))).map(o => ({ id: 'order-' + o.id, side: 'client', party: 'Walk-in orders', walkIn: o.order_id, month: o.month, awb: o.xpresion_awb || o.order_id, ref_awb: o.awb_no, client: o.customer_name, invoice_no: o.xpresion_invoice_no, carrier: null, line_date: null, destination: o.destination, weight: o.charge_weight || null, amount: round2(num(o.amount) / (1 + rate / 100)), shared: 0, note: `Walk-in order ${o.order_id}` }));
}
// Reads a corporate client list: any sheet with a client name column.
export function corporateRows(rows) {
  const find = (names, ...res) => { for (const re of res) { const i = names.findIndex(n => re.test(n)); if (i >= 0) return i; } return -1; };
  for (let i = 0; i < Math.min(30, rows.length); i++) {
    const names = rows[i].map(plain), n = find(names, /(customer|client|party|company|firm|account)\s*name/, /^(customer|client|party|company|firm|name)$/); if (n < 0) continue;
    const p = find(names, /mobile|phone|contact\s*(no|num)/), g = find(names, /gst/), seen = new Set(), out = [], skipped = [];
    // The same firm can have several branches and phones: each phone is kept, because orders are checked by phone.
    rows.slice(i + 1).forEach((r, k) => {
      const name = text(r[n]).slice(0, 200), skip = why => skipped.push({ row: i + k + 2, name: name || r.map(text).filter(Boolean).join(' ').slice(0, 60), why }); if (!r.some(c => text(c))) return;
      if (!name) return skip('no client name'); if (/^(grand|sub)?\s*total\b[\s:.\d-]*$/i.test(name)) return skip('a total, not a client'); if (!/\p{L}/u.test(name)) return skip('not a name');
      const tel = p < 0 ? [] : phonesIn(r[p]), raw = p < 0 ? '' : text(r[p]), gst = g < 0 ? null : text(r[g]).toUpperCase() || null; let fresh = false;
      for (const t of tel.length ? tel : [raw || null]) { const key = [name.toLowerCase(), t ? String(t).replace(/\D/g, '').slice(-10) : '', gst || ''].join('|'); if (seen.has(key) || (!t && !gst && seen.has(name.toLowerCase()))) continue; seen.add(key); seen.add(name.toLowerCase()); out.push({ name, phone: t, gstin: gst }); fresh = true; }
      if (!fresh) skip('listed twice');
    });
    if (out.length) return { rows: out, clients: new Set(out.map(x => x.name.toLowerCase())).size, skipped, used: [n, p, g].filter(x => x >= 0).map(x => `“${text(rows[i][x])}”`) };
  }
  return null;
}
