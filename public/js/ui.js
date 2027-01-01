import { html, trusted, paint, $, $$, esc, digits, validGstin, toCsv, download, today, dateWords } from './core.js';
import { icon } from './icons.js';
import { app, newOnce } from './data.js';

export function toast(message, kind = 'ok', undo, word = 'Undo') {
  let box = $('#toasts'); if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.append(box); }
  // A modal <dialog> sits above everything else, so the message moves into it.
  (([...document.querySelectorAll('dialog[open]')].pop()) || document.body).append(box);
  if (kind === 'ok') $$('.toast.ok:not(.undo)', box).forEach(x => x.remove()); // the newest message is the true one
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = message; box.append(t); if (!undo) t.onclick = () => t.remove();
  if (undo) { $$('.toast.undo', box).forEach(x => x.remove()); t.classList.add('undo'); const b = document.createElement('button'); b.textContent = word; b.onclick = e => { e.stopPropagation(); t.remove(); undo(); }; const x = document.createElement('button'); x.className = 'off'; x.textContent = '×'; x.setAttribute('aria-label', 'Close this message'); x.onclick = e => { e.stopPropagation(); t.remove(); }; t.append(b, x); }
  // It waits while the mouse is on it, and an Undo stays long enough for someone who reads slowly.
  let end = setTimeout(() => t.remove(), kind === 'due' ? 60000 : undo ? 20000 : kind === 'bad' ? 9000 : 5000); t.onmouseenter = () => clearTimeout(end); t.onmouseleave = () => { end = setTimeout(() => t.remove(), 4000); };
}
export const fail = e => { if (e.quiet) return; console.error(e); toast(e.message || String(e), 'bad'); };

