'use strict';
const C = window.Calc;
let S = C.blankState(), KEY = null, SALT = null, saveChain = Promise.resolve(), DB = null, locked = true;   // nothing may be written until data is loaded and unlocked
const $ = q => document.querySelector(q);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,8);
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset()*6e4).toISOString().slice(0,10); };
const fmt = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const money = c => fmt.format(c/100);
const hrs = m => (m/60).toFixed(2).replace(/\.?0+$/,'') + ' h';
const day = (s, o) => s ? new Date(C.toT(s)).toLocaleDateString('en-US', {timeZone:'UTC', month:'short', day:'numeric', ...o}) : '—';
const dayY = s => day(s,{year:'numeric'});
const monthName = (m, o) => day(m+'-01', o || {month:'long', year:'numeric', day:undefined});
const cents = v => { const n = Number(String(v).replace(/[$,\s]/g,'')); return Number.isFinite(n) ? Math.round(n*100) : NaN; };
const dollars = c => c ? (c/100).toFixed(2) : '';
const by = (k, desc) => (a,b) => (desc?-1:1) * String(a[k]).localeCompare(String(b[k]));
const jobName = id => (S.jobs.find(j => j.id === id) || {}).name || 'Job';
const catName = id => (S.categories.find(c => c.id === id) || {}).name || 'Uncategorized';
const spendCats = () => S.categories.filter(c => !c.goalId);
const targetName = t => { const [k,id] = t.split(':'); return k === 'goal' ? '🎯 ' + ((S.goals.find(g=>g.id===id)||{}).name || 'Deleted goal') : catName(id); };

