// ↓ Your Render backend URL (no trailing slash)
const BACKEND = 'https://coinfolio-api-oirs.onrender.com';
const API = location.hostname === 'localhost' ? 'http://localhost:4000' : BACKEND;

const $ = (id) => document.getElementById(id);
// sessionStorage: the password is forgotten when the tab closes
const store = {
  get: (k) => { try { return sessionStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { sessionStorage.setItem(k, v); } catch {} },
};
try { localStorage.removeItem('pass'); } catch {} // saved by older versions
let pass = store.get('pass'), days = 0, data, timer, run = 0, seen = 0;

const usd = (n) => (n == null ? '–' : (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const signed = (n) => (n > 0 ? '+' : '') + usd(n);
const pct = (n) => (n == null ? '–' : (n > 0 ? '+' : '') + (n * 100).toFixed(2) + '%');
const num = (n) => (n == null ? '–' : (+n).toLocaleString('en-US', { maximumSignificantDigits: 7 }));
const cls = (n) => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');
const when = (t) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const dayKey = (t) => new Date(t).toLocaleDateString('en-CA'); // local YYYY-MM-DD
const held = (ms) => (ms < 36e5 ? `${Math.max(1, Math.round(ms / 6e4))}m` : ms < 864e5 ? `${(ms / 36e5).toFixed(1)}h` : `${(ms / 864e5).toFixed(1)}d`);
const el = (tag, text = '', className = '') => { const e = document.createElement(tag); e.textContent = text; e.className = className; return e; };
const sum = (a) => a.reduce((s, x) => s + x, 0);

function table(id, head, rows, empty) {
  const tr = (cells, tag) => { const r = document.createElement('tr'); r.append(...cells.map((c) => (Array.isArray(c) ? el(tag, c[0], c[1]) : el(tag, c)))); return r; };
  const body = rows.map((r) => tr(r, 'td'));
  if (!rows.length) { const r = el('tr'), td = el('td', empty, 'empty'); td.colSpan = head.length; r.append(td); body.push(r); }
  $(id).replaceChildren(tr(head, 'th'), ...body);
}

const pairs = (id, list) => $(id).replaceChildren(...list.map(([label, value, tone]) => {
  const row = el('div'); row.append(el('dt', label), el('dd', value, tone || '')); return row;
}));

function bars(id, items, format = signed, className) {
  const max = Math.max(...items.map(([, v]) => Math.abs(v)), 0);
  $(id).replaceChildren(...(max ? items : []).map(([label, v]) => {
    const row = el('div'), track = el('span'), bar = el('i', '', className || cls(v));
    bar.style.width = `${(Math.abs(v) / max) * 100}%`;
    track.append(bar);
    row.append(el('span', label), track, el('span', format(v), className ? '' : cls(v)));
    return row;
  }));
  if (!max) $(id).append(el('p', 'No sells in this range yet.', 'muted'));
}

const svgEl = (tag, attrs, text) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
};

// Step chart over time. events: [{ time, add: [delta per series], label }], oldest first.
function chart(id, series, events, empty) {
  const svg = $(id), tip = svg.nextElementSibling;
  const W = svg.clientWidth || 600, H = 240, L = 62, R = 10, T = 10, B = 26;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  if (!events.length) { tip.hidden = true; return svg.replaceChildren(svgEl('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle' }, empty)); }
  const totals = series.map(() => 0);
  const points = events.map((e) => ({ ...e, totals: e.add.map((v, i) => (totals[i] += v)) }));
  const all = [0, ...points.flatMap((p) => p.totals)];
  let lo = Math.min(...all), hi = Math.max(...all);
  if (lo === hi) hi = lo + 1;
  const rough = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(rough));
  const step = mag * [1, 2, 5, 10].find((m) => m * mag >= rough);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const t0 = points[0].time, t1 = Math.max(Date.now(), t0 + 1);
  const x = (t) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
  const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const nodes = [];
  for (let v = lo; v <= hi + step / 2; v += step) {
    nodes.push(svgEl('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: Math.abs(v) < step / 2 ? 'zero' : 'grid' }),
      svgEl('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, usd(v).replace(/\.00$/, '')));
  }
  const ticks = W < 500 ? 3 : 6;
  for (let i = 0; i < ticks; i++) {
    const t = t0 + ((t1 - t0) * i) / (ticks - 1);
    nodes.push(svgEl('text', { x: x(t), y: H - 8, 'text-anchor': i === 0 ? 'start' : i === ticks - 1 ? 'end' : 'middle' },
      new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' })));
  }
  series.forEach((s, i) => nodes.push(svgEl('path', {
    class: `line ${s.cls}`,
    d: `M${x(t0)} ${y(0)}` + points.map((p) => `H${x(p.time)}V${y(p.totals[i])}`).join('') + `H${x(t1)}`,
  })));
  const cross = svgEl('line', { y1: T, y2: H - B, class: 'cross' });
  const dots = series.map((s) => svgEl('circle', { r: 4, class: s.cls }));
  svg.replaceChildren(...nodes, cross, ...dots);

  const show = (at) => {
    svg.at = at; // remembered so the 5-second refresh keeps the tooltip
    const visible = at != null;
    tip.hidden = !visible;
    for (const n of [cross, ...dots]) n.style.display = visible ? '' : 'none';
    if (!visible) return;
    let p = points[0]; // nearest event
    for (const q of points) if (Math.abs(x(q.time) - at) < Math.abs(x(p.time) - at)) p = q;
    cross.setAttribute('x1', x(p.time)); cross.setAttribute('x2', x(p.time));
    dots.forEach((d, i) => { d.setAttribute('cx', x(p.time)); d.setAttribute('cy', y(p.totals[i])); });
    tip.replaceChildren(el('strong', when(p.time)), el('div', p.label),
      ...series.map((s, i) => { const row = el('div', '', 'row'); row.append(el('span', s.name, s.cls), el('b', usd(p.totals[i]))); return row; }));
    tip.style.left = `${Math.max(0, Math.min(x(p.time) + 12, W - tip.offsetWidth))}px`;
  };
  svg.onpointermove = svg.onpointerdown = (e) => show(e.clientX - svg.getBoundingClientRect().left);
  svg.onpointerleave = (e) => { if (e.pointerType === 'mouse') show(null); };
  show(svg.at);
}

function drawCharts({ closed, deposits }) {
  const sale = (c) => `${c.asset} sold: ${signed(c.pnl)} (${pct(c.pct)})`;
  chart('curve', [{ name: 'Running total', cls: 'c-total' }],
    closed.map((c) => ({ time: c.time, add: [c.pnl], label: sale(c) })), 'No sells in this range yet');

  const since = days ? Date.now() - days * 864e5 : 0;
  const series = [{ name: 'Deposited', cls: 'c-dep' }, { name: 'Total won', cls: 'c-win' }, { name: 'Total lost', cls: 'c-loss' }];
  chart('flow', series, [
    ...deposits.list.filter((d) => d.time >= since).map((d) => ({ time: d.time, add: [d.usd, 0, 0], label: `${d.via}: ${num(d.amount)} ${d.asset} (${usd(d.usd)})` })),
    ...closed.map((c) => ({ time: c.time, add: [0, Math.max(c.pnl, 0), Math.max(-c.pnl, 0)], label: sale(c) })),
  ].sort((a, b) => a.time - b.time), 'Nothing to show in this range yet');

  const shown = deposits.list.filter((d) => d.time >= since);
  $('legend').replaceChildren(...series.map((s, i) => el('span', `${s.name} ${usd(i === 0 ? sum(shown.map((d) => d.usd))
    : sum(closed.map((c) => Math.max(i === 1 ? c.pnl : -c.pnl, 0))))}`, s.cls)));
  $('flowNote').textContent = !deposits.loaded ? 'Loading deposits…'
    : deposits.error ? `Some deposits could not be loaded. ${deposits.error}`
    : 'Deposits are crypto deposits (last 2 years) and P2P buys (last 6 months).';
}

let monthOffset = 0, pickedDay = '';
function calendar(closed) {
  const byDay = {};
  for (const c of closed) (byDay[dayKey(c.time)] ||= []).push(c);
  const totalOf = (list) => sum(list.map((c) => c.pnl));
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const month = [];
  const cells = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => el('b', d));
  for (let i = 0; i < (first.getDay() + 6) % 7; i++) cells.push(el('span'));
  for (let n = 1; n <= length; n++) {
    const d = new Date(first.getFullYear(), first.getMonth(), n), key = dayKey(d);
    const list = byDay[key] || [], v = totalOf(list);
    month.push(...list);
    const cell = el('button', '', `day ${list.length ? cls(v) : ''}${key === pickedDay ? ' picked' : ''}`);
    cell.append(el('small', n), el('span', list.length ? (v > 0 ? '+' : '') + v.toFixed(Math.abs(v) < 100 ? 2 : 0) : ''));
    cell.setAttribute('aria-label', `${d.toDateString()}: ${list.length ? signed(v) : 'no sells'}`);
    cell.onclick = () => { pickedDay = key; calendar(closed); };
    cell.onpointerenter = (e) => { if (e.pointerType === 'mouse') dayInfo(key, byDay[key]); };
    cell.onpointerleave = () => dayInfo(pickedDay, byDay[pickedDay]);
    cells.push(cell);
  }
  $('month').textContent = `${first.toLocaleDateString([], { month: 'long', year: 'numeric' })}: ${signed(totalOf(month))}`;
  $('calendar').replaceChildren(...cells);
  $('next').disabled = monthOffset >= 0;
  dayInfo(pickedDay, byDay[pickedDay]);
}

function dayInfo(key, list = []) {
  if (!key) return $('dayInfo').replaceChildren(el('p', 'Tap or point at a day to see its sells.'));
  const wins = list.filter((c) => c.pnl > 0).length;
  $('dayInfo').replaceChildren(
    el('p', `${new Date(key + 'T00:00').toDateString()}: ${list.length ? `${signed(sum(list.map((c) => c.pnl)))} from ${list.length} sells, ${wins} won, ${list.length - wins} not, fees ${usd(sum(list.map((c) => c.fees)))}` : 'no sells'}`),
    ...list.map((c) => el('p', `${c.asset}  ${signed(c.pnl)}  (${pct(c.pct)}), paid ${usd(c.paid)}, got ${usd(c.got)}`, cls(c.pnl))));
}

function renderTrades() {
  const q = $('search').value.trim().toUpperCase();
  table('tradeTable', ['Symbol', 'Time', 'Side', 'Price', 'Quantity', 'Total', 'Fee'],
    data.recent.filter((t) => t.symbol.includes(q)).map((t) => [
      t.symbol, when(t.time), [t.isBuyer ? 'Buy' : 'Sell', t.isBuyer ? 'pos' : 'neg'],
      num(t.price), num(t.qty), usd(+t.quoteQty), `${num(t.commission)} ${t.commissionAsset}`]),
    'No fills found for this filter.');
}

function render() {
  const { stats: s, allTime: a, status, closed, coins, holdings } = data;
  $('state').textContent = [
    status.live ? '● Live' : '○ Reconnecting',
    status.ready ? '' : `Loading history ${status.scanned} of ${status.total || '…'}, numbers are partial`,
    status.error ? `Last error: ${status.error}` : '',
  ].filter(Boolean).join('. ');

  const today = sum(closed.filter((c) => dayKey(c.time) === dayKey(Date.now())).map((c) => c.pnl));
  const total = a.realized + a.unrealized;
  $('total').textContent = signed(total);
  $('total').className = cls(total);
  document.title = `${signed(total)} · Coinfolio`;
  const line = (label, n) => [label, signed(n), cls(n)];
  pairs('statement', [
    line(`Won on ${a.wins} winning sells`, a.won),
    line(`Lost on ${a.losses} losing sells`, a.lost),
    line('Closed trades result', a.realized),
    line('Open coins, if sold now', a.unrealized),
  ]);
  pairs('money', [
    ['Money in your spot wallet now', usd(a.equity)],
    ['Realized today', signed(today), cls(today)],
    ['All fees paid', usd(a.fees)],
    ['Closed trades before fees', signed(a.realized + a.closedFees), cls(a.realized + a.closedFees)],
    ['Fees on closed trades', usd(a.closedFees)],
    ...(a.untracked ? [[`Sold without a buy record (${a.untracked}), not counted`, usd(a.untrackedValue)]] : []),
  ]);
  drawCharts(data);

  const open = holdings.filter((h) => h.avg !== null && h.value >= 1);
  table('posTable', ['Coin', 'Profit', 'Return', 'Price', '24h', 'Avg entry', 'Break-even', 'Value', 'Held'],
    open.map((h) => [h.asset, [signed(h.unrealized), cls(h.unrealized)], [pct(h.pct), cls(h.pct)], num(h.price),
      [pct(h.change), cls(h.change)], num(h.avg), num(h.breakeven), usd(h.value), held(Date.now() - h.openedAt)]),
    status.ready ? 'No open positions. A coin shows here after you buy it.' : 'Loading your trades…');
  table('otherTable', ['Coin', 'Quantity', 'Price', '24h', 'Value'],
    holdings.filter((h) => !open.includes(h) && h.value >= 1).map((h) => [h.asset, num(h.qty), num(h.price), [pct(h.change), cls(h.change)], usd(h.value)]),
    'Nothing else worth $1 or more.');

  table('journalTable', ['Coin', 'Profit', 'Return', 'Paid', 'Got back', 'Fees', 'Sold', 'Entry', 'Exit', 'Held'],
    closed.slice(-300).reverse().map((c) => [c.asset, [signed(c.pnl), cls(c.pnl)], [pct(c.pct), cls(c.pct)], usd(c.paid), usd(c.got), usd(c.fees),
      when(c.time), num(c.entry), num(c.exit), held(c.heldMs)]),
    'No sells in this range. Pick a longer range.');

  let streak = 0;
  for (let i = closed.length - 1; i >= 0 && closed[i].pnl > 0 === closed.at(-1).pnl > 0; i--) streak++;
  pairs('statList', [
    ['Win rate', s.winRate == null ? '–' : (s.winRate * 100).toFixed(1) + '%'],
    ['Profit factor', s.profitFactor == null ? '–' : s.profitFactor.toFixed(2)],
    ['Average win', usd(s.avgWin)], ['Average loss', usd(s.avgLoss)],
    ['Best sell', signed(s.best), cls(s.best)], ['Worst sell', signed(s.worst), cls(s.worst)],
    ['Max drawdown', usd(s.maxDrawdown)],
    ['Current streak', streak ? `${streak} ${closed.at(-1).pnl > 0 ? 'winning' : 'losing'}` : '–'],
    ['Average hold', closed.length ? held(sum(closed.map((c) => c.heldMs)) / closed.length) : '–'],
    ['Sell orders', String(s.sells)], ['Fees paid', usd(s.fees)], ['Volume', usd(s.volume)],
    ['Sells without buy price', String(s.untracked)],
  ]);
  calendar(data.allClosed);

  const group = (keys, keyOf) => keys.map((label, i) => [label, sum(closed.filter((c) => keyOf(new Date(c.time)) === i).map((c) => c.pnl))]);
  const ends = coins.length > 12 ? [...coins.slice(0, 6), ...coins.slice(-6)] : coins;
  bars('byCoin', ends.map((c) => [c.asset, c.pnl]));
  bars('byDay', group(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], (d) => (d.getDay() + 6) % 7));
  bars('byHour', group([...Array(24).keys()].map((h) => `${String(h).padStart(2, '0')}:00`), (d) => d.getHours()).filter(([, v]) => v));
  bars('alloc', holdings.filter((h) => h.value >= 1).slice(0, 10).map((h) => [h.asset, h.value]), usd, 'fill');
  renderTrades();
}

function toast(message) {
  const p = el('p', message);
  $('toast').append(p);
  setTimeout(() => p.remove(), 8000);
  if ('Notification' in window && Notification.permission === 'granted') {
    try { new Notification('Coinfolio', { body: message }); } catch {} // some phones only allow the in-page message
  }
}

function announce({ recent, status }) {
  if (!status.ready) return; // history still loading is not news
  const newest = recent[0]?.time || 0;
  if (seen) recent.filter((t) => t.time > seen).slice(0, 3).forEach((t) => toast(`${t.isBuyer ? 'Bought' : 'Sold'} ${num(t.qty)} ${t.base} at ${num(t.price)}`));
  seen = Math.max(seen, newest) || Date.now();
}

async function api(all) {
  const since = days ? Date.now() - days * 864e5 : 0;
  const res = await fetch(`${API}/api/data?since=${since}${all ? '&all=1' : ''}`, { headers: { Authorization: `Bearer ${pass}` } });
  const body = await res.json();
  if (!res.ok) throw Object.assign(new Error(body.error), { status: res.status });
  return body;
}

function showLogin(message = '') {
  run++; clearTimeout(timer);
  $('app').hidden = true; $('login').hidden = false;
  $('loginError').textContent = message;
}

async function refresh() {
  const mine = ++run; // a newer refresh (range change, logout) cancels this one
  clearTimeout(timer);
  try {
    const next = await api();
    if (mine !== run) return;
    data = next;
    $('login').hidden = true; $('app').hidden = false;
    announce(data);
    render();
  } catch (e) {
    if (mine !== run) return;
    if (e.status === 401 || e.status === 429) return showLogin(e.message);
    if (!data) showLogin('Waking the server, this can take a minute…');
    else $('state').textContent = 'Connection lost, retrying…';
  }
  timer = setTimeout(refresh, 5000);
}

function press(group, button) {
  for (const b of $(group).children) b.setAttribute('aria-pressed', b === button);
}

$('login').onsubmit = (e) => {
  e.preventDefault();
  pass = $('pass').value; data = null; store.set('pass', pass);
  $('loginError').textContent = 'Connecting…';
  refresh();
};
$('logout').onclick = () => { pass = ''; data = null; store.set('pass', ''); showLogin(); };
$('tabs').onclick = ({ target }) => {
  if (!target.dataset.tab) return;
  press('tabs', target);
  for (const s of document.querySelectorAll('.tab')) s.hidden = s.id !== target.dataset.tab;
};
$('range').onclick = ({ target }) => {
  if (!target.dataset.days) return;
  press('range', target);
  days = +target.dataset.days;
  refresh();
};
$('search').oninput = renderTrades;
$('prev').onclick = () => { monthOffset--; pickedDay = ''; calendar(data.allClosed); };
$('next').onclick = () => { monthOffset++; pickedDay = ''; calendar(data.allClosed); };
window.onresize = () => data && drawCharts(data);
$('alerts').hidden = !('Notification' in window) || Notification.permission !== 'default';
$('alerts').onclick = async () => { await Notification.requestPermission(); $('alerts').hidden = true; };
$('csv').onclick = async () => {
  try {
    const { recent } = await api(true);
    const rows = [['time', 'symbol', 'side', 'price', 'qty', 'quoteQty', 'commission', 'commissionAsset'],
      ...recent.map((t) => [new Date(t.time).toISOString(), t.symbol, t.isBuyer ? 'BUY' : 'SELL', t.price, t.qty, t.quoteQty, t.commission, t.commissionAsset])];
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' }));
    a.download = 'trades.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (e) { alert(e.message); }
};

pass ? refresh() : showLogin();