// People who double-click everything: the second click of a pair does nothing. Buttons meant to be pressed quickly in a row are left out.
let press = { key: '', at: 0 };
document.addEventListener('click', e => {
  const b = e.target.closest?.('button,[data-act],a.btn,a.link'); if (!b || !e.detail) return; if (b.matches('[data-day],[data-p],[data-sort],[data-at],[data-card]')) { press.at = 0; return; }
  const key = [b.dataset.act, b.dataset.id, b.textContent].join('|'), now = Date.now(), again = e.detail > 1 || (key === press.key && (b === press.b || (b.dataset.act && !b.closest('dialog'))) && now - press.at < 450); press = { key, b, at: now };
  if (again) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);

for (const ev of ['input', 'change']) document.addEventListener(ev, () => { press.at = 0; }, true); // something was corrected: pressing again is meant

// Runs a save with the button locked, so a double tap cannot save twice.
export async function busy(btn, work) {
  if (btn?.disabled) return; if (btn) { btn.disabled = true; btn.classList.add('busy'); }
  try { return await work(); } catch (e) { fail(e); } finally { if (btn) { btn.disabled = false; btn.classList.remove('busy'); } }
}

// ---------- Dialogs ----------
export function dialog(content, { side = false, wide = false, label = 'Details' } = {}) {
  const d = document.createElement('dialog'); d.className = (side ? 'side ' : '') + (wide ? 'wide' : ''); d.setAttribute('aria-label', label);
  paint(d, content); document.body.append(d);
  d.addEventListener('close', () => { const b = $('#toasts', d); if (b) document.body.append(b); d.remove(); });
  const born = Date.now(); d.addEventListener('mousedown', e => { if (e.target === d && !d.dataset.dirty && e.detail < 2 && Date.now() - born > 500) d.close(); });
  d.addEventListener('cancel', e => { if (e.target === d && d.dataset.dirty && !window.confirm('Discard what you typed?')) e.preventDefault(); });
  d.showModal(); return d;
}
export const ask = (title, text, yes = 'Yes', danger = false, no = 'Go back', careful = false) => new Promise(done => {
  const d = dialog(html`<div class="dlg"><h2>${title}</h2><p>${text}</p><footer><button class="btn ${careful ? 'primary' : ''}" value="0" ${careful ? trusted('autofocus') : ''}>${no}</button><button class="btn ${danger ? 'danger' : careful ? '' : 'primary'}" value="1">${yes}</button></footer></div>`, { label: title });
  let r = false; d.onclick = e => { const b = e.target.closest('button'); if (b) { r = b.value === '1'; d.close(); } };
  d.addEventListener('close', () => done(r));
});

// One question with more than two answers: [value, text, kind]. Gives the value, or null for "Go back".
export const choose = (title, text, options) => new Promise(done => {
  const d = dialog(html`<div class="dlg"><h2>${title}</h2><p>${text}</p><footer><button class="btn" value="">Go back</button>${options.map(([v, t, kind]) => html`<button class="btn ${kind || ''}" value="${v}">${t}</button>`)}</footer></div>`, { label: title });
  let r = null; d.onclick = e => { const b = e.target.closest('button'); if (b) { r = b.value || null; d.close(); } };
  d.addEventListener('close', () => done(r));
});

// ---------- Forms ----------
// field: {k, label, type, req, options, hint, span, value, list, min, step, section}
const CHECKS = {
  tel: v => digits(v).length >= 10 && digits(v).length <= 15 || 'Enter a phone number with at least 10 digits.',
  email: v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || 'Enter an email like name@company.com.',
  gstin: v => validGstin(v) || 'This GST number does not pass the check digit. Look for O/0 and I/1 mix-ups.',
  pan: v => /^[A-Z]{5}\d{4}[A-Z]$/i.test(v) || 'A PAN looks like ABCDE1234F.',
  ifsc: v => /^[A-Z]{4}0[A-Z0-9]{6}$/i.test(v) || 'An IFSC looks like IDFB0040109.',
  pincode: v => /^[A-Z0-9 -]{3,10}$/i.test(v) || 'Enter a valid pincode.',
};
export function fields(list, values = {}) {
  return list.map((x, i) => {
    if (x.section) return html`<h3 class="fsec">${x.section}</h3>`;
    const id = 'f-' + x.k, v = values[x.k] ?? x.value ?? '', t = x.type || 'text', err = id + '-e';
    const common = trusted(`id="${id}" name="${x.k}" ${x.req ? 'required' : ''} ${x.readonly ? 'readonly' : ''} aria-describedby="${err}"`);
    const opts = (x.options || []).map(o => Array.isArray(o) ? o : [o, o]);
    if (v !== '' && t === 'select' && !opts.some(o => String(o[0]) === String(v))) opts.push([v, v]);
    const input = t === 'select' ? html`<select ${common}>${x.blank !== undefined ? html`<option value="">${x.blank}</option>` : ''}${opts.map(o => html`<option value="${o[0]}" ${String(o[0]) === String(v) ? trusted('selected') : ''}>${o[1]}</option>`)}</select>`
      : t === 'textarea' ? html`<textarea ${common} rows="${x.rows || 3}" placeholder="${x.ph || ''}">${v}</textarea>`
      : t === 'choice' ? html`<div class="choice" role="radiogroup" aria-label="${x.label}">${opts.map((o, j) => html`<label><input type="radio" name="${x.k}" value="${o[0]}" ${String(o[0]) === String(v) ? trusted('checked') : ''}><span>${o[1]}</span></label>`)}</div>`
      : html`<input ${common} type="${['gstin', 'pan', 'ifsc', 'pincode'].includes(t) ? 'text' : t}" value="${t === 'file' ? '' : v}" placeholder="${x.ph || ''}" ${t === 'date' ? trusted('min="1900-01-01" max="2100-12-31"') : ''} ${t === 'number' ? trusted(`min="${x.min ?? 0}" step="${x.step || 'any'}" inputmode="decimal"`) : ''} ${x.list ? trusted(`list="${id}-l" autocomplete="off"`) : t === 'password' ? trusted('autocomplete="new-password"') : ''} ${t === 'file' ? trusted('accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx"') : ''}>${x.list ? html`<datalist id="${id}-l">${x.list.map(o => html`<option value="${o}">`)}</datalist>` : ''}`;
    return html`<div class="field ${x.span ? 'span' : ''}"><label ${t === 'choice' ? '' : trusted(`for="${id}"`)}>${x.label}${x.req || x.must ? '' : html` <i>optional</i>`}</label>${input}${t === 'date' ? html`<small class="words" data-words="${id}">${dateWords(String(v))}</small>` : ''}${x.hint ? html`<small>${x.hint}</small>` : ''}<small class="err" id="${err}" aria-live="polite"></small></div>`;
  });
}
// The words follow the box, also when the date was filled in by a button.
const words = () => document.querySelectorAll('[data-words]').forEach(s => { const x = s.parentElement.querySelector('input[type=date]'), t = x ? dateWords(x.value) : ''; if (s.textContent !== t) s.textContent = t; });
for (const ev of ['input', 'change', 'click', 'focusin']) document.addEventListener(ev, () => setTimeout(words), true);
const plainLabel = s => { const t = String(s).replace(/\s*\([^)]*\)/g, '').replace(/[?.:]+$/, ''); return /^[A-Z]{2,}|^[A-Z][a-z]+ (AWB|GST)|^(EPS|Xpresion|GST)/.test(t) ? t : t[0].toLowerCase() + t.slice(1); };
// A message goes away as soon as the person starts to correct the field.
for (const ev of ['input', 'change']) document.addEventListener(ev, e => { const x = e.target, form = x.form; if (!form || !x.name) return; const m = form.querySelector('#' + CSS.escape('f-' + x.name + '-e')); if (m?.textContent) { m.textContent = ''; form.querySelectorAll(`[name="${CSS.escape(x.name)}"]`).forEach(i => i.removeAttribute('aria-invalid')); } }, true);
export function read(form, list) {
  const out = {}; let first = null;
  for (const x of list) {
    if (x.section) continue;
    const el = form.elements.namedItem(x.k); if (!el) continue; // namedItem: a field called "length" would clash otherwise
    if (x.type === 'file') { const f = out[x.k] = el.files[0] || null, r = x.req && !f ? 'Choose the file.' : f && x.valid ? x.valid(f, form) : true, bad = r === true ? '' : r, b = $('#' + CSS.escape('f-' + x.k + '-e'), form); if (b) b.textContent = bad; el.setAttribute('aria-invalid', bad ? 'true' : 'false'); if (bad && !first) first = el; continue; }
    let v = String(el.value ?? '').trim();
    const box = $('#' + CSS.escape('f-' + x.k + '-e'), form); let msg = '';
    if (el.validity?.badInput && ['date', 'time', 'number'].includes(x.type)) msg = x.type === 'date' ? 'This date is not complete, or does not exist.' : 'Check this entry.';
    else if (x.type === 'date' && v && !/^(19|20)\d\d-|^2100-/.test(v)) msg = 'Check the year.';
    else if (x.req && !v) msg = /\?$|^(who|what|when|which|how|paid|sent|follow|interested|give|on$|at$)/i.test(x.label) ? `${['select', 'choice', 'date', 'time'].includes(x.type) ? 'Choose an answer for' : 'Fill in'} “${x.label.replace(/\s*\([^)]*\)/g, '')}”.` : `${['select', 'choice', 'date', 'time', 'month'].includes(x.type) ? 'Choose' : 'Enter'} the ${plainLabel(x.label)}.`;
    else if (v && CHECKS[x.check || x.type]) { const r = CHECKS[x.check || x.type](v); if (r !== true) msg = r; }
    else if (v && x.type === 'number' && (isNaN(v) || Number(v) < (x.min ?? 0))) msg = `Enter a number of ${x.min ?? 0} or more.`;
    if (!msg && x.valid) { const r = x.valid(v, form); if (r && r !== true) msg = r; }
    if (box) box.textContent = msg;
    const target = el.length && !el.tagName ? el[0] : el; target?.setAttribute?.('aria-invalid', msg ? 'true' : 'false');
    if (msg && !first) first = target;
    if (['gstin', 'pan', 'ifsc'].includes(x.type)) v = v.toUpperCase();
    out[x.k] = x.type === 'number' ? (v === '' ? null : Number(v)) : ['date', 'time'].includes(x.type) ? v || null : v;
  }
  if (first) { first.closest('details')?.setAttribute('open', ''); first.focus(); return null; }
  return out;
}
// Keeps what was typed in a long form, so a customer at the counter or the Back button does not cost the work.
// It stays in this browser tab only, for this person only, and is thrown away after 12 hours or when the form is saved.
const draftKey = k => `eps_draft|${app.email}|${k}`, DRAFT = 432e5;
export const forgetDrafts = () => { try { Object.keys(sessionStorage).filter(k => k.startsWith('eps_draft|')).forEach(k => sessionStorage.removeItem(k)); } catch { /* storage blocked */ } };
export function draft(form, name, { before, ready } = {}) {
  const key = draftKey(name), boxes = () => [...form.elements].filter(x => x.name && !['file', 'password', 'button'].includes(x.type)), get = () => { try { const d = JSON.parse(sessionStorage.getItem(key)); return d && Date.now() - d.at < DRAFT ? d.v : null; } catch { return null; } };
  const drop = () => { clearTimeout(t); t = 0; done = true; try { sessionStorage.removeItem(key); } catch { /* storage blocked */ } }; let t = 0, done = false;
  const keep = () => { if (done) return; try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), v: Object.fromEntries(boxes().filter(x => x.type !== 'radio' || x.checked).map(x => [x.name, x.type === 'checkbox' ? x.checked : x.value])) })); } catch { /* storage blocked or full */ } };
  const old = get(), empty = Object.fromEntries(boxes().filter(x => x.type !== 'radio' || x.checked).map(x => [x.name, x.value]));
  const fill = v => { for (const x of boxes()) { if (!(x.name in v)) { if (x.type === 'radio') x.checked = false; continue; } if (x.type === 'radio') x.checked = x.value === v[x.name]; else if (x.type === 'checkbox') x.checked = v[x.name]; else x.value = v[x.name]; } };
  if (old && Object.entries(old).some(([k, v]) => v && v !== (empty[k] ?? ''))) {
    fill(old); ready?.(true); const p = document.createElement('p'); p.className = 'banner row draft'; paint(p, html`<span class="grow">What you had typed before is still here.</span><button type="button" class="btn small">Start empty</button>`); (before || form.firstElementChild).before(p);
    $('button', p).onclick = () => { drop(); done = false; fill(empty); ready?.(false); p.remove(); window.epsUnsaved = false; delete form.closest('dialog')?.dataset.dirty; };
  }
  const soon = () => { clearTimeout(t); t = setTimeout(() => { t = 0; keep(); }, 250); }; window.addEventListener('pagehide', () => { if (t && form.isConnected) keep(); }); form.addEventListener('input', soon); form.addEventListener('change', soon);
  form.dataset.kept = 1; // leaving needs no question: what is typed waits here
  return { drop, keep };
}
// Puts something in a kept form that is not on the screen yet.
export const setDraft = (name, v) => { try { sessionStorage.setItem(draftKey(name), JSON.stringify({ at: Date.now(), v })); } catch { /* storage blocked or full */ } };
// A text box with the matching lines under it. items: {v: the line, s: what can be searched, who: whose it is}
export function picker(input, items) {
  const box = document.createElement('div'); box.className = 'combo'; box.hidden = true; input.after(box); input.setAttribute('autocomplete', 'off'); input.setAttribute('role', 'combobox'); input.setAttribute('aria-expanded', 'false'); let at = 0;
  const exact = () => items.some(i => i.v === input.value), hits = () => { const w = input.value.toLowerCase().split(/[\s,]+/).filter(Boolean); return w.length ? items.filter(i => w.every(x => i.s.includes(x))) : []; };
  const show = on => { box.hidden = !on; input.setAttribute('aria-expanded', String(!!on)); };
  const draw = () => { const h = hits(); at = Math.min(at, Math.max(0, Math.min(7, h.length - 1))); if (!input.value.trim() || exact()) return show(false); paint(box, h.length ? html`${h.slice(0, 8).map((i, n) => html`<button type="button" tabindex="-1" data-n="${n}" class="${n === at ? 'on' : ''}">${i.v}</button>`)}${h.length > 8 ? html`<p>${h.length - 8} more. Type more to find the right one.</p>` : ''}` : html`<p>Nothing matches “${input.value.trim()}”.</p>`); show(true); };
  const choose = i => { input.value = i.v; show(false); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); };
  input.addEventListener('input', () => { at = 0; draw(); }); input.addEventListener('focus', draw);
  // One customer matches: that is who is meant.
  input.addEventListener('blur', () => { const h = exact() ? [] : hits(); show(false); if (h.length && h.every(i => i.who === h[0].who)) choose(h[0]); });
  input.addEventListener('keydown', e => { if (box.hidden) return; const h = hits(); if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + Math.min(8, h.length)) % Math.max(1, Math.min(8, h.length)); draw(); } else if (e.key === 'Enter' && h.length) { e.preventDefault(); choose(h[at]); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); show(false); } });
  box.addEventListener('mousedown', e => e.preventDefault()); box.addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (b) choose(hits()[b.dataset.n]); });
}
export function openForm({ title, intro, list, values, save = 'Save', wide, onSave, after, keep }) {
  const d = dialog(html`<form class="dlg" novalidate><h2>${title}</h2>${intro ? html`<p class="muted">${intro}</p>` : ''}<div class="fields">${fields(list, values)}</div><footer><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">${save}</button></footer></form>`, { wide, label: title });
  const form = $('form', d), once = newOnce();
  const kept = keep ? draft(form, keep, { before: $('.fields', d) }) : null;
  form.oninput = () => { d.dataset.dirty = 1; };
  $('[data-x]', d).onclick = () => d.close();
  form.onsubmit = e => { e.preventDefault(); const v = read(form, list); if (!v) return; busy($('footer .primary', d), async () => { const r = await onSave(v, form, once); if (r !== false) { kept?.drop(); d.close(); after?.(); } }); };
  $('input:not([readonly]),select,textarea', form)?.focus();
  return { d, form };
}