/* ---------- storage ---------- */
const openDB = () => new Promise(res => {
  try { const r = indexedDB.open('payday-ledger', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => res(null);
  } catch { res(null); }
});
const idb = (mode, fn) => new Promise((res, rej) => { const tx = DB.transaction('kv', mode), r = fn(tx.objectStore('kv')); tx.oncomplete = () => res(r.result); tx.onerror = tx.onabort = () => rej(tx.error); });
const readRaw = async () => DB ? idb('readonly', s => s.get('state')) : JSON.parse(localStorage.getItem('payday-ledger') || 'null');
const writeRaw = async v => DB ? idb('readwrite', s => s.put(v, 'state')) : localStorage.setItem('payday-ledger', JSON.stringify(v));
const b64 = u => { let s=''; for (let i=0;i<u.length;i+=8192) s += String.fromCharCode(...u.subarray(i,i+8192)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function deriveKey(pass, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2', salt, iterations:310000, hash:'SHA-256'}, base, {name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
}
function save() {
  if (locked) return saveChain;
  const json = JSON.stringify(S), key = KEY, salt = SALT;
  saveChain = saveChain.then(async () => {
    if (!key) return writeRaw({ plain: json });
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM', iv}, key, new TextEncoder().encode(json)));
    return writeRaw({ enc: { salt: b64(salt), iv: b64(iv), data: b64(data) } });
  }).catch(() => toast('⚠️ Could not save. Export a backup.'));
  return saveChain;
}
function commit(msg) { save(); render(); if (msg) toast(msg); }
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2400); }

/* Restores defaults for missing fields and rejects files that are not ours. */
function normalize(d) {
  const b = C.blankState();
  if (!d || d.v !== 1 || !d.settings) throw new Error('Not a Payday Ledger backup');
  const out = { v:1, settings: { ...b.settings, ...d.settings } };
  for (const k of Object.keys(b)) if (Array.isArray(b[k])) {
    if (!Array.isArray(d[k])) throw new Error('Backup is missing ' + k);
    d[k].forEach(x => { if (!x || typeof x.id !== 'string') throw new Error('Damaged entry in ' + k);
      for (const f of ['amount','net','gross','rate','planned','target','start','per']) if (f in x && !Number.isFinite(x[f])) throw new Error('Bad number in ' + k); });
    out[k] = d[k];
  }
  return out;
}

/* ---------- forms in a bottom sheet ---------- */
function sheet(title, body) {
  $('#sheet .panel').innerHTML = `<header><h2>${esc(title)}</h2><button class="icon" data-act="close" aria-label="Close">✕</button></header>${body}`;
  $('#sheet').hidden = false;
}
const close = () => { $('#sheet').hidden = true; };
const field = (name, label, value='', type='text', extra='') => `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const num = (name, label, value='', extra='') => field(name, label, value, 'text', 'inputmode="decimal" ' + extra);
const select = (name, label, opts, value) => `<label>${label}<select name="${name}">${opts.map(([v,t]) => `<option value="${esc(v)}" ${v===value?'selected':''}>${esc(t)}</option>`).join('')}</select></label>`;
function form(title, html, onSubmit, opts={}) {
  sheet(title, `<form novalidate>${html}<p class="err" role="alert"></p><div class="actions"><button class="primary" type="submit">${opts.submit||'Save'}</button>${opts.del?'<button type="button" class="danger" data-del>Delete</button>':''}</div></form>`);
  const f = $('#sheet form');
  const fail = m => { f.querySelector('.err').textContent = m; };
  f.onsubmit = e => { e.preventDefault(); const v = Object.fromEntries(new FormData(f)); const err = onSubmit(v, f); if (err) fail(err); };
  if (opts.del) f.querySelector('[data-del]').onclick = () => { if (confirm('Delete this? This cannot be undone.')) opts.del(); };
  return f;
}
const done = msg => { close(); commit(msg); };
const amountErr = (c, zeroOk) => !Number.isFinite(c) || c < 0 || (!zeroOk && c === 0) ? 'Enter a valid amount.' : '';

function shiftForm(id) {
  if (!S.jobs.length) return jobForm(null, () => shiftForm());
  const s = S.shifts.find(x => x.id === id) || { date: today(), jobId: S.jobs[0].id, in:'', out:'', breakMin:0, hours:'', rate: S.jobs[0].rate };
  const f = form(id ? 'Edit shift' : 'Add shift',
    `<div class="two">${field('date','Date worked',s.date,'date')}${select('jobId','Job',S.jobs.map(j=>[j.id,j.name]),s.jobId)}
     ${field('in','Clock in',s.in,'time')}${field('out','Clock out',s.out,'time')}
     ${num('breakMin','Unpaid break (min)',s.breakMin||'')}${num('rate','Hourly rate ($)',dollars(s.rate))}</div>
     ${num('hours','Or total hours (if no clock times)',s.hours||'')}
     <div class="card" id="preview"></div>`,
    v => {
      const n = read(v);
      if (!n.date) return 'Choose the date.';
      if (!!n.in !== !!n.out) return 'Enter both clock-in and clock-out, or neither.';
      if (C.shiftMinutes(n) <= 0 || C.shiftMinutes(n) > 1440) return 'Worked time must be more than 0 and at most 24 hours.';
      if (amountErr(n.rate)) return 'Enter your hourly rate.';
      if (id) Object.assign(s, n); else S.shifts.push({ id: uid(), ...n });
      done('Shift saved');
    }, { del: id && (() => { S.shifts = S.shifts.filter(x => x.id !== id); done('Shift deleted'); }) });
  const read = v => ({ date:v.date, jobId:v.jobId, in:v.in, out:v.out, breakMin:Math.max(0,Number(v.breakMin)||0), hours: v.in&&v.out ? '' : Math.max(0,Number(v.hours)||0), rate:cents(v.rate) });
  const preview = () => {
    const n = read(Object.fromEntries(new FormData(f)));
    let c = { min:0, pay:0, otMin:0 };
    if (n.date && n.rate > 0) { const t = { ...S, shifts: [...S.shifts.filter(x=>x.id!==id), { id:'_p', ...n }] }; c = C.computeShifts(t)._p; }
    $('#preview').innerHTML = `<div class="row"><div>Total hours</div><b>${hrs(c.min)}</b></div><div class="row"><div>Estimated earnings${c.otMin?` <span class="mute">incl. ${hrs(c.otMin)} overtime</span>`:''}</div><b>${money(c.pay)}</b></div>`;
  };
  f.oninput = preview;
  f.jobId.onchange = () => { f.rate.value = dollars(S.jobs.find(j=>j.id===f.jobId.value).rate); preview(); };
  preview();
}
function jobForm(id, then) {
  const j = S.jobs.find(x => x.id === id) || { name:'', rate:0 };
  form(id ? 'Edit job' : 'Add a job', field('name','Job or workplace',j.name) + num('rate','Hourly pay rate ($)',dollars(j.rate)) + '<p class="mute">Changing the rate here affects new shifts only.</p>', v => {
    if (!v.name.trim()) return 'Enter a name.'; if (amountErr(cents(v.rate))) return 'Enter the hourly rate.';
    if (id) Object.assign(j, { name:v.name.trim(), rate:cents(v.rate) }); else S.jobs.push({ id:uid(), name:v.name.trim(), rate:cents(v.rate) });
    done('Job saved'); if (then) then();
  }, { del: id && (() => { if (S.shifts.some(s=>s.jobId===id)) return alert('This job has shifts. Delete or move them first.'); S.jobs = S.jobs.filter(x=>x.id!==id); done('Job deleted'); }) });
}

function paycheckForm(id, preset) {
  const last = C.periodFor(S, C.addDays(today(), -14));
  const est = preset || C.estimates(S).find(e => e.payDate <= C.addDays(today(),3)) || last || {};
  const p = S.paychecks.find(x => x.id === id) || { payDate: est.payDate && est.payDate <= today() ? est.payDate : today(), periodStart: est.start||'', periodEnd: est.end||'', regHours: est.regMin ? +(est.regMin/60).toFixed(2) : '', otHours: est.otMin ? +(est.otMin/60).toFixed(2) : '', gross:0, ded:0, net:0, jobId:'' };
  const f = form(id ? 'Edit paycheck' : 'Record actual paycheck',
    `<p class="mute">Enter the numbers from your pay stub or deposit. Only recorded paychecks count as income.</p>
    <div class="two">${field('payDate','Paycheck date',p.payDate,'date',`max="${today()}"`)}${select('jobId','Job',[['','All jobs'],...S.jobs.map(j=>[j.id,j.name])],p.jobId)}
    ${field('periodStart','Period start',p.periodStart,'date')}${field('periodEnd','Period end',p.periodEnd,'date')}
    ${num('regHours','Regular hours',p.regHours)}${num('otHours','Overtime hours',p.otHours)}
    ${num('gross','Gross pay ($)',dollars(p.gross))}${num('ded','Taxes & deductions ($)',dollars(p.ded))}</div>
    ${num('net','Actual take-home pay ($)',dollars(p.net))}`,
    v => {
      const n = { payDate:v.payDate, jobId:v.jobId, periodStart:v.periodStart, periodEnd:v.periodEnd, regHours:Number(v.regHours)||0, otHours:Number(v.otHours)||0, gross:cents(v.gross||0), ded:cents(v.ded||0), net:cents(v.net) };
      if (!n.payDate || n.payDate > today()) return 'Pay date must be today or earlier.';
      if (!n.periodStart || !n.periodEnd || n.periodEnd < n.periodStart) return 'Check the pay period dates.';
      if (amountErr(n.net) || !(n.gross >= 0) || !(n.ded >= 0)) return 'Enter valid dollar amounts.';
      if (S.paychecks.some(x => x.id !== id && x.periodStart <= n.periodEnd && x.periodEnd >= n.periodStart && (!x.jobId || !n.jobId || x.jobId === n.jobId))) return 'A paycheck already covers these dates. Edit that one instead.';
      if (id && C.allocate(p.alloc||[], n.net).over) return 'Your allocation is larger than this take-home. Reduce the allocation first.';
      const rec = id ? Object.assign(p, n) : { id:uid(), alloc:[], ...n };
      if (!id) S.paychecks.push(rec);
      C.syncAllocation(S, rec, uid); done('Paycheck saved'); if (!id) allocForm(rec.id);
    }, { del: id && (() => { S.paychecks = S.paychecks.filter(x=>x.id!==id); S.goalTx = S.goalTx.filter(t=>t.paycheckId!==id); done('Paycheck deleted'); }) });
  f.oninput = e => { if (['gross','ded'].includes(e.target.name)) { const g = cents(f.gross.value), d = cents(f.ded.value||0); if (g > 0 && d >= 0) f.net.value = dollars(Math.max(0,g-d)); } };
}

/* Payday pop-up: type two numbers from the payslip and the saved split is already worked out. */
function paydayForm() {
  const p = C.paydayDue(S, today());
  if (!p) return;
  const goals = S.goals.filter(g => g.per && !C.goalInfo(S,g,today()).done).map(g => ({ target:'goal:'+g.id, mode:'amt', value:g.per }));
  const choices = [...S.templates.map(t => [t.id, t.name]), ...(goals.length ? [['goals','My goals’ per-paycheck amounts']] : []), ['none','Decide later']];
  const pick = choices.some(c => c[0] === S.settings.payTpl) ? S.settings.payTpl : choices[0][0];
  const items = id => id === 'goals' ? goals : (S.templates.find(t => t.id === id) || {}).items || [];
  const f = form('💵 It’s payday!',
    `<p class="mute">For ${day(p.start)} – ${day(p.end)}. Copy these from your payslip.</p>${p.payDate === S.settings.startDate ? '<p class="warn">If your starting balance already includes this pay, tap “Skip this payday”.</p>' : ''}
    <div class="two">${num('gross','Gross pay ($)')}${num('net','Take-home pay ($)')}</div>
    ${field('payDate','Paid on',p.payDate,'date',`max="${today()}"`)}${select('tpl','Split using',choices,pick)}<div class="card" id="split"></div>
    <div class="actions"><button type="button" data-act="close">Remind me later</button><button type="button" data-act="skipPay" data-id="${p.start}">Skip this payday</button></div>`,
    v => {
      const gross = cents(v.gross), net = cents(v.net);
      if (amountErr(gross) || amountErr(net)) return 'Enter both amounts.';
      if (net > gross) return 'Take-home can’t be more than gross.';
      if (!v.payDate || v.payDate > today()) return 'Pay date must be today or earlier.';
      const alloc = items(v.tpl).map(i => ({ ...i })), a = C.allocate(alloc, net);
      if (a.over) return 'This split is more than your take-home. Choose “Decide later”, then adjust it.';
      const h = C.totalsFor(S, p.start, p.end);
      const rec = { id:uid(), payDate:v.payDate, jobId:'', periodStart:p.start, periodEnd:p.end, regHours:+(h.regMin/60).toFixed(2), otHours:+(h.otMin/60).toFixed(2), gross, ded:gross-net, net, alloc };
      S.paychecks.push(rec); C.syncAllocation(S, rec, uid); S.settings.payTpl = v.tpl; done('Paycheck saved and split');
    }, { submit:'Save paycheck' });
  const show = () => {
    const net = cents(f.net.value), a = C.allocate(items(f.tpl.value), net > 0 ? net : 0);
    $('#split').innerHTML = !(net > 0) ? '<span class="mute">Enter your take-home to see the split.</span>'
      : a.rows.map(r => line(esc(targetName(r.target)), money(r.cents))).join('') + line(a.over ? '<b class="bad">Over by</b>' : 'Unallocated', money(Math.abs(a.left)))
        + (S.templates.length ? '' : '<p class="mute">Tip: make an allocation template on the Paychecks tab to split by percent.</p>');
  };
  f.oninput = show; f.onchange = show; show();
}
const paydayCheck = () => { if (!locked && $('#sheet').hidden) paydayForm(); };

/* Allocation editor, used for real paychecks, templates and calculator suggestions. */
function allocForm(payId, tplId) {
  const pay = S.paychecks.find(x => x.id === payId), tpl = S.templates.find(x => x.id === tplId);
  const targets = [...S.goals.map(g => 'goal:'+g.id), ...spendCats().map(c => 'cat:'+c.id)];
  const net = pay ? pay.net : 50000;
  const current = (pay ? pay.alloc : tpl && tpl.items) || [];
  const rows = targets.map(t => { const i = current.find(x => x.target === t) || {}; const mode = i.mode || (pay ? 'amt' : 'pct');
    return `<div class="row" data-t="${esc(t)}"><div style="flex:1">${esc(targetName(t))}<div class="mute calc"></div></div>
    <input aria-label="${esc(targetName(t))} value" class="val" inputmode="decimal" style="width:90px" value="${i.value ? (mode==='amt'?dollars(i.value):i.value) : ''}">
    <select aria-label="Type" class="mode" style="width:64px"><option value="amt" ${mode==='amt'?'selected':''}>$</option><option value="pct" ${mode==='pct'?'selected':''}>%</option></select></div>`; }).join('');
  const f = form(pay ? 'Divide this paycheck' : (tpl ? 'Edit template' : 'New template'),
    (pay ? `${S.templates.length ? select('tpl','Apply a saved template',[['','Choose…'],...S.templates.map(t=>[t.id,t.name])],'') : ''}` : field('name','Template name',tpl?tpl.name:'') + '<p class="mute">Percentages adapt to any paycheck size. The preview below uses $500.</p>') +
    `<div class="card" id="sum" style="position:sticky;top:-16px;z-index:2"></div><div class="card">${rows}</div>` +
    (pay ? `<label><input type="checkbox" name="keep">Also save as a template named</label><input name="tplName" aria-label="Template name" placeholder="e.g. Normal paycheck"><p class="mute">🎯 Goal amounts move into savings. Other categories are a plan only; record expenses when you actually spend.</p>` : ''),
    v => {
      const items = read(), a = C.allocate(items, net);
      if (a.over) return 'Allocations are more than the take-home pay.';
      if (!pay) { if (!v.name.trim()) return 'Name the template.'; if (tpl) Object.assign(tpl,{name:v.name.trim(),items}); else S.templates.push({id:uid(),name:v.name.trim(),items}); return done('Template saved'); }
      if (v.keep) { if (!v.tplName.trim()) return 'Name the template.'; S.templates.push({id:uid(),name:v.tplName.trim(),items}); }
      pay.alloc = items; C.syncAllocation(S, pay, uid); done('Paycheck allocated');
    }, { del: tpl && (() => { S.templates = S.templates.filter(t=>t.id!==tplId); done('Template deleted'); }) });
  const lines = () => [...f.querySelectorAll('[data-t]')];
  const read = () => lines().map(l => { const mode = l.querySelector('.mode').value, raw = l.querySelector('.val').value.trim(); return { target:l.dataset.t, mode, value: !raw ? 0 : mode==='amt' ? cents(raw) : Number(raw) }; }).filter(i => i.value !== 0);
  const update = () => {
    const a = C.allocate(read(), net), bad = a.over || !Number.isFinite(a.total);
    lines().forEach(l => { const r = a.rows.find(x => x.target === l.dataset.t); l.querySelector('.calc').textContent = r && r.mode === 'pct' && Number.isFinite(r.cents) ? money(r.cents) : ''; });
    $('#sum').innerHTML = `<div class="mute">${pay?'Take-home':'Example'} ${money(net)} · allocated ${money(a.total||0)}</div><b class="${bad?'bad':'good'}">${bad?'Over by '+money(-a.left||0):'Unallocated: '+money(a.left)}</b>`;
    f.querySelector('[type=submit]').disabled = bad;
  };
  f.oninput = e => { if (e.target.name === 'tpl') { const t = S.templates.find(x=>x.id===e.target.value); if (t) lines().forEach(l => { const i = t.items.find(x=>x.target===l.dataset.t); if (i) l.querySelector('.mode').value = i.mode; l.querySelector('.val').value = !i ? '' : i.mode==='amt'?dollars(i.value):i.value; }); } update(); };
  update();
}

function expenseForm(id, preset) {
  const e = S.expenses.find(x => x.id === id) || { date: today(), amount:0, categoryId: (spendCats()[0]||{}).id, note:'', fromGoalId:'', ...preset };
  if (!spendCats().length) return alert('Add a budget category first.');
  form(id ? 'Edit expense' : 'Add expense',
    num('amount','Amount ($)',dollars(e.amount)) + `<div class="two">${field('date','Date',e.date,'date',`max="${today()}"`)}${select('categoryId','Category',spendCats().map(c=>[c.id,c.name]),e.categoryId)}</div>` + field('note','Note / what you bought',e.note) +
    select('fromGoalId','Paid with',[['','Available balance'],...S.goals.map(g=>[g.id,'Savings: '+g.name])],e.fromGoalId),
    v => {
      const amount = cents(v.amount); if (amountErr(amount)) return 'Enter the amount.';
      if (!v.date || v.date > today()) return 'Date must be today or earlier.';
      const g = S.goals.find(x=>x.id===v.fromGoalId);
      const own = S.goalTx.filter(t => t.expenseId === id && t.goalId === v.fromGoalId).reduce((a,t)=>a-t.amount,0);
      if (g && amount > C.goalSaved(S,g) + own) return `Only ${money(C.goalSaved(S,g)+own)} is saved in ${g.name}.`;
      const rec = id ? e : { ...e, id:uid() };
      Object.assign(rec, { amount, date:v.date, categoryId:v.categoryId, note:v.note.trim(), fromGoalId:v.fromGoalId });
      if (!id) S.expenses.push(rec);
      S.goalTx = S.goalTx.filter(t => t.expenseId !== rec.id);
      if (g) S.goalTx.push({ id:uid(), goalId:g.id, date:v.date, amount:-amount, expenseId:rec.id });
      const bill = S.bills.find(b => b.expenseId === rec.id); if (bill) bill.paidDate = v.date;
      done('Expense saved');
    }, { del: id && (() => { if (e.billId) C.unpayBill(S, e.billId); S.expenses = S.expenses.filter(x=>x.id!==id); S.goalTx = S.goalTx.filter(t=>t.expenseId!==id); done('Expense deleted'); }) });
}
function incomeForm(id) {
  const i = S.incomes.find(x=>x.id===id) || { date:today(), amount:0, note:'' };
  form('Other income', num('amount','Amount ($)',dollars(i.amount)) + field('date','Date received',i.date,'date',`max="${today()}"`) + field('note','Source (tips, gift, refund…)',i.note), v => {
    const amount = cents(v.amount); if (amountErr(amount)) return 'Enter the amount.'; if (!v.date || v.date > today()) return 'Date must be today or earlier.';
    if (id) Object.assign(i,{amount,date:v.date,note:v.note}); else S.incomes.push({id:uid(),amount,date:v.date,note:v.note}); done('Income saved');
  }, { del: id && (() => { S.incomes = S.incomes.filter(x=>x.id!==id); done('Deleted'); }) });
}
function categoryForm(id) {
  const c = S.categories.find(x=>x.id===id) || { name:'', planned:0, goalId:'' };
  const used = id && (S.expenses.some(e=>e.categoryId===id) || S.bills.some(b=>b.categoryId===id));
  form(id?'Edit category':'New category', field('name','Name',c.name) + num('planned','Planned per month ($)',dollars(c.planned)) +
    select('goalId','Type',[['','Spending'],...S.goals.map(g=>[g.id,'Savings into: '+g.name])],c.goalId),
    v => { const planned = cents(v.planned||0); if (!v.name.trim()) return 'Enter a name.'; if (amountErr(planned,true)) return 'Enter a valid amount.';
      if (v.goalId && used) return 'This category has expenses or bills, so it must stay a spending category.';
      const n = { name:v.name.trim(), planned, goalId:v.goalId }; if (id) Object.assign(c,n); else S.categories.push({id:uid(),...n}); done('Category saved'); },
    { del: id && (() => { if (used) return alert('This category has expenses or bills. Move them to another category first.');
      S.categories = S.categories.filter(x=>x.id!==id); const t='cat:'+id; S.paychecks.forEach(p=>p.alloc=(p.alloc||[]).filter(a=>a.target!==t)); S.templates.forEach(p=>p.items=p.items.filter(a=>a.target!==t)); done('Category deleted'); }) });
}
function goalForm(id) {
  const g = S.goals.find(x=>x.id===id) || { name:'', target:0, start:0, targetDate:'', per:0 };
  form(id?'Edit goal':'New savings goal', field('name','Goal name',g.name) + `<div class="two">${num('target','Target amount ($)',dollars(g.target))}${num('start','Already saved before this app ($)',dollars(g.start))}${field('targetDate','Target date',g.targetDate,'date')}${num('per','Per paycheck ($)',dollars(g.per))}</div>`,
    v => { const n = { name:v.name.trim(), target:cents(v.target||0), start:cents(v.start||0), per:cents(v.per||0), targetDate:v.targetDate };
      if (!n.name) return 'Enter a name.'; if ([n.target,n.start,n.per].some(x=>amountErr(x,true))) return 'Enter valid amounts.';
      if (id && n.start + C.goalSaved(S,g) - g.start < 0) return 'You have already withdrawn more than that.';
      if (id) Object.assign(g,n); else S.goals.push({id:uid(),...n}); done('Goal saved'); },
    { del: id && (() => {
      const left = C.goalSaved(S,g) - g.start;
      if (left && !confirm(`Deleting removes this goal's transfer history and returns ${money(left)} to your available balance. Continue?`)) return;
      S.goals = S.goals.filter(x=>x.id!==id); S.goalTx = S.goalTx.filter(t=>t.goalId!==id);
      S.categories.forEach(c=>{ if (c.goalId===id) c.goalId=''; }); S.expenses.forEach(e=>{ if (e.fromGoalId===id) e.fromGoalId=''; });
      const t='goal:'+id; S.paychecks.forEach(p=>p.alloc=(p.alloc||[]).filter(a=>a.target!==t)); S.templates.forEach(p=>p.items=p.items.filter(a=>a.target!==t)); done('Goal deleted'); }) });
}
function transferForm(goalId) {
  const g = S.goals.find(x=>x.id===goalId), saved = C.goalSaved(S,g);
  form(g.name, `<p class="mute">Saved ${money(saved)} · available balance ${money(C.balance(S,today()))}</p>` + select('dir','Action',[['1','Add money from available balance'],['-1','Move money back to balance']],'1') + num('amount','Amount ($)',dollars(g.per)) + field('date','Date',today(),'date',`max="${today()}"`),
    v => { const a = cents(v.amount), dir = Number(v.dir); if (amountErr(a)) return 'Enter the amount.'; if (!v.date || v.date > today()) return 'Date must be today or earlier.';
      if (dir < 0 && a > saved) return 'That is more than is saved.';
      if (dir > 0 && a > C.balance(S,today()) && !confirm('This is more than your available balance. Add it anyway?')) return;
      S.goalTx.push({id:uid(),goalId,date:v.date,amount:dir*a}); done(dir>0?'Added to savings':'Moved back'); }, { submit:'Confirm' });
}
function billForm(id) {
  const b = S.bills.find(x=>x.id===id) || { name:'', amount:0, dueDate:today(), categoryId:(spendCats()[0]||{}).id, recurring:'monthly', paid:false };
  form(id?'Edit bill':'Add bill', field('name','Bill name',b.name) + `<div class="two">${num('amount','Amount due ($)',dollars(b.amount))}${field('dueDate','Due date',b.dueDate,'date')}${select('categoryId','Category',spendCats().map(c=>[c.id,c.name]),b.categoryId)}${select('recurring','Repeats',[['none','One time'],['weekly','Weekly'],['biweekly','Every 2 weeks'],['monthly','Monthly'],['yearly','Yearly']],b.recurring)}</div><p class="mute">Status: ${b.paid?'Paid '+dayY(b.paidDate):'Not paid'}</p>`,
    v => { const amount = cents(v.amount); if (!v.name.trim()) return 'Enter a name.'; if (amountErr(amount)) return 'Enter the amount.'; if (!v.dueDate) return 'Choose a due date.';
      const n = { name:v.name.trim(), amount, dueDate:v.dueDate, day:Number(v.dueDate.slice(8)), categoryId:v.categoryId, recurring:v.recurring };
      if (id && v.dueDate === b.dueDate) n.day = b.day;
      if (id) Object.assign(b,n); else S.bills.push({id:uid(),paid:false,...n}); done('Bill saved'); },
    { del: id && (() => { S.bills = S.bills.filter(x=>x.id!==id); S.expenses.forEach(e=>{ if (e.billId===id) delete e.billId; }); done('Bill deleted (payments stay in history)'); }) });
}
function payForm(id) {
  const b = S.bills.find(x=>x.id===id);
  form('Confirm payment', `<p>Did you pay <b>${esc(b.name)}</b>?</p>${num('amount','Amount paid ($)',dollars(b.amount))}${field('date','Date paid',today(),'date',`max="${today()}"`)}`,
    v => { const a = cents(v.amount); if (amountErr(a)) return 'Enter the amount.'; if (!v.date || v.date > today()) return 'Date must be today or earlier.'; C.payBill(S,id,v.date,a,uid); done('Marked paid'); }, { submit:'Yes, mark paid' });
}

