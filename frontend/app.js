// ↓ Your Render backend URL (no trailing slash)
const BACKEND = 'https://coinfolio-api-oirs.onrender.com';
const API = location.hostname === 'localhost' ? 'http://localhost:4000' : BACKEND;

const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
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

function curve(closed) {
  const svg = $('curve');
  let total = 0;
  const points = [{ time: closed[0]?.time, total: 0 }, ...closed.map((c) => ({ time: c.time, total: (total += c.pnl) }))];
  $('hover').textContent = closed.length ? signed(total) : 'No sells in this range yet';
  $('hover').className = cls(total);
  if (!closed.length) return svg.replaceChildren();
  const lo = Math.min(...points.map((p) => p.total)), span = Math.max(...points.map((p) => p.total)) - lo || 1;
  const x = (i) => (i / (points.length - 1)) * 600, y = (v) => 172 - ((v - lo) / span) * 164;
  const make = (tag, attrs) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const cross = make('line', { y1: 0, y2: 180, x1: -9, x2: -9 });
  svg.replaceChildren(
    make('line', { x1: 0, x2: 600, y1: y(0), y2: y(0), 'stroke-dasharray': '4 4' }), cross,
    make('path', { d: points.map((p, i) => `${i ? 'L' : 'M'}${x(i)} ${y(p.total)}`).join('') }));
  svg.onpointermove = (e) => {
    const box = svg.getBoundingClientRect();
    const i = Math.max(1, Math.round(((e.clientX - box.left) / box.width) * (points.length - 1)));
    const p = points[Math.min(i, points.length - 1)];
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i));
    $('hover').textContent = `${when(p.time)}  ${signed(p.total)}`;
    $('hover').className = cls(p.total);
  };
  svg.onpointerleave = () => curve(closed);
}

function calendar(closed) {
  const totals = {};
  for (const c of closed) totals[dayKey(c.time)] = (totals[dayKey(c.time)] || 0) + c.pnl;
  const max = Math.max(...Object.values(totals).map(Math.abs), 0);
  const today = new Date(), cells = [];
  const count = 77 + ((today.getDay() + 6) % 7) + 1; // 11 full weeks plus this one, Monday first
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const v = totals[dayKey(d)], cell = el('i');
    cell.title = `${d.toDateString()}: ${v == null ? 'no sells' : signed(v)}`;
    if (v) cell.style.background = `color-mix(in srgb, var(--${v > 0 ? 'pos' : 'neg'}) ${30 + (70 * Math.abs(v)) / max}%, var(--line))`;
    cells.push(cell);
  }
  $('calendar').replaceChildren(...cells);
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
  curve(closed);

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
  calendar(closed);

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