// ---------- Tables ----------
// column: {h, get(row) -> value for sort/search/export, show(row) -> markup, right, hide}
// Each list keeps its search, filters, order and page until the person leaves the page.
const lists = new Map(), presets = new Map();
export const forgetLists = () => lists.clear();
export const preset = (name, f) => presets.set(name, f);
// Pages that show one month at a time look here for the month a link asked for.
export const presetFor = (start, take) => { const k = [...presets.keys()].find(x => x.startsWith(start)); if (k && take) presets.delete(k); return k?.slice(start.length); };
// <a href="#/orders" data-preset="orders?x=no"> opens a page with its list already filtered.
document.addEventListener('click', e => { const a = e.target.closest?.('a[href^="#/"]'); if (!a) return; if (a.dataset.preset) { const [n, q] = a.dataset.preset.split('?'); preset(n, Object.fromEntries(new URLSearchParams(q || ''))); } if (a.getAttribute('href') === location.hash) window.dispatchEvent(new Event('hashchange')); }, true);
export function table(host, { columns, rows, empty = 'Nothing here yet.', open, search = true, filters = [], name = 'export', size = 25, extra, sort = null, dir = 1, exportable = true, tools, select, memory = name }) {
  host.classList.add('data'); host.classList.toggle('mcard', columns.some(c => c.m)); host.classList.toggle('picks', !!select); // m: where a column goes on a phone
  const st = lists.get(memory) || { q: '', page: 0, sort, dir, f: Object.fromEntries(filters.map(f => [f.k, f.value || ''])) }, pre = presets.get(name);
  if (pre) { Object.assign(st, { q: pre.q || '', page: 0, f: Object.fromEntries(filters.map(f => [f.k, pre[f.k] || ''])) }); st.own = 1; presets.delete(name); }
  if (!st.own) for (const f of filters) st.f[f.k] = f.value || ''; // follow the page's own choice until the person makes one
  for (const f of filters) if (st.f[f.k] && !f.options.some(o => String(o[0]) === String(st.f[f.k]))) st.f[f.k] = '';
  st.sel = new Set(); lists.set(memory, st);
  const val = (c, r) => c.get ? c.get(r) : '', acts = select ? select.acts || [[select.label, select.act]] : [];
  const draw = () => {
    const words = st.q.toLowerCase().split(/\s+/).filter(Boolean);
    // "+91 97000 00042", "097000-00042" and "9700000042" are the same number.
    const num = /^[\d\s+()./-]+$/.test(st.q) ? digits(st.q).replace(/^0+/, '').replace(/^91(?=\d{10}$)/, '') : '';
    const found = rows.filter(r => !words.length || (s => words.every(w => s.includes(w)))(columns.map(c => val(c, r)).join(' ').toLowerCase()) || (num.length > 4 && columns.some(c => digits(val(c, r)).includes(num))));
    let list = found.filter(r => filters.every(f => !st.f[f.k] || f.test(r, st.f[f.k])));
    if (st.sort !== null) list = [...list].sort((a, b) => { const x = val(columns[st.sort], a) ?? '', y = val(columns[st.sort], b) ?? ''; return st.dir * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true })); });
    const pages = Math.max(1, Math.ceil(list.length / size)); st.page = Math.min(st.page, pages - 1);
    const cols = columns.filter(c => !c.hide);
    paint($('.tbody', host), !list.length ? html`<div class="empty"><p>${!rows.length ? empty : found.length && words.length ? `Nothing with these filters. ${found.length} ${found.length === 1 ? 'match is' : 'matches are'} hidden by them.` : 'No matches.'}</p>${rows.length ? html`<button class="btn small" data-clear="${found.length ? 'f' : 'q'}">${found.length && words.length ? `Show ${found.length === 1 ? 'it' : 'them'}` : words.length ? 'Clear the search' : 'Clear the filters'}</button>` : ''}</div>` : html`
      <div class="scroll"><table><thead><tr>${select ? html`<th class="ck"><input type="checkbox" data-all aria-label="Select all on this page"></th>` : ''}${cols.map(c => { const i = columns.indexOf(c); return html`<th class="${c.right ? 'r' : ''}" ${st.sort === i ? trusted(`aria-sort="${st.dir > 0 ? 'ascending' : 'descending'}"`) : ''}>${c.h && c.get ? html`<button data-sort="${i}">${c.h}</button>` : c.h}</th>`; })}</tr></thead>
      <tbody>${list.slice(st.page * size, (st.page + 1) * size).map(r => html`<tr ${open ? trusted(`data-open="${esc(r.id)}" tabindex="0"`) : ''}>${select ? html`<td class="ck" data-h="">${!select.can || select.can(r) ? html`<input type="checkbox" data-ck="${r.id}" aria-label="Select this row" ${st.sel.has(String(r.id)) ? trusted('checked') : ''}>` : ''}</td>` : ''}${cols.map(c => html`<td class="${c.right ? 'r' : ''}${c.m ? ' m-' + c.m : ''}${c.say ? ' say' : ''}${c.phone === false ? ' np' : ''}${c.keep ? ' nw' : ''}${!c.show && !val(c, r) && val(c, r) !== 0 ? ' nil' : ''}" data-h="${c.h}"><div>${c.show ? c.show(r) : val(c, r) === 0 ? '0' : val(c, r) || '–'}</div></td>`)}</tr>`)}</tbody></table></div>
      <div class="pager"><span>${list.length.toLocaleString('en-IN')} ${list.length === 1 ? 'record' : 'records'}</span>${pages > 1 ? html`<button class="btn small" data-p="-1" ${st.page ? '' : trusted('disabled')}>Previous</button><span>Page ${st.page + 1} of ${pages}</span><button class="btn small" data-p="1" ${st.page < pages - 1 ? '' : trusted('disabled')}>Next</button>` : ''}</div>`);
    host._list = list; const n = filters.filter(f => st.f[f.k]).length, fb = $('.fbtn', host); if (fb) fb.textContent = n ? `Filters (${n})` : 'Filters'; bar();
  };
  const bar = () => { const b = $('.selbar', host); if (!b) return; b.hidden = !st.sel.size; host.classList.toggle('picking', !!st.sel.size); $('span', b).textContent = `${st.sel.size} selected`; };
  paint(host, html`<div class="tools">${search ? html`<input type="search" placeholder="Search" aria-label="Search this list" value="${st.q}">` : ''}${filters.length ? html`<button class="btn fbtn" type="button">Filters</button>` : ''}${select ? html`<button class="btn selall" type="button">Select all</button>` : ''}${filters.map(f => html`<select data-f="${f.k}" aria-label="${f.label}"><option value="">${f.label}: all</option>${f.options.map(o => html`<option value="${o[0]}" ${o[0] === st.f[f.k] ? trusted('selected') : ''}>${o[1]}</option>`)}</select>`)}<span class="grow"></span>${tools || ''}${exportable && rows.length ? html`<button class="btn" data-export>${icon('download')}Download CSV</button>` : ''}</div><div class="tbody"></div>${select ? html`<div class="selbar" role="region" aria-label="Selected rows" hidden><span class="grow" aria-live="polite"></span><button class="btn small" data-none>Clear</button>${acts.map(([n], i) => html`<button class="btn small ${i ? '' : 'primary'}" data-do="${i}">${n}</button>`)}</div>` : ''}`);
  if ($('.fbtn', host)) $('.fbtn', host).onclick = () => $('.tools', host).classList.toggle('open');
  if (select) { $('.selall', host).onclick = () => { const l = $$('[data-ck]', host), on = l.some(x => !x.checked); l.forEach(x => { x.checked = on; on ? st.sel.add(x.dataset.ck) : st.sel.delete(x.dataset.ck); }); bar(); }; $('[data-none]', host).onclick = () => { st.sel.clear(); draw(); }; $$('[data-do]', host).forEach(b => { b.onclick = () => acts[b.dataset.do][1](rows.filter(r => st.sel.has(String(r.id)))); }); }
  $('input[type=search]', host)?.addEventListener('input', e => { st.q = e.target.value; st.page = 0; draw(); });
  $$('[data-f]', host).forEach(s => { s.onchange = () => { st.own = 1; st.f[s.dataset.f] = s.value; st.page = 0; draw(); }; });
  const body = $('.tbody', host);
  body.addEventListener('change', e => { const one = e.target.dataset.ck; if (one) { e.target.checked ? st.sel.add(one) : st.sel.delete(one); bar(); } else if ('all' in e.target.dataset) { $$('[data-ck]', body).forEach(x => { x.checked = e.target.checked; x.checked ? st.sel.add(x.dataset.ck) : st.sel.delete(x.dataset.ck); }); bar(); } });
  body.addEventListener('click', e => {
    if (e.target.closest('.ck')) return; const cl = e.target.closest('[data-clear]');
    if (cl) { if (cl.dataset.clear === 'q') { st.q = ''; const i = $('input[type=search]', host); if (i) i.value = ''; } else { st.own = 1; for (const f of filters) { st.f[f.k] = ''; const s = $(`[data-f="${f.k}"]`, host); if (s) s.value = ''; } } st.page = 0; return draw(); }
    const s = e.target.closest('[data-sort]'), p = e.target.closest('[data-p]');
    if (s) { const i = +s.dataset.sort; st.dir = st.sort === i ? -st.dir : 1; st.sort = i; draw(); $(`[data-sort="${i}"]`, body)?.focus(); }
    else if (p) { st.page += +p.dataset.p; draw(); }
    else if (open && !e.target.closest('button,a,input,select')) { const r = e.target.closest('[data-open]'); if (r) open(r.dataset.open); }
  });
  body.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-open]') && !e.repeat) { e.preventDefault(); open(e.target.dataset.open); } });
  host.addEventListener('redraw', draw);
  const ex = $('[data-export]', host);
  if (ex) ex.onclick = () => { const cols = columns.filter(c => c.h && c.get); download(`${name}-${today()}.csv`, toCsv([cols.map(c => c.h), ...host._list.map(r => cols.map(c => val(c, r)))])); };
  draw();
}