function settingsForm(first) {
  const s = S.settings, j = S.jobs[0];
  const f = form(first ? 'Set up your app' : 'Pay & app settings',
    (!j ? '<h3>Your job</h3><div class="two">' + field('jobName','Job or workplace') + num('rate','Hourly rate ($)') + '</div>' : '') +
    `<h3>Pay schedule (every 2 weeks)</h3><div class="two">${field('anchor','First day of any pay period',s.anchor,'date')}${num('payDelay','Days from period end to payday',s.payDelay)}</div>
    <h3>Money on hand</h3><div class="two">${num('startBalance','Spendable balance ($)',dollars(s.startBalance))}${field('startDate','As of',s.startDate||today(),'date',`max="${today()}"`)}</div>
    <p class="mute">Leave out money already counted in savings goals. Entries dated before this day appear in history but don't change the balance.</p>
    <h3>Estimated deductions</h3><div class="two">${num('dedPct','Taxes etc. (% of gross)',s.dedPct||'')}${num('dedFlat','Fixed per paycheck ($)',dollars(s.dedFlat))}</div>
    <p class="mute">Compare a pay stub: (gross − take-home) ÷ gross. Until you set this, estimates equal gross pay.</p>
    <h3>Overtime</h3><label><input type="checkbox" name="otOn" ${s.otOn?'checked':''}>I get overtime</label><div class="two">${num('otThreshold','After hours per week',s.otThreshold)}${num('otMult','Pay multiplier',s.otMult)}</div>
    <h3>Appearance</h3>${select('theme','Theme',[['auto','Match iPhone'],['light','Light'],['dark','Dark']],s.theme)}`,
    v => {
      const n = { anchor:v.anchor, payDelay:Number(v.payDelay), startBalance:cents(v.startBalance||0), startDate:v.startDate, dedPct:Number(v.dedPct)||0, dedFlat:cents(v.dedFlat||0), otOn:!!v.otOn, otThreshold:Number(v.otThreshold), otMult:Number(v.otMult), theme:v.theme };
      if (!(n.payDelay >= 0 && n.payDelay <= 31)) return 'Days to payday must be 0–31.';
      if (!Number.isFinite(n.startBalance)) return 'Enter a valid balance.';
      if (!(n.dedPct >= 0 && n.dedPct < 100) || !(n.dedFlat >= 0)) return 'Check the deductions.';
      if (!(n.otThreshold > 0) || !(n.otMult >= 1)) return 'Check the overtime settings.';
      if (!j && (v.jobName.trim() || v.rate)) { if (!v.jobName.trim() || amountErr(cents(v.rate))) return 'Enter both the job name and rate.'; S.jobs.push({id:uid(),name:v.jobName.trim(),rate:cents(v.rate)}); }
      Object.assign(s, n); done('Settings saved');
    });
  return f;
}

