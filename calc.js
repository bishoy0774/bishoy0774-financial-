/* Pure money/time calculations. Money is integer cents, dates are "YYYY-MM-DD". */
(function (root) {
'use strict';
const DAY = 864e5;
const toT = s => { const [y,m,d] = s.split('-').map(Number); return Date.UTC(y, m-1, d); };
const toS = t => new Date(t).toISOString().slice(0,10);
const addDays = (s,n) => toS(toT(s) + n*DAY);
const diffDays = (a,b) => Math.round((toT(b) - toT(a)) / DAY);
const monthOf = s => s.slice(0,7);
const addMonths = (s, n, anchorDay) => {
  const [y,m,d] = s.split('-').map(Number);
  const first = new Date(Date.UTC(y, m-1+n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth()+1, 0)).getUTCDate();
  first.setUTCDate(Math.min(anchorDay || d, last));
  return toS(first.getTime());
};
const sum = (a, f) => a.reduce((t,x) => t + f(x), 0);
const between = (d,a,b) => d >= a && d <= b;

function blankState() {
  const cat = (id,name,goalId) => ({ id, name, planned: 0, goalId: goalId || '' });
  const goal = (id,name) => ({ id, name, target: 0, start: 0, targetDate: '', per: 0 });
  return {
    v: 1,
    settings: { theme:'auto', anchor:'', payDelay:5, otOn:true, otThreshold:40, otMult:1.5,
      dedPct:0, dedFlat:0, startBalance:0, startDate:'', notify:false, lastBackup:'', lastNotified:'' },
    jobs: [], shifts: [], paychecks: [], incomes: [], expenses: [],
    categories: [ cat('c-food','Food'), cat('c-save','Savings','g-general'), cat('c-car','Car payment'),
      cat('c-ins','Car insurance'), cat('c-gas','Gas'), cat('c-subs','Subscriptions'), cat('c-shop','Shopping'),
      cat('c-fun','Entertainment'), cat('c-give','Church / donations'), cat('c-emer','Emergency fund','g-emergency'),
      cat('c-college','College savings','g-college'), cat('c-spend','Spending money'), cat('c-other','Other expenses') ],
    goals: [ goal('g-general','General savings'), goal('g-emergency','Emergency fund'), goal('g-college','College savings') ],
    goalTx: [], bills: [], templates: []
  };
}

/* ---------- shifts ---------- */
function shiftMinutes(s) {
  if (s.in && s.out) {
    const m = t => { const [h,n] = t.split(':').map(Number); return h*60+n; };
    let span = m(s.out) - m(s.in);
    if (span < 0) span += 1440;               // overnight shift
    return Math.max(0, span - (s.breakMin || 0));
  }
  return Math.max(0, Math.round((s.hours || 0) * 60));
}
function weekStartOf(state, date) {
  const anchor = state.settings.anchor || '2023-01-01'; // a Sunday
  return addDays(anchor, Math.floor(diffDays(anchor, date) / 7) * 7);
}
/* Overtime is per job, per 7-day workweek, applied to hours in the order worked. */
function computeShifts(state) {
  const out = {}, used = {};
  const set = state.settings;
  const limit = set.otOn ? Math.round(set.otThreshold * 60) : Infinity;
  [...state.shifts].sort((a,b) => (a.date+(a.in||'')).localeCompare(b.date+(b.in||''))).forEach(s => {
    const key = s.jobId + '|' + weekStartOf(state, s.date);
    const min = shiftMinutes(s), before = used[key] || 0;
    const reg = Math.max(0, Math.min(min, limit - before)), ot = min - reg;
    used[key] = before + min;
    const regPay = Math.round(reg * s.rate / 60);
    const otPay = Math.round(ot * s.rate * set.otMult / 60);
    out[s.id] = { min, regMin: reg, otMin: ot, regPay, otPay, pay: regPay + otPay };
  });
  return out;
}
function totalsFor(state, from, to, calc, filter) {
  calc = calc || computeShifts(state);
  const list = state.shifts.filter(s => between(s.date, from, to) && (!filter || filter(s)));
  const f = k => sum(list, s => calc[s.id][k]);
  return { count: list.length, min: f('min'), regMin: f('regMin'), otMin: f('otMin'), regPay: f('regPay'), otPay: f('otPay'), gross: f('pay') };
}

/* ---------- pay periods ---------- */
function periodFor(state, date) {
  const { anchor, payDelay } = state.settings;
  if (!anchor) return null;
  const start = addDays(anchor, Math.floor(diffDays(anchor, date) / 14) * 14);
  const end = addDays(start, 13);
  return { start, end, payDate: addDays(end, payDelay) };
}
function deductions(state, gross) {
  if (gross <= 0) return 0;
  const s = state.settings;
  return Math.min(gross, Math.round(gross * s.dedPct / 100) + s.dedFlat);
}
const isPaid = (state, shift) => state.paychecks.some(p =>
  between(shift.date, p.periodStart, p.periodEnd) && (!p.jobId || p.jobId === shift.jobId));
/* Estimates only cover shifts that no actual paycheck covers. */
function estimates(state, calc) {
  calc = calc || computeShifts(state);
  const map = {};
  state.shifts.forEach(s => {
    const p = periodFor(state, s.date);
    if (!p || isPaid(state, s)) return;
    const e = map[p.start] || (map[p.start] = { ...p, min:0, regMin:0, otMin:0, gross:0 });
    const c = calc[s.id];
    e.min += c.min; e.regMin += c.regMin; e.otMin += c.otMin; e.gross += c.pay;
  });
  return Object.values(map).sort((a,b) => a.start.localeCompare(b.start)).map(e => {
    e.ded = deductions(state, e.gross); e.net = e.gross - e.ded; return e;
  });
}
/* The latest scheduled payday that has arrived and has no paycheck recorded yet. */
function paydayDue(state, today) {
  let p = periodFor(state, today);
  if (!p || !state.jobs.length) return null;
  while (p.payDate > today) p = periodFor(state, addDays(p.start, -1));
  if (p.payDate < (state.settings.startDate || '') || state.settings.skipPayday === p.start) return null;
  return state.paychecks.some(x => x.periodStart <= p.end && x.periodEnd >= p.start) ? null : p;
}
const nextEstimate = (state, today, calc) => estimates(state, calc).find(e => e.payDate >= today) || null;
/* The first n scheduled paydays strictly after today. */
function paydays(state, today, n) {
  let p = periodFor(state, today);
  if (!p) return Array.from({length:n}, (_,i) => addDays(today, 14*(i+1)));
  let d = p.payDate;
  while (d > today) d = addDays(d, -14);
  while (d <= today) d = addDays(d, 14);
  return Array.from({length:n}, (_,i) => addDays(d, 14*i));
}

/* ---------- money ---------- */
function balance(state, asOf) {
  const from = state.settings.startDate || '0000-00-00';
  const ok = d => between(d, from, asOf);
  return state.settings.startBalance
    + sum(state.paychecks.filter(p => ok(p.payDate)), p => p.net)
    + sum(state.incomes.filter(i => ok(i.date)), i => i.amount)
    - sum(state.expenses.filter(e => ok(e.date)), e => e.amount)
    - sum(state.goalTx.filter(t => ok(t.date)), t => t.amount);
}
const income = (state, a, b) => sum(state.paychecks.filter(p => between(p.payDate,a,b)), p => p.net)
  + sum(state.incomes.filter(i => between(i.date,a,b)), i => i.amount);
const spent = (state, a, b) => sum(state.expenses.filter(e => between(e.date,a,b)), e => e.amount);
const savedNet = (state, a, b) => sum(state.goalTx.filter(t => between(t.date,a,b)), t => t.amount);
const goalSaved = (state, g, asOf) => g.start + sum(state.goalTx.filter(t => t.goalId === g.id && (!asOf || t.date <= asOf)), t => t.amount);
const totalSaved = (state, asOf) => sum(state.goals, g => goalSaved(state, g, asOf));

function goalInfo(state, g, today) {
  const saved = goalSaved(state, g);
  const remaining = Math.max(0, g.target - saved);
  const pct = g.target > 0 ? Math.min(100, Math.floor(saved * 100 / g.target)) : 0;
  const done = g.target > 0 && saved >= g.target;
  let eta = '', needed = 0;
  if (!done && remaining > 0 && g.per > 0) {
    const n = Math.ceil(remaining / g.per);
    if (n <= 1300) eta = paydays(state, today, n)[n-1];
  }
  if (!done && remaining > 0 && g.targetDate > today) {
    const count = paydays(state, today, 1300).filter(d => d <= g.targetDate).length;
    needed = count ? Math.ceil(remaining / count) : remaining;
  }
  return { saved, remaining, pct, done, eta, needed };
}

function budget(state, month) {
  const a = month + '-01', b = month + '-31';
  const inc = income(state, a, b);
  const rows = state.categories.map(c => {
    const actual = c.goalId
      ? sum(state.goalTx.filter(t => t.goalId === c.goalId && t.amount > 0 && between(t.date,a,b)), t => t.amount)
      : sum(state.expenses.filter(e => e.categoryId === c.id && between(e.date,a,b)), e => e.amount);
    const target = c.goalId ? 'goal:' + c.goalId : 'cat:' + c.id;
    let aside = 0;
    state.paychecks.filter(p => between(p.payDate,a,b)).forEach(p => {
      allocate(p.alloc || [], p.net).rows.forEach(r => { if (r.target === target) aside += r.cents; });
    });
    return { ...c, actual, aside, remaining: c.planned - actual, pctIncome: inc > 0 ? actual * 100 / inc : null };
  });
  return { income: inc, rows, planned: sum(rows, r => r.planned), actual: sum(rows, r => r.actual) };
}

/* ---------- allocation ---------- */
function allocate(items, net) {
  const rows = items.map(i => ({ ...i, cents: i.mode === 'pct' ? Math.floor(net * i.value / 100 + 1e-7) : Math.round(i.value) }));
  const total = sum(rows, r => r.cents);
  return { rows, total, left: net - total, over: total > net || rows.some(r => r.cents < 0) };
}
/* Replace the savings transfers that belong to one paycheck (safe to re-run: no double count). */
function syncAllocation(state, pay, uid) {
  state.goalTx = state.goalTx.filter(t => t.paycheckId !== pay.id);
  allocate(pay.alloc || [], pay.net).rows.forEach(r => {
    const [kind,id] = r.target.split(':');
    if (kind === 'goal' && r.cents > 0 && state.goals.some(g => g.id === id))
      state.goalTx.push({ id: uid(), goalId: id, date: pay.payDate, amount: r.cents, paycheckId: pay.id });
  });
}

/* ---------- bills ---------- */
function nextDue(bill) {
  if (bill.recurring === 'weekly') return addDays(bill.dueDate, 7);
  if (bill.recurring === 'biweekly') return addDays(bill.dueDate, 14);
  if (bill.recurring === 'monthly') return addMonths(bill.dueDate, 1, bill.day);
  if (bill.recurring === 'yearly') return addMonths(bill.dueDate, 12, bill.day);
  return '';
}
function payBill(state, billId, date, amount, uid) {
  const bill = state.bills.find(x => x.id === billId);
  if (!bill || bill.paid) return;
  const expId = uid();
  state.expenses.push({ id: expId, date, amount, categoryId: bill.categoryId, note: bill.name, billId });
  Object.assign(bill, { paid: true, paidDate: date, expenseId: expId });
  const due = nextDue(bill);
  if (due && !state.bills.some(x => x.prevId === bill.id))
    state.bills.push({ id: uid(), name: bill.name, amount: bill.amount, dueDate: due, day: bill.day,
      categoryId: bill.categoryId, recurring: bill.recurring, paid: false, prevId: bill.id });
}
function unpayBill(state, billId) {
  const bill = state.bills.find(x => x.id === billId);
  if (!bill || !bill.paid) return;
  state.expenses = state.expenses.filter(e => e.id !== bill.expenseId);
  state.bills = state.bills.filter(x => !(x.prevId === bill.id && !x.paid));
  Object.assign(bill, { paid: false, paidDate: '', expenseId: '' });
}
const unpaidThrough = (state, to) => state.bills.filter(b => !b.paid && b.dueDate <= to).sort((a,b) => a.dueDate.localeCompare(b.dueDate));

/* ---------- can I afford it ---------- */
function afford(state, price, catId, today) {
  const bal = balance(state, today);
  const bills = unpaidThrough(state, addDays(today, 30));
  const billTotal = sum(bills, b => b.amount);
  const afterBuy = bal - price, afterBills = afterBuy - billTotal;
  const b = budget(state, monthOf(today));
  const row = b.rows.find(r => r.id === catId) || null;
  const spendRows = b.rows.filter(r => !r.goalId);
  const budgetLeft = sum(spendRows, r => r.planned) - sum(spendRows, r => r.actual);
  const hasBudget = spendRows.some(r => r.planned > 0);
  const perPay = sum(state.goals.filter(g => !goalInfo(state, g, today).done), g => g.per);
  const catLeft = row && row.planned > 0 ? row.remaining - price : null;
  const overBudget = (catLeft !== null && catLeft < 0) || (hasBudget && price > budgetLeft);
  const shortfall = Math.max(0, -afterBills);
  const verdict = afterBuy < 0 ? 'no' : afterBills < 0 ? 'risk' : overBudget ? 'tight' : 'yes';
  return { bal, bills, billTotal, afterBuy, afterBills, catLeft, budgetLeft, hasBudget, shortfall, verdict,
    saved: totalSaved(state), perPay, recoverPaychecks: perPay > 0 ? Math.ceil(price / perPay) : 0 };
}

const api = { toT, toS, addDays, addMonths, diffDays, monthOf, sum, between, blankState, shiftMinutes, weekStartOf,
  computeShifts, totalsFor, periodFor, deductions, isPaid, estimates, paydayDue, nextEstimate, paydays, balance, income, spent,
  savedNet, goalSaved, totalSaved, goalInfo, budget, allocate, syncAllocation, nextDue, payBill, unpayBill, unpaidThrough, afford };
if (typeof module !== 'undefined') module.exports = api; else root.Calc = api;
})(this);