// ---------- Bits ----------
export const person = (name, sub) => html`<span class="per"><span class="ava" aria-hidden="true">${String(name || '?').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join('')}</span><span><strong>${name}</strong>${sub ? html`<small>${sub}</small>` : ''}</span></span>`;
export const tag = (text, tone = '') => html`<span class="tag ${tone}">${text}</span>`;
export const strip = items => html`<dl class="strip">${items.filter(Boolean).map(([k, v, note, tone, to]) => html`<div class="${tone || ''}${to ? ' lk' : ''}"><dt>${k}</dt><dd>${v}</dd>${note ? html`<small>${note}</small>` : ''}${to ? jump(to, k) : ''}</div>`)}</dl>`;
// 'orders|orders?x=no' is a page and the filters for the list on it.
const at = to => { const [page, p] = to.split('|'); return trusted(`href="#/${esc(page)}" ${p ? `data-preset="${esc(p)}"` : ''}`); };
const jump = (to, label) => html`<a ${at(to)} aria-label="Open ${label}"></a>`;
// What needs someone today. Each line opens the list it is about.
// The urgent ones come first. Past six, the rest is one press away.
const TONES = ['late', 'due', 'info'];
document.addEventListener('click', e => { const b = e.target.closest?.('[data-more]'); if (b) { b.closest('.needs').classList.add('all'); b.remove(); } });
export const needs = (list, empty) => { const items = [...list].sort((a, b) => TONES.indexOf(a.tone || 'due') - TONES.indexOf(b.tone || 'due')), more = items.length > 7 ? items.length - 6 : 0; return html`<section class="panel flush needs"><div class="ph"><h2>Needs attention</h2>${more ? html`<button class="btn small" data-more>Show ${more} more</button>` : ''}</div>${items.length ? html`<ul>${items.map((x, i) => html`<li class="${x.tone || 'due'} ${more && i > 5 ? 'extra' : ''}"><a ${at(x.to)}><b>${x.n}</b><span>${x.text}${x.note ? html`<small>${x.note}</small>` : ''}</span>${icon('right')}</a></li>`)}</ul>` : html`<p class="empty">${empty || 'Nothing needs you right now.'}</p>`}</section>`; };
// Less used buttons sit under "More", so the next step stands out.
export const more = (...items) => { const l = items.flat().filter(x => x && String(x).trim()); return l.length ? html`<details class="dd"><summary class="btn">More${icon('down')}</summary><div>${l}</div></details>` : ''; };
document.addEventListener('click', e => { for (const m of document.querySelectorAll('details.dd[open]')) if (!m.contains(e.target) || e.target.closest('button,a')) m.removeAttribute('open'); });
document.addEventListener('keydown', e => { const m = e.key === 'Escape' && document.querySelector('details.dd[open]'); if (m) { e.preventDefault(); m.removeAttribute('open'); m.firstElementChild.focus(); } }, true);
export const meter = (label, a, b, unit = '') => html`<div class="meter ${b && a >= b ? 'done' : ''}"><div><span>${label}</span><b>${a}${b ? html`<i> of ${b}${unit}</i>` : unit}</b></div><progress max="${b || 1}" value="${Math.min(a, b || 1)}" aria-label="${label}"></progress></div>`;
export const facts = rows => html`<dl class="facts">${rows.filter(r => r && r[1] !== false && r[1] !== null && r[1] !== undefined && r[1] !== '').map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
// The route line: used for shipments and for a lead's progress.
export const route = (stops, at, dead) => html`<ol class="route ${dead ? 'dead' : ''}">${stops.map((s, i) => html`<li class="${i < at ? 'past' : i === at ? 'now' : ''}" ${i === at ? trusted('aria-current="step"') : ''}><span>${s}</span></li>`)}</ol>`;

const nice = m => { const p = 10 ** Math.floor(Math.log10(m)), x = m / p; return (x <= 1 ? 1 : x <= 2 ? 2 : x <= 4 ? 4 : x <= 5 ? 5 : 10) * p; };
// Column chart. The latest column is in full colour; hovering any column shows its value.
export function columns(data, { fmt = v => v, label = 'Chart', target } = {}) {
  const top = Math.max(...data.map(d => d[1])), max = nice(Math.max(1, target || 0, top)), W = 480, H = 216, b = 180, T = 18, L = 62, slot = (W - L) / data.length, w = Math.min(22, slot * .58), Y = v => b - v / max * (b - T), every = Math.ceil(data.length / 6);
  const ticks = max < 4 ? [0, max] : [0, max / 2, max];
  return html`<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}: ${data.map(d => `${d[0]} ${fmt(d[1])}`).join(', ')}">${ticks.map(v => html`<line class="${v ? 'gl' : 'axis'}" x1="${L}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}"/><text class="tick yt" x="${L - 8}" y="${Y(v) + 4}">${fmt(v)}</text>`)}${data.map(([k, v], i) => {
    const y = Y(v), h = b - y, x = L + i * slot + (slot - w) / 2, r = Math.min(3, h), last = i === data.length - 1;
    return html`<g class="col ${last ? 'last' : ''}"><title>${k}: ${fmt(v)}</title><rect class="hit" x="${L + i * slot}" y="0" width="${slot}" height="${b}"/>${v ? html`<path d="M${x} ${b}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${b}Z"/>` : ''}${v && last ? html`<text x="${Math.min(x + w / 2, W - 24)}" y="${y - 6}">${fmt(v)}</text>` : ''}${(data.length - 1 - i) % every === 0 ? html`<text class="tick" x="${x + w / 2}" y="${b + 20}">${k}</text>` : ''}</g>`; })}${target ? html`<line class="target" x1="${L}" x2="${W}" y1="${Y(target)}" y2="${Y(target)}"/><text class="tick" x="${L + 6}" y="${Y(target) - 6}" style="text-anchor:start">Target ${fmt(target)}</text>` : ''}</svg></figure>`;
}
export const bars = (data, { fmt = v => v, label = 'Chart' } = {}) => { const max = Math.max(1, ...data.map(d => d[1])); return html`<ul class="bars" aria-label="${label}">${data.map(([k, v]) => html`<li><span>${k}</span><div><i style="width:${v / max * 100}%"></i></div><b>${fmt(v)}</b></li>`)}</ul>`; };

export function printPage(title, body, look = '') {
  let f = $('#printframe'); if (f) f.remove();
  f = document.createElement('iframe'); f.id = 'printframe'; f.title = 'Print'; f.setAttribute('aria-hidden', 'true');
  document.body.append(f);
  const css = $$('link[rel=stylesheet],style[data-app]').map(l => l.tagName === 'STYLE' ? `<style>${l.textContent}</style>` : `<link rel="stylesheet" href="${l.href}">`).join('');
  f.srcdoc = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>${css}${look ? `<style>${look}</style>` : ''}</head><body class="paper">${body}</body></html>`;
  f.onload = () => setTimeout(() => { const old = document.title; document.title = title; f.contentWindow.focus(); f.contentWindow.print(); document.title = old; }, 150);
}
// Shows the document first, with a Print button, so people can check it.
export function preview(title, body, { actions: extra = '', look } = {}) {
  const d = dialog(html`<div class="dlg"><header class="row"><h2>${title}</h2><span class="grow"></span>${extra}<button class="btn primary" data-print>${icon('print')}Print or save as PDF</button><button class="btn" data-x>Close</button></header><div class="paper sheet">${body}</div></div>`, { wide: true, label: title });
  $('[data-print]', d).onclick = () => printPage(title, body, look?.()); $('[data-x]', d).onclick = () => d.close();
  return d;
}