/* ---------- charts (hand-drawn SVG, tap a mark for its value) ---------- */
const short = c => { const d = c/100, a = Math.abs(d); return (d<0?'-':'') + '$' + (a>=1e4 ? Math.round(a/1e3)+'k' : a>=1e3 ? (a/1e3).toFixed(1)+'k' : Math.round(a)); };
const niceMax = v => { if (v <= 0) return 10000; const p = 10 ** Math.floor(Math.log10(v)); return [1,2,2.5,5,10].map(m=>m*p).find(x=>x>=v); };
function chart(labels, series, type) {
  const W=340, H=170, L=42, B=20, T=8, all = series.flatMap(s=>s.values);
  const max = niceMax(Math.max(0,...all)), min = Math.min(0,...all) < 0 ? -niceMax(-Math.min(...all)) : 0;
  const y = v => T + (H-T-B) * (max - v) / (max - min), step = (W-L) / labels.length;
  let out = [min, (min+max)/2, max].map(v => `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L-5}" y="${y(v)+4}" text-anchor="end">${short(v)}</text>`).join('');
  labels.forEach((l,i) => out += `<text x="${L+step*(i+.5)}" y="${H-5}" text-anchor="middle">${esc(l)}</text>`);
  if (type === 'line') series.forEach(s => {
    out += `<polyline fill="none" stroke="${s.color}" stroke-width="2" points="${s.values.map((v,i)=>`${L+step*(i+.5)},${y(v)}`).join(' ')}"/>`;
    s.values.forEach((v,i) => out += `<circle cx="${L+step*(i+.5)}" cy="${y(v)}" r="4" fill="${s.color}" stroke="var(--card)" stroke-width="2"/>`);
  }); else {
    const w = Math.min(18, (step-10)/series.length);
    series.forEach((s,k) => s.values.forEach((v,i) => { if (!v) return; const x = L+step*i + (step - (w+2)*series.length)/2 + k*(w+2), h = Math.abs(y(v)-y(0)), r = Math.min(4,h,w/2), top = y(Math.max(v,0));
      out += `<path fill="${s.color}" d="M${x} ${top+h}v${-(h-r)}q0 ${-r} ${r} ${-r}h${w-2*r}q${r} 0 ${r} ${r}v${h-r}z"/>`; }));
  }
  labels.forEach((l,i) => { const tip = l + ': ' + series.map(s=>`${s.name} ${money(s.values[i])}`).join(' · '); out += `<rect data-tip="${esc(tip)}" x="${L+step*i}" y="0" width="${step}" height="${H}" fill="transparent"/>`; });
  return `${series.length>1?`<div class="legend">${series.map(s=>`<span><i style="background:${s.color}"></i>${s.name}</span>`).join('')}</div>`:''}<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s=>s.name).join(' and '))} chart">${out}</svg><div class="readout mute">Tap the chart for exact amounts</div>
    <details><summary>Show as table</summary><table><tr><th></th>${series.map(s=>`<th>${s.name}</th>`).join('')}</tr>${labels.map((l,i)=>`<tr><td>${esc(l)}</td>${series.map(s=>`<td>${money(s.values[i])}</td>`).join('')}</tr>`).join('')}</table></details>`;
}
const lastMonths = n => Array.from({length:n}, (_,i) => C.monthOf(C.addMonths(today().slice(0,8)+'01', i-n+1)));
const mLabel = m => day(m+'-01',{month:'short',day:undefined});
function catBars(month) {
  const rows = spendCats().map(c => ({ name:c.name, v: C.sum(S.expenses.filter(e=>e.categoryId===c.id && C.monthOf(e.date)===month), e=>e.amount) })).filter(r=>r.v>0).sort((a,b)=>b.v-a.v);
  if (!rows.length) return '<p class="mute">No expenses recorded this month.</p>';
  const total = C.sum(rows,r=>r.v);
  return rows.map(r => `<div style="margin-bottom:8px"><div style="display:flex;justify-content:space-between"><span>${esc(r.name)}</span><span>${money(r.v)} <span class="mute">${Math.round(r.v*100/total)}%</span></span></div><div class="bar"><i style="width:${r.v*100/rows[0].v}%;background:var(--s1)"></i></div></div>`).join('');
}

/* ---------- views ---------- */
let route = 'dashboard', ui = { chart:'compare', earn:'period', month:'', report:'week', offset:0, cmpA:'', cmpB:'', calc:{}, afford:null };
const TABS = [['dashboard','Dashboard','🏠'],['hours','Work Hours','⏱️'],['paychecks','Paychecks','💵'],['budget','Budget','📊'],['savings','Savings','🎯']];
const MORE = [['bills','Bills'],['history','Financial history'],['report','Weekly & monthly reports'],['calculator','Paycheck calculator'],['afford','Can I afford it?'],['settings','Settings, backup & privacy']];
const stat = (label, value, sub='') => `<div class="card stat"><span class="mute">${label}</span><b>${value}</b>${sub?`<span class="mute">${sub}</span>`:''}</div>`;
const line = (a, b, act='', id='') => `<div class="row ${act?'tap':''}" ${act?`data-act="${act}" data-id="${esc(id)}" role="button" tabindex="0"`:''}><div>${a}</div><div class="r">${b}</div></div>`;
const seg = (key, opts) => `<div class="seg">${opts.map(([v,t])=>`<button class="${ui[key]===v?'on':''}" data-act="seg" data-key="${key}" data-id="${v}">${t}</button>`).join('')}</div>`;
const card = (title, body) => `<div class="card">${title?`<h2>${title}</h2>`:''}${body}</div>`;
const btn = (act, text, cls='', id='') => `<button class="${cls}" data-act="${act}" data-id="${esc(id)}">${text}</button>`;
const goalCard = (g, buttons) => { const i = C.goalInfo(S,g,today()); return `<div class="card"><div class="row" style="padding-top:0"><div><b>${esc(g.name)}</b> ${i.done?'<span class="tag ok">✓ Complete</span>':''}</div><div class="r">${g.target?i.pct+'%':'<span class="mute">No target yet</span>'}</div></div>
  <div class="bar"><i style="width:${i.pct}%"></i></div><div class="mute">${money(i.saved)} saved${g.target?` of ${money(g.target)} · ${money(i.remaining)} to go`:''}</div>
  ${buttons ? `<div class="mute">${g.per?money(g.per)+' per paycheck':'No per-paycheck amount set'}${i.eta?' · estimated finish '+dayY(i.eta):''}${g.targetDate?'<br>Target date '+dayY(g.targetDate):''}${i.needed?` · need ${money(i.needed)} per paycheck`:''}</div><div class="actions" style="margin:10px 0 0">${btn('transfer','Add / move money','primary',g.id)}${btn('goal','Edit','',g.id)}</div>` : ''}</div>`; };
