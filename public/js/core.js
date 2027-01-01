// Small helpers with no dependencies. Everything placed through html`` is escaped
// unless it is itself html`` output, so typed-in text can never run as code.
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const put = v => v instanceof Safe ? v.s : Array.isArray(v) ? v.map(put).join('') : v === null || v === undefined || v === false || v === true ? '' : esc(v);
export const html = (parts, ...vals) => new Safe(parts.reduce((out, p, i) => out + p + (i < vals.length ? put(vals[i]) : ''), ''));
export const trusted = s => new Safe(s);

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const paint = (el, markup) => { el.innerHTML = Array.isArray(markup) ? put(markup) : String(markup); return el; };

// Click handling: <button data-act="save" data-id="…"> calls handlers.save(id, element)
export function actions(root, handlers) {
  root.onclick = e => {
    const el = e.target.closest('[data-act]');
    if (!el || !root.contains(el) || el.disabled) return;
    const fn = handlers[el.dataset.act];
    if (fn) { e.preventDefault(); fn(el.dataset.id, el); }
  };
}

// ---------- Dates. The business runs on Indian time wherever the device is. ----------
const TZ = 'Asia/Kolkata';
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
export const dayOf = d => { if (!d) return ''; if (/^\d{4}-\d\d-\d\d$/.test(d)) return d; const x = new Date(d); return isNaN(x) || x.getFullYear() > 9998 ? '' : dayFmt.format(x); };
export const today = () => dayFmt.format(new Date());
export const addDays = (day, n) => { if (!/^\d{4}-\d\d-\d\d$/.test(day || '')) return ''; const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
export const weekStart = (day = today()) => addDays(day, -new Date(day + 'T00:00:00Z').getUTCDay());
export const monthOf = d => dayOf(d).slice(0, 7);
export const addMonths = (month, n) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
export const startOfDay = day => new Date(day + 'T00:00:00+05:30').toISOString();
export const daysInMonth = month => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const f = (o, d) => new Intl.DateTimeFormat('en-IN', { timeZone: TZ, ...o }).format(d);
export const fmtDate = d => { const x = dayOf(d); return x ? f({ day: 'numeric', month: 'short', year: 'numeric' }, new Date(x + 'T12:00:00Z')) : '–'; };
export const fmtShort = d => { const x = dayOf(d); return x ? f({ day: 'numeric', month: 'short' }, new Date(x + 'T12:00:00Z')) : '–'; };
export const fmtDateTime = d => d && !isNaN(new Date(d)) ? f({ day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }, new Date(d)) : '–';
// The date in words, shown under each date box: 05/01 is January for some computers and May for others.
export const dateWords = v => /^\d{4}-\d\d-\d\d$/.test(v || '') ? f({ weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }, new Date(v + 'T12:00:00Z')) : '';
export const fmtMonth = m => f({ month: 'long', year: 'numeric' }, new Date(m + '-15T12:00:00Z'));
export const fmtTime = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
export const ago = d => { const n = daysBetween(dayOf(d), today()); return isNaN(n) ? '–' : n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : `${n} days ago`; };
// The year is left out while it is clear: in January, 31 December is the one just gone.
export const fmtNear = d => Math.abs(daysBetween(today(), dayOf(d))) < 300 ? fmtShort(d) : fmtDate(d);
export const relDay = d => { const n = daysBetween(today(), dayOf(d)); return isNaN(n) ? '–' : n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : n < 0 ? `${-n} days late` : `In ${n} days`; };

// ---------- Numbers ----------
export const num = v => Number(v) || 0;
export const sum = (rows, key) => rows.reduce((t, r) => t + num(typeof key === 'function' ? key(r) : r[key]), 0);
export const money = (v, dec) => { const n = Math.round(num(v) * 100) / 100, d = dec || !Number.isInteger(n) ? 2 : 0; return (n < 0 ? '−₹' : '₹') + Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }); };
export const many = (n, one, more = one + 's') => n === 1 ? one : more;
export const shortMoney = v => { const n = num(v); return n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(2)} lakh` : money(Math.round(n)); };
export const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
export const round2 = n => Math.round((num(n) + Number.EPSILON) * 100) / 100;

export function amountInWords(n) {
  const ones = ' One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen'.split(' ');
  const tens = '  Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety'.split(' ');
  const w = x => x < 20 ? ones[x] : x < 100 ? [tens[Math.floor(x / 10)], ones[x % 10]].join(' ')
    : x < 1000 ? `${ones[Math.floor(x / 100)]} Hundred ${w(x % 100)}` : x < 1e5 ? `${w(Math.floor(x / 1000))} Thousand ${w(x % 1000)}`
    : x < 1e7 ? `${w(Math.floor(x / 1e5))} Lakh ${w(x % 1e5)}` : `${w(Math.floor(x / 1e7))} Crore ${w(x % 1e7)}`;
  const r = Math.floor(n), p = Math.round((n - r) * 100);
  return `Rupees ${r ? w(r) : 'Zero'}${p ? ` and ${w(p)} Paise` : ''} Only`.replace(/\s+/g, ' ').trim();
}

// ---------- Phones and checks ----------
export const digits = p => String(p ?? '').replace(/\D/g, '');
export const phoneKey = p => digits(p).slice(-10);
// "98111 00004 / 98111 00005": every number in one cell.
export const phonesIn = t => { const l = String(t ?? '').split(/[/,;|&\n]+|\bor\b/i).map(x => x.trim()).filter(x => digits(x).length >= 10); return l.flatMap(x => /^\d{20}$/.test(digits(x)) ? [digits(x).slice(0, 10), digits(x).slice(10)] : [x]); };
export const waLink = (phone, text = '') => { const d = digits(phone); return `https://wa.me/${d.length === 10 ? '91' + d : d}${text ? '?text=' + encodeURIComponent(text) : ''}`; };
export function validGstin(g) {
  g = String(g || '').toUpperCase().trim();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
  const c = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; let t = 0;
  for (let i = 0; i < 14; i++) { const p = c.indexOf(g[i]) * (i % 2 ? 2 : 1); t += Math.floor(p / 36) + p % 36; }
  return c[(36 - t % 36) % 36] === g[14];
}

// The Excel reader is large, so it is loaded only when needed.
export async function loadXlsx() {
  if (!window.XLSX) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'vendor/xlsx.js'; s.onload = ok; s.onerror = () => no(new Error('Could not load the Excel reader. Check your internet and try again.')); document.head.append(s); });
  return window.XLSX;
}

// ---------- CSV ----------
export function toCsv(rows) {
  // A leading = + - @ would run as a formula in Excel, so it is neutralised.
  const cell = v => { let s = String(v ?? ''); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s) && !/^[+-]?\d[\d\s.,-]*$/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n');
}
export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false; text = text.replace(/^\ufeff/, '');
  const sep = (text.split('\n')[0].match(/\t/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? '\t' : ',';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"' && !cell) q = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter(r => r.some(Boolean));
}
export function download(name, content, type = 'text/csv;charset=utf-8') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type })); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- Browser storage that never throws ----------
export const local = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* storage blocked */ } },
};