const billRow = b => { const late = !b.paid && b.dueDate < today(), d = C.diffDays(today(), b.dueDate);
  return line(`<b>${esc(b.name)}</b><div class="mute ${late?'bad':!b.paid&&d<=3?'warn':''}">${b.paid?'Paid '+day(b.paidDate):(late?'⚠ Overdue · ':d===0?'Due today · ':d>0&&d<=3?`Due in ${d} day${d>1?'s':''} · `:'Due ')+day(b.dueDate)}</div>`,
  `${money(b.amount)}<br>${b.paid?btn('unpay','Undo','sm',b.id):btn('pay','Mark paid','sm',b.id)} ${btn('bill','Edit','sm',b.id)}`); };

const VIEWS = {
  dashboard() {
    const t = today(), m = C.monthOf(t), a = m+'-01', calc = C.computeShifts(S);
    const tot = C.totalsFor(S,a,m+'-31',calc), next = C.nextEstimate(S,t,calc), waiting = C.estimates(S,calc).filter(e=>e.payDate<t);
    const last = [...S.paychecks].sort(by('payDate',true))[0], bills = C.unpaidThrough(S, C.addDays(t,30)), months = lastMonths(6);
    const inc = months.map(x=>C.income(S,x+'-01',x+'-31')), exp = months.map(x=>C.spent(S,x+'-01',x+'-31'));
    const growth = months.map(x => C.totalSaved(S, x+'-31'));
    const charts = { compare:[{name:'Income',values:inc,color:'var(--s1)'},{name:'Expenses',values:exp,color:'var(--s2)'}], income:[{name:'Income',values:inc,color:'var(--s1)'}], expenses:[{name:'Expenses',values:exp,color:'var(--s2)'}] };
    const setup = !S.settings.anchor || !S.jobs.length;
    return (setup ? card('Welcome 👋', `<p>Add your job, pay schedule and starting balance so estimates are yours. Nothing is pre-filled with made-up money.</p>${btn('setup','Finish setup','primary')}`) : '') +
      (C.paydayDue(S,t) ? card('💵 Payday is here', `<p>Add your payslip numbers and split your pay.</p>${btn('payday','Record and split','primary')}`) : '') +
      `<div class="card hero"><span class="mute">Available balance</span><div class="big">${money(C.balance(S,t))}</div><span class="mute">${money(C.balance(S,t)-C.sum(bills,b=>b.amount))} after bills due in 30 days</span></div>
      <div class="actions">${btn('shift','+ Shift','primary')}${btn('expense','+ Expense','primary')}${btn('paycheck','+ Paycheck')}${btn('go','Can I afford it?','','afford')}</div>
      <div class="grid">${stat('Earned this month', money(C.income(S,a,m+'-31')), money(tot.gross)+' est. gross worked')}${stat('Hours this month', hrs(tot.min), tot.count+' shifts')}
      ${stat('Last paycheck', last?money(last.net):'—', last?day(last.payDate):'None recorded')}${stat('Next paycheck <span class="tag">Estimate</span>', next?money(next.net):'—', next?'Around '+day(next.payDate):S.settings.anchor?'Add shifts':'Set pay schedule')}
      ${stat('Spent this month', money(C.spent(S,a,m+'-31')))}${stat('Total saved', money(C.totalSaved(S)))}</div>
      ${waiting.length?card('Waiting for actual pay', waiting.slice(-3).map(e=>line(`Period ${day(e.start)} – ${day(e.end)}<div class="mute">Estimate, not counted as income</div>`, `${money(e.net)}<br>${btn('record','Record','sm',e.start)}`)).join('')):''}
      ${card('Upcoming bills', (bills.length?bills.slice(0,5).map(billRow).join(''):'<p class="mute">Nothing due in the next 30 days.</p>')+btn('go','All bills','sm','bills'))}
      <h3>Savings goals</h3>${S.goals.map(g=>goalCard(g)).join('') || card('','<p class="mute">No goals yet.</p>')}
      ${card('Income vs expenses', seg('chart',[['compare','Both'],['income','Income'],['expenses','Expenses']]) + chart(months.map(mLabel), charts[ui.chart]))}
      ${card('Savings growth', chart(months.map(mLabel), [{name:'Total saved',values:growth,color:'var(--s1)'}], 'line'))}
      ${card('Spending by category · '+mLabel(m), catBars(m))}`;
  },
  hours() {
    const t = today(), calc = C.computeShifts(S), wk = C.weekStartOf(S,t), per = C.periodFor(S,t);
    const w = C.totalsFor(S,wk,C.addDays(wk,6),calc), p = per && C.totalsFor(S,per.start,per.end,calc), all = C.totalsFor(S,'0000-00-00','9999-99-99',calc);
    const list = [...S.shifts].sort(by('date',true));
    const groups = {}; list.forEach(s => (groups[C.weekStartOf(S,s.date)] ||= []).push(s));
    return `<div class="actions">${btn('shift','+ Add shift','primary')}${btn('job','+ Add job')}</div>
      <div class="grid">${stat('This week', hrs(w.min), money(w.gross)+' est.')}${stat('This pay period', p?hrs(p.min):'—', p?money(p.gross)+' est. · '+day(per.start)+'–'+day(per.end):'Set pay schedule')}${stat('All-time hours', hrs(all.min))}${stat('All-time gross', money(all.gross), 'before deductions, est.')}</div>
      ${S.jobs.length?card('Jobs', S.jobs.map(j=>line(esc(j.name), money(j.rate)+'/h', 'job', j.id)).join('')):''}
      ${Object.entries(groups).map(([k,g]) => { const min = C.sum(g,s=>calc[s.id].min), pay = C.sum(g,s=>calc[s.id].pay);
        return `<h3>Week of ${day(k)} · ${hrs(min)} · ${money(pay)}</h3>` + card('', g.map(s => { const c = calc[s.id]; return line(`<b>${day(s.date,{weekday:'short'})}</b> · ${esc(jobName(s.jobId))}<div class="mute">${s.in?`${s.in}–${s.out}${s.breakMin?` · ${s.breakMin}m break`:''}`:'Hours entered'} · ${money(s.rate)}/h${c.otMin?' · OT '+hrs(c.otMin):''}</div>`, `<b>${money(c.pay)}</b><div class="mute">${hrs(c.min)}</div>`, 'shift', s.id); }).join('')); }).join('') || card('','<p class="mute">No shifts yet. Tap “Add shift” after you work.</p>')}`;
  },
  paychecks() {
    const calc = C.computeShifts(S), est = C.estimates(S,calc).reverse(), pays = [...S.paychecks].sort(by('payDate',true));
    const key = d => ui.earn==='week' ? C.weekStartOf(S,d) : ui.earn==='period' ? (C.periodFor(S,d)||{start:C.weekStartOf(S,d)}).start : ui.earn==='month' ? d.slice(0,7) : d.slice(0,4);
    const rows = {}; const row = k => rows[k] ||= { min:0, gross:0, actual:0 };
    S.shifts.forEach(s => { const r = row(key(s.date)); r.min += calc[s.id].min; r.gross += calc[s.id].pay; });
    // Actual pay is grouped by deposit date, except per pay period where it follows the period worked.
    S.paychecks.forEach(p => row(key(ui.earn==='period' ? p.periodStart : p.payDate)).actual += p.net);
    const label = k => ui.earn==='month' ? monthName(k) : ui.earn==='year' ? k : ui.earn==='period' ? `${day(k)} – ${day(C.addDays(k,13))}` : 'Week of '+day(k);
    return `<div class="actions">${btn('paycheck','+ Record paycheck','primary')}${btn('go','Calculator','','calculator')}${btn('income','+ Other income')}${btn('template','+ Allocation template')}</div>
      <h3>Upcoming <span class="tag">Estimates</span></h3>${card('', est.map(e=>line(`Payday ${dayY(e.payDate)}<div class="mute">${day(e.start)}–${day(e.end)} · ${hrs(e.regMin)} regular${e.otMin?' + '+hrs(e.otMin)+' OT':''}<br>Gross ${money(e.gross)} − est. deductions ${money(e.ded)}</div>`, `<b>${money(e.net)}</b><br>${e.payDate<=today()?btn('record','Record actual','sm',e.start):''}`)).join('') || `<p class="mute">${S.settings.anchor?'Add shifts to see estimates.':'Set your pay schedule in Settings to see estimates.'}</p>`)}
      <h3>Actual paychecks <span class="tag ok">Deposited</span></h3>${pays.map(p => { const a = C.allocate(p.alloc||[],p.net); return card('', line(`<b>${dayY(p.payDate)}</b><div class="mute">Period ${day(p.periodStart)}–${day(p.periodEnd)}${p.jobId?' · '+esc(jobName(p.jobId)):''}<br>${p.regHours} regular h · ${p.otHours} OT h<br>Gross ${money(p.gross)} · deductions ${money(p.ded)}</div>`, `<b>${money(p.net)}</b><div class="mute">take-home</div>`) + a.rows.map(r=>line(esc(targetName(r.target)), money(r.cents))).join('') + line('Unallocated', `<b>${money(a.left)}</b>`) + `<div class="actions" style="margin:8px 0 0">${btn('alloc','Allocate','primary',p.id)}${btn('paycheck','Edit','',p.id)}</div>`); }).join('') || card('','<p class="mute">No paychecks recorded yet.</p>')}
      ${S.templates.length?card('Allocation templates', S.templates.map(t=>line(esc(t.name), t.items.length+' categories ›', 'template', t.id)).join('')):''}
      ${S.incomes.length?card('Other income', [...S.incomes].sort(by('date',true)).map(i=>line(`${esc(i.note||'Income')}<div class="mute">${dayY(i.date)}</div>`, money(i.amount), 'income', i.id)).join('')):''}
      <h3>Earnings</h3>${seg('earn',[['week','Week'],['period','2 weeks'],['month','Month'],['year','Year']])}
      ${card('', `<table><tr><th>${ui.earn==='period'?'Period':ui.earn}</th><th>Hours</th><th>Est. gross</th><th>Actual net</th></tr>${Object.keys(rows).sort().reverse().map(k=>`<tr><td>${label(k)}</td><td>${(rows[k].min/60).toFixed(1)}</td><td>${money(rows[k].gross)}</td><td>${money(rows[k].actual)}</td></tr>`).join('')}</table>`)}`;
  },
  budget() {
    const m = ui.month || C.monthOf(today()), b = C.budget(S,m);
    const list = S.expenses.filter(e=>C.monthOf(e.date)===m).sort(by('date',true));
    return `<label>Month<input type="month" data-change="month" value="${m}"></label>
      <div class="grid">${stat('Income received', money(b.income))}${stat('Planned', money(b.planned), b.income?money(b.income-b.planned)+' unplanned':'')}${stat('Spent + saved', money(b.actual))}${stat('Budget left', b.planned?money(b.planned-b.actual):'—', b.planned?'':'Tap a category to plan it')}</div>
      <div class="actions">${btn('expense','+ Expense','primary')}${btn('category','+ Category')}</div>
      ${card('Categories', b.rows.map(r => { const over = !r.goalId && r.actual > r.planned && r.planned > 0, unset = !r.planned; return `<div class="row tap" data-act="category" data-id="${esc(r.id)}" role="button" tabindex="0" style="display:block"><div style="display:flex;justify-content:space-between"><b>${esc(r.name)}</b><span class="${over?'bad':''}">${unset?'<span class="mute">No budget set</span>':over?'⚠ Over '+money(-r.remaining):money(r.remaining)+' left'}</span></div>
        <div class="bar ${over?'over':''}"><i style="width:${r.planned?Math.min(100,r.actual*100/r.planned):0}%"></i></div>
        <div class="mute">${r.goalId?'Saved':'Spent'} ${money(r.actual)} ${unset?'':'of '+money(r.planned)} · ${r.pctIncome===null?'— ':Math.round(r.pctIncome)+'% '}of income${r.aside&&!r.goalId?` · ${money(r.aside)} set aside from pay`:''}</div></div>`; }).join(''))}
      ${card('Expenses', list.map(e=>line(`${esc(e.note||catName(e.categoryId))}<div class="mute">${day(e.date)} · ${esc(catName(e.categoryId))}${e.fromGoalId?' · from savings':''}</div>`, money(e.amount), 'expense', e.id)).join('') || '<p class="mute">No expenses this month.</p>')}`;
  },
  savings() {
    const tx = [...S.goalTx].sort(by('date',true)).slice(0,30);
    return `<div class="card hero"><span class="mute">Total saved</span><div class="big">${money(C.totalSaved(S))}</div></div><div class="actions">${btn('goal','+ New goal','primary')}</div>
      ${S.goals.map(g=>goalCard(g,true)).join('')}
      ${tx.length?card('Recent savings activity', tx.map(t=>line(`${esc((S.goals.find(g=>g.id===t.goalId)||{}).name)}<div class="mute">${dayY(t.date)}${t.paycheckId?' · from paycheck':t.expenseId?' · spent':''}</div>`, `${money(t.amount)} ${!t.paycheckId&&!t.expenseId?btn('untx','Undo','sm',t.id):''}`)).join('')):''}`;
  },
  bills() {
    const open = S.bills.filter(b=>!b.paid).sort(by('dueDate')), paid = S.bills.filter(b=>b.paid).sort(by('paidDate',true)).slice(0,30);
    return `<div class="actions">${btn('bill','+ Add bill','primary')}${btn('ics','Add to iPhone Calendar')}</div>
      ${card('Unpaid', open.map(billRow).join('') || '<p class="mute">No unpaid bills.</p>')}${paid.length?card('Paid', paid.map(billRow).join('')):''}
      <p class="mute">For alerts while the app is closed, use “Add to iPhone Calendar” and import the file. Bills are only marked paid when you confirm.</p>`;
  },
  history() {
    const t = today(), ranges = [['Last 30 days',C.addDays(t,-29)],['Last 6 months',C.addDays(C.addMonths(t,-6),1)],['This year',t.slice(0,4)+'-01-01']], calc = C.computeShifts(S);
    const months = lastMonths(12), data = months.map(m=>({ m, inc:C.income(S,m+'-01',m+'-31'), exp:C.spent(S,m+'-01',m+'-31'), sav:C.savedNet(S,m+'-01',m+'-31'), min:C.totalsFor(S,m+'-01',m+'-31',calc).min }));
    ui.cmpA ||= months[10]; ui.cmpB ||= months[11];
    const A = data.find(d=>d.m===ui.cmpA)||data[10], B = data.find(d=>d.m===ui.cmpB)||data[11];
    const opts = data.map(d=>[d.m, monthName(d.m)]);
    const per = C.sum(S.goals.filter(g=>!C.goalInfo(S,g,t).done), g=>g.per), now = C.totalSaved(S), six = months.slice(-6);
    const picker = (key,label,val) => `<label>${label}<select data-change="${key}">${opts.map(([v,n])=>`<option value="${v}" ${v===val?'selected':''}>${n}</option>`).join('')}</select></label>`;
    return card('Totals', `<table><tr><th></th><th>Take-home</th><th>Hours</th></tr>${ranges.map(([n,a])=>`<tr><td>${n}</td><td>${money(C.income(S,a,t))}</td><td>${hrs(C.totalsFor(S,a,t,calc).min)}</td></tr>`).join('')}</table><p class="mute">All hours recorded: ${hrs(C.totalsFor(S,'0000-00-00','9999-99-99',calc).min)}</p>`) +
      card('Income vs expenses', chart(six.map(mLabel), [{name:'Income',values:data.slice(-6).map(d=>d.inc),color:'var(--s1)'},{name:'Expenses',values:data.slice(-6).map(d=>d.exp),color:'var(--s2)'}])) +
      card('Savings growth', chart(six.map(mLabel), [{name:'Total saved',values:six.map(m=>C.totalSaved(S,m+'-31')),color:'var(--s1)'}], 'line')) +
      card('Month by month', `<table><tr><th>Month</th><th>Income</th><th>Spent</th><th>Saved</th></tr>${[...data].reverse().map(d=>`<tr><td>${monthName(d.m,{month:'short',year:'2-digit',day:undefined})}</td><td>${money(d.inc)}</td><td>${money(d.exp)}</td><td>${money(d.sav)}</td></tr>`).join('')}</table>`) +
      card('Compare months', `<div class="two">${picker('cmpA','First',A.m)}${picker('cmpB','Second',B.m)}</div><table><tr><th></th><th>${mLabel(A.m)}</th><th>${mLabel(B.m)}</th><th>Change</th></tr>${[['Income','inc'],['Spent','exp'],['Saved','sav']].map(([n,k])=>`<tr><td>${n}</td><td>${money(A[k])}</td><td>${money(B[k])}</td><td>${B[k]>=A[k]?'+':''}${money(B[k]-A[k])}</td></tr>`).join('')}<tr><td>Hours</td><td>${hrs(A.min)}</td><td>${hrs(B.min)}</td><td>${B.min>=A.min?'+':''}${hrs(B.min-A.min)}</td></tr></table>`) +
      card('If you keep saving <span class="tag">Projection</span>', per ? `<p class="mute">${money(per)} per paycheck from your unfinished goals, 26 paychecks a year, no interest, no withdrawals.</p>` + [['3 months',6],['6 months',13],['1 year',26],['2 years',52]].map(([n,k])=>line(n, `${money(now+per*k)}<div class="mute">+${money(per*k)}</div>`)).join('') : '<p class="mute">Set a per-paycheck amount on a savings goal to see this.</p>');
  },
  report() {
    const t = today(), week = ui.report==='week';
    const start = week ? C.addDays(C.weekStartOf(S,t), 7*ui.offset) : C.monthOf(C.addMonths(t.slice(0,8)+'01', ui.offset))+'-01';
    const end = week ? C.addDays(start,6) : C.addDays(C.addMonths(start,1),-1);
    const calc = C.computeShifts(S), h = C.totalsFor(S,start,end,calc), got = C.income(S,start,end), out = C.spent(S,start,end), sv = C.savedNet(S,start,end), asOf = end<t?end:t;
    return seg('report',[['week','Weekly'],['month','Monthly']]) +
      `<div class="actions">${btn('prev','‹ Earlier')}${btn('next','Later ›')}</div><h2>${week?`${day(start)} – ${dayY(end)}`:monthName(start.slice(0,7))}</h2>` +
      card('', `<p>You worked <b>${hrs(h.min)}</b>, worth about <b>${money(h.gross)}</b> before deductions. You received <b>${money(got)}</b>, spent <b>${money(out)}</b> and ${sv<0?'used':'saved'} <b>${money(Math.abs(sv))}</b>${sv<0?' from savings':''}.</p>`) +
      card('', line('Hours worked',hrs(h.min)) + line('Estimated earnings (gross)',money(h.gross)) + line('Actual money received',money(got)) + line('Money spent',money(out)) + line('Money saved (net)',money(sv)) + line('Available money at '+day(asOf),money(C.balance(S,asOf)))) +
      card('Goal progress', S.goals.map(g => { const i = C.goalInfo(S,g,t), added = C.sum(S.goalTx.filter(x=>x.goalId===g.id&&C.between(x.date,start,end)),x=>x.amount); return line(`${esc(g.name)}<div class="bar"><i style="width:${i.pct}%"></i></div>`, `${g.target?i.pct+'%':money(i.saved)}<div class="mute">${added>=0?'+':''}${money(added)}</div>`); }).join('')) +
      (week?'':card('Spending by category', catBars(start.slice(0,7))));
  },
  calculator() {
    const c = ui.calc, j = S.jobs[0];
    const v = { hours1: c.hours1 ?? '', hours2: c.hours2 ?? '', rate: c.rate ?? dollars(j?j.rate:0), pct: c.pct ?? (S.settings.dedPct||''), flat: c.flat ?? dollars(S.settings.dedFlat), tpl: c.tpl ?? (S.templates[0]||{}).id ?? '' };
    return card('<span class="tag">Estimate only</span>', `<form id="calcform"><div class="two">${num('hours1','Hours, week 1',v.hours1)}${num('hours2','Hours, week 2',v.hours2)}</div>${num('rate','Hourly rate ($)',v.rate)}<div class="two">${num('pct','Deductions (%)',v.pct)}${num('flat','Fixed deductions ($)',v.flat)}</div>${select('tpl','Suggested allocation from',[['','My goals’ per-paycheck amounts'],...S.templates.map(t=>[t.id,t.name])],v.tpl)}</form><p class="mute">Overtime is figured separately for each week. Record the actual paycheck when it arrives.</p>`) + '<div id="calcout"></div>';
  },
  afford() {
    const q = ui.afford; let res = '';
    if (q) {
      const r = C.afford(S, q.price, q.cat, today());
      const [cls,msg] = { yes:['good','✅ Yes — you can afford it'], tight:['warn','⚠️ You have the cash, but it breaks your budget'], risk:['bad','⚠️ Risky — upcoming bills would be short'], no:['bad','⛔ Not from your available balance'] }[r.verdict];
      res = card('', `<h2 class="${cls}">${msg}</h2>` + line(esc(q.item||'Purchase'), money(q.price)) + line('Available balance now', money(r.bal)) + line('Left after buying', money(r.afterBuy)) + line(`Bills due in 30 days (${r.bills.length})`, '−'+money(r.billTotal)) + line('Left after bills', `<b class="${r.afterBills<0?'bad':''}">${money(r.afterBills)}</b>`) + line('Total savings (untouched)', money(r.saved)) +
        (r.catLeft!==null?line(`${esc(catName(q.cat))} budget after`, `<span class="${r.catLeft<0?'bad':''}">${money(r.catLeft)}</span>`):'') + (r.hasBudget?line('Whole monthly budget after', money(r.budgetLeft-q.price)):'') +
        `<p>${r.shortfall ? (r.shortfall > r.saved ? `You would be ${money(r.shortfall)} short, more than your savings could cover.` : `To cover it and your bills you would need ${money(r.shortfall)} from savings, which would set your goals back.`) : 'Your savings goals are not touched.'} ${r.recoverPaychecks?`The price equals ${r.recoverPaychecks} paycheck(s) of your planned savings.`:''}</p>
        <p class="mute">Based only on what you have entered. Future pay is not counted.</p>${btn('bought','I bought it — record expense','primary')}`);
    }
    return card('', `<form id="affordform">${field('item','What are you thinking of buying?',q?q.item:'')}${num('price','Price including tax ($)',q?dollars(q.price):'')}${select('cat','Budget category',[['','Not sure'],...spendCats().map(c=>[c.id,c.name])],q?q.cat:'')}<button class="primary" type="submit">Check</button><p class="err"></p></form>`) + res;
  },
  settings() {
    const s = S.settings, last = s.lastBackup;
    return card('Pay & app', `<div class="actions">${btn('setup','Pay schedule, deductions, theme','primary')}</div>`) +
      card('Backup & export', `<p class="mute">Last backup: ${last?dayY(last):'never'}. Data lives only on this device, so back up regularly and save the file to iCloud Drive.</p><div class="actions">${btn('backup','Back up all data','primary')}${btn('restore','Restore backup')}${btn('csv','Export history (CSV)')}</div><input type="file" id="file" accept=".json,application/json" hidden><p class="mute">Backup and CSV files are not encrypted. Keep them private.</p>`) +
      card('Privacy', `<p class="mute">No account, bank connection, ads or tracking. Your entries are never sent anywhere.</p><div class="actions">${KEY?btn('passoff','Turn off passcode'):btn('passon','Set a passcode (encrypts data)','primary')}${KEY?btn('lock','Lock now'):''}${btn('notify', s.notify?'Turn off bill alerts':'Turn on bill alerts')}${btn('wipe','Erase all data','danger')}</div><p class="mute">Bill alerts appear when you open the app. For alerts when it is closed, use the Calendar export on the Bills page.</p>`);
  }
};
const AFTER = {
  calculator() {
    const f = $('#calcform');
    const run = () => {
      const v = Object.fromEntries(new FormData(f)); ui.calc = v;
      const rate = cents(v.rate||0), h = [Number(v.hours1)||0, Number(v.hours2)||0];
      if (!(rate>0) || h.some(x=>x<0||x>168)) { $('#calcout').innerHTML = card('', '<p class="mute">Enter hours and a rate.</p>'); return; }
      const lim = S.settings.otOn ? S.settings.otThreshold : Infinity;
      const reg = Math.round(C.sum(h,x=>Math.min(x,lim))*rate), ot = Math.round(C.sum(h,x=>Math.max(0,x-lim))*rate*S.settings.otMult), gross = reg+ot;
      const ded = C.deductions({ settings:{ dedPct:Number(v.pct)||0, dedFlat:cents(v.flat||0)||0 } }, gross), net = gross-ded;
      const tpl = S.templates.find(t=>t.id===v.tpl);
      const items = tpl ? tpl.items : S.goals.filter(g=>g.per&&!C.goalInfo(S,g,today()).done).map(g=>({target:'goal:'+g.id,mode:'amt',value:g.per}));
      const a = C.allocate(items, net);
      $('#calcout').innerHTML = card('Estimated paycheck', line('Regular earnings',money(reg)) + line('Overtime earnings',money(ot)) + line('Gross pay',money(gross)) + line('Estimated deductions','−'+money(ded)) + line('Estimated take-home',`<b>${money(net)}</b>`)) +
        card('Suggested allocation <span class="tag">Estimate</span>', a.over ? `<p class="bad">These amounts total ${money(a.total)}, more than the estimated take-home.</p>` : a.rows.length ? a.rows.map(r=>line(esc(targetName(r.target)),money(r.cents))).join('')+line('Unallocated',money(a.left)) : '<p class="mute">Save an allocation template, or set per-paycheck amounts on goals.</p>');
    };
    f.oninput = run; f.onsubmit = e => e.preventDefault(); run();
  },
  afford() {
    $('#affordform').onsubmit = e => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target)), price = cents(v.price);
      if (amountErr(price)) { e.target.querySelector('.err').textContent = 'Enter the price.'; return; }
      ui.afford = { item:v.item.trim(), price, cat:v.cat }; render(); };
  }
};

function render() {
  const dark = S.settings.theme === 'dark' || (S.settings.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('meta[name=theme-color]').content = dark ? '#0b111b' : '#f4f6f9';
  $('#title').textContent = (TABS.concat(MORE).find(t=>t[0]===route)||[])[1];
  $('#view').innerHTML = VIEWS[route]();
  $('#tabs').innerHTML = TABS.map(([r,n,i])=>`<button class="${r===route?'on':''}" data-act="go" data-id="${r}"><span aria-hidden="true">${i}</span>${n}</button>`).join('');
  if (AFTER[route]) AFTER[route]();
}

/* ---------- export ---------- */
async function deliver(name, text, type) {
  const file = new File([text], name, {type});
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({files:[file]})) {
    try { await navigator.share({files:[file]}); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href), 30000); return true;
}
function csv() {
  const calc = C.computeShifts(S), d = c => (c/100).toFixed(2);
  const q = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; return `"${s.replace(/"/g,'""')}"`; };
  const rows = [['Type','Date','Description','Hours','Gross','Deductions','Amount','Notes']];
  S.shifts.forEach(s=>rows.push(['Shift (estimate)',s.date,jobName(s.jobId),d(calc[s.id].min*100/60),d(calc[s.id].pay),'','',s.in?`${s.in}-${s.out}`:'']));
  S.paychecks.forEach(p=>rows.push(['Paycheck',p.payDate,`Period ${p.periodStart} to ${p.periodEnd}`,p.regHours+p.otHours,d(p.gross),d(p.ded),d(p.net),'']));
  S.incomes.forEach(i=>rows.push(['Other income',i.date,i.note,'','','',d(i.amount),'']));
  S.expenses.forEach(e=>rows.push(['Expense',e.date,catName(e.categoryId),'','','',d(e.amount),e.note]));
  S.goalTx.forEach(t=>rows.push(['Savings transfer',t.date,targetName('goal:'+t.goalId).slice(3),'','','',d(t.amount),'']));
  S.bills.forEach(b=>rows.push(['Bill',b.dueDate,b.name,'','','',d(b.amount),b.paid?'Paid '+b.paidDate:'Unpaid']));
  return '\ufeff' + rows.map(r=>r.map(q).join(',')).join('\r\n');
}
function ics() {
  const freq = { weekly:'FREQ=WEEKLY', biweekly:'FREQ=WEEKLY;INTERVAL=2', monthly:'FREQ=MONTHLY', yearly:'FREQ=YEARLY' };
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g,'');
  const text = s => s.replace(/[\\;,]/g,'\\$&').replace(/\r?\n/g,' ');
  const events = S.bills.filter(b=>!b.paid).map(b => {
    let rule = freq[b.recurring];
    if (b.recurring==='monthly' && b.day>28) rule += `;BYMONTHDAY=${Array.from({length:b.day-27},(_,i)=>28+i)};BYSETPOS=-1`;
    return ['BEGIN:VEVENT',`UID:${b.id}@payday-ledger`,`DTSTAMP:${stamp}`,`DTSTART;VALUE=DATE:${b.dueDate.replace(/-/g,'')}`,rule?'RRULE:'+rule:'',`SUMMARY:${text('Bill due: '+b.name+' '+money(b.amount))}`,'BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:Bill due tomorrow','TRIGGER:-PT15H','END:VALARM','END:VEVENT'].filter(Boolean).join('\r\n'); });
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Payday Ledger//EN',...events,'END:VCALENDAR'].join('\r\n');
}
async function notifyBills() {
  if (!S.settings.notify || !('Notification' in window) || Notification.permission !== 'granted' || S.settings.lastNotified === today()) return;
  const due = C.unpaidThrough(S, C.addDays(today(),3)); if (!due.length) return;
  try { const reg = await navigator.serviceWorker.ready; await reg.showNotification('Bills due soon', { body: due.map(b=>`${b.name}: ${money(b.amount)} (${day(b.dueDate)})`).join('\n'), icon:'icon-192.png' }); S.settings.lastNotified = today(); save(); } catch {}
}

/* ---------- passcode ---------- */
function lockScreen(enc) {
  const el = $('#lock'); el.hidden = false; close();
  $('#view').innerHTML = ''; $('#tabs').innerHTML = ''; locked = true; S = C.blankState(); KEY = null;
  el.innerHTML = `<form class="card" style="width:100%;max-width:340px"><h2>🔒 Payday Ledger</h2>${field('pass','Passcode','','password','autocomplete="current-password"')}<p class="err"></p><button class="primary" type="submit">Unlock</button> <button type="button" class="danger sm" id="forgot">Forgot?</button></form>`;
  const f = el.querySelector('form');
  f.onsubmit = async e => { e.preventDefault(); try {
      const salt = unb64(enc.salt), key = await deriveKey(f.pass.value, salt);
      const plain = await crypto.subtle.decrypt({name:'AES-GCM', iv:unb64(enc.iv)}, key, unb64(enc.data));
      S = normalize(JSON.parse(new TextDecoder().decode(plain))); KEY = key; SALT = salt; locked = false; el.hidden = true; el.innerHTML=''; render(); notifyBills(); paydayCheck();
    } catch { f.querySelector('.err').textContent = 'Wrong passcode.'; } };
  $('#forgot').onclick = () => { if (confirm('A forgotten passcode cannot be recovered. Erase all data on this device? You can then restore a backup file.')) { S = C.blankState(); locked = false; el.hidden = true; save(); render(); } };
}
async function lockNow() { await saveChain; const raw = await readRaw(); if (raw && raw.enc) lockScreen(raw.enc); }

/* ---------- events ---------- */
const ACT = {
  menu: () => sheet('More', MORE.map(([r,n])=>`<button data-act="go" data-id="${r}" style="width:100%;margin-bottom:8px;text-align:left">${n}</button>`).join('')),
  close, go: id => { close(); route = id; ui.offset = 0; render(); scrollTo(0,0); },
  seg: (id, el) => { ui[el.dataset.key] = id; if (el.dataset.key==='report') ui.offset = 0; render(); },
  prev: () => { ui.offset--; render(); }, next: () => { if (ui.offset < 0) ui.offset++; render(); },
  shift: shiftForm, job: id => jobForm(id||null), paycheck: id => paycheckForm(id), record: start => paycheckForm('', C.estimates(S).find(e=>e.start===start)),
  alloc: id => allocForm(id), template: id => allocForm(null, id), expense: id => expenseForm(id), income: incomeForm, category: categoryForm,
  goal: goalForm, transfer: transferForm, bill: billForm, pay: payForm, setup: () => settingsForm(!S.settings.anchor),
  payday: paydayForm,
  skipPay: start => { S.settings.skipPayday = start; done('Skipped'); },
  unpay: id => { if (confirm('Mark as unpaid and remove the recorded payment?')) { C.unpayBill(S,id); commit('Marked unpaid'); } },
  untx: id => { const t = S.goalTx.find(x=>x.id===id), g = S.goals.find(x=>x.id===t.goalId);
    if (C.goalSaved(S,g) - t.amount < 0) return alert('Undo later withdrawals first.'); if (confirm('Undo this transfer?')) { S.goalTx = S.goalTx.filter(x=>x.id!==id); commit('Undone'); } },
  bought: () => { const q = ui.afford; expenseForm(null, { amount:q.price, note:q.item, ...(q.cat?{categoryId:q.cat}:{}) }); },
  backup: async () => { if (await deliver(`payday-ledger-backup-${today()}.json`, JSON.stringify({app:'payday-ledger',exported:new Date().toISOString(),data:S}), 'application/json')) { S.settings.lastBackup = today(); commit('Backup created'); } },
  restore: () => { const i = $('#file'); i.value=''; i.onchange = async () => { try { const file = i.files[0]; if (!file) return; const next = normalize(JSON.parse(await file.text()).data);
      if (confirm(`Replace everything on this device with this backup (${next.shifts.length} shifts, ${next.paychecks.length} paychecks, ${next.expenses.length} expenses)?`)) { S = next; commit('Backup restored'); } } catch (e) { alert('Could not restore: ' + e.message); } }; i.click(); },
  csv: () => deliver(`payday-ledger-history-${today()}.csv`, csv(), 'text/csv'),
  ics: () => S.bills.some(b=>!b.paid) ? deliver('bills.ics', ics(), 'text/calendar') : toast('No unpaid bills'),
  passon: () => form('Set a passcode', `<p class="mute">Encrypts your data on this device. If you forget it, the data cannot be recovered.</p>${field('a','Passcode (6+ characters)','','password','autocomplete="new-password"')}${field('b','Repeat it','','password','autocomplete="new-password"')}`,
    v => { if (v.a.length < 6) return 'Use at least 6 characters.'; if (v.a !== v.b) return 'They do not match.';
      const salt = crypto.getRandomValues(new Uint8Array(16)); deriveKey(v.a, salt).then(k => { KEY = k; SALT = salt; done('Passcode on'); }); }),
  passoff: () => { if (confirm('Remove the passcode and store data unencrypted?')) { KEY = SALT = null; commit('Passcode off'); } },
  lock: lockNow,
  notify: async () => { if (S.settings.notify) { S.settings.notify = false; return commit('Alerts off'); }
    if (!('Notification' in window)) return alert('Not supported here. On iPhone, add the app to your Home Screen first (iOS 16.4 or later), or use the Calendar export.');
    if (await Notification.requestPermission() === 'granted') { S.settings.notify = true; commit('Alerts on'); notifyBills(); } else alert('Notifications were not allowed.'); },
  wipe: () => { if (confirm('Erase ALL data on this device?') && confirm('This cannot be undone. Erase now?')) { S = C.blankState(); KEY = SALT = null; commit('All data erased'); } }
};
document.addEventListener('click', e => {
  const tip = e.target.closest('[data-tip]');
  if (tip) { const r = tip.closest('svg').nextElementSibling; r.textContent = tip.dataset.tip; return; }
  const el = e.target.closest('[data-act]');
  if (locked) return;
  if (el) return ACT[el.dataset.act](el.dataset.id, el);
  if (e.target.id === 'sheet') close();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); if (e.key === 'Enter' && e.target.matches('.row[data-act]')) e.target.click(); });
document.addEventListener('change', e => { const k = e.target.dataset.change; if (k && e.target.value) { ui[k] = e.target.value; render(); } });
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (KEY && Date.now() - hiddenAt > 60000) lockNow();
  else if ($('#lock').hidden && $('#sheet').hidden) { render(); notifyBills(); paydayCheck(); }
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if ($('#lock').hidden) render(); });

(async function start() {
  DB = await openDB();
  try {
    const raw = await readRaw();
    if (raw && raw.enc) { render(); lockScreen(raw.enc); }
    else { if (raw && raw.plain) S = normalize(JSON.parse(raw.plain)); locked = false; render(); notifyBills(); paydayCheck(); }
  } catch (e) {
    // Never overwrite data we could not read.
    $('#view').innerHTML = `<div class="card"><h2>Couldn't open your data</h2><p>${esc(e.message)}</p><p>Nothing was changed. Close the app and try again.</p></div>`;
    return;
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(()=>{});
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(()=>{});
})();
