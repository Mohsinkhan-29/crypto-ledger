const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
let url = store.get('url'), pass = store.get('pass'), timer, data, run = 0;
const charts = {};

const usd = (n) => (n == null ? '–' : (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const signed = (n) => (n > 0 ? '+' : '') + usd(n);
const num = (n) => (+n).toLocaleString('en-US', { maximumFractionDigits: 8 });
const cls = (n) => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');
const el = (tag, text, className) => { const e = document.createElement(tag); e.textContent = text; if (className) e.className = className; return e; };
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

async function api(all) {
  const days = +$('range').value;
  const since = days ? Date.now() - days * 864e5 : 0;
  const res = await fetch(`${url}/api/data?since=${since}${all ? '&all=1' : ''}`, { headers: { Authorization: `Bearer ${pass}` } });
  const body = await res.json();
  if (!res.ok) throw Object.assign(new Error(body.error), { status: res.status });
  return body;
}

function table(id, head, rows) {
  const tr = (cells, tag) => { const r = document.createElement('tr'); r.append(...cells.map((c) => (Array.isArray(c) ? el(tag, c[0], c[1]) : el(tag, c)))); return r; };
  $(id).replaceChildren(tr(head, 'th'), ...rows.map((r) => tr(r, 'td')));
}

function chart(id, type, labels, values, { signColor = true, horizontal = false } = {}) {
  const colors = values.map((v) => css(signColor && v < 0 ? '--neg' : '--pos'));
  const value = { grid: { color: css('--line') }, ticks: { color: css('--muted') } };
  const category = { grid: { display: false }, ticks: { color: css('--muted'), maxTicksLimit: horizontal ? undefined : 8 } };
  charts[id] ||= new Chart($(id), {
    type,
    data: { labels: [], datasets: [{ data: [] }] },
    options: {
      maintainAspectRatio: false, animation: false, indexAxis: horizontal ? 'y' : 'x',
      interaction: { mode: 'index', intersect: false, axis: horizontal ? 'y' : 'x' },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => usd(c.parsed[horizontal ? 'x' : 'y']) } } },
    },
  });
  const c = charts[id];
  c.options.scales = horizontal ? { x: value, y: category } : { x: category, y: value };
  c.data.labels = labels;
  Object.assign(c.data.datasets[0], { data: values, backgroundColor: colors, borderColor: css('--pos'), borderWidth: type === 'line' ? 2 : 0, borderRadius: 4, pointRadius: values.length < 30 ? 3 : 0, maxBarThickness: 28 });
  c.update();
}

function trades() {
  const q = $('search').value.trim().toUpperCase();
  table('trades', ['Time', 'Symbol', 'Side', 'Price', 'Quantity', 'Total', 'Fee'],
    data.recent.filter((t) => t.symbol.includes(q)).map((t) => [
      new Date(t.time).toLocaleString(), t.symbol, t.isBuyer ? 'Buy' : 'Sell',
      num(t.price), num(t.qty), usd(+t.quoteQty), `${num(t.commission)} ${t.commissionAsset}`]));
}

function render() {
  const { stats: s, status, daily, coins, holdings } = data;
  $('state').textContent = [
    status.ready ? '' : `Loading history ${status.scanned}/${status.total || '…'} (numbers are partial)`,
    status.live ? '● Live' : '○ Reconnecting',
    status.error ? `Last error: ${status.error}` : '',
  ].filter(Boolean).join(' · ');

  $('tiles').replaceChildren(...[
    ['Portfolio value', usd(s.equity)], ['Realized P&L', signed(s.realized), s.realized], ['Unrealized P&L (now)', signed(s.unrealized), s.unrealized],
    ['Win rate', s.winRate == null ? '–' : (s.winRate * 100).toFixed(1) + '%'], ['Profit factor', s.profitFactor == null ? '–' : s.profitFactor.toFixed(2)],
    ['Average win', usd(s.avgWin)], ['Average loss', usd(s.avgLoss)], ['Best sell', signed(s.best), s.best], ['Worst sell', signed(s.worst), s.worst],
    ['Max drawdown', usd(s.maxDrawdown)], ['Fees paid', usd(s.fees)], ['Volume', usd(s.volume)],
    ['Fills / sell orders', `${s.trades} / ${s.sells}`], ['Sells without buy price', String(s.untracked)],
  ].map(([label, value, tone]) => { const d = el('div', '', 'card'); d.append(el('small', label), el('b', value, cls(tone))); return d; }));

  let total = 0;
  chart('cum', 'line', daily.map((d) => d.day), daily.map((d) => (total += d.pnl)), { signColor: false });
  chart('day', 'bar', daily.map((d) => d.day), daily.map((d) => d.pnl));
  const ends = coins.length > 16 ? [...coins.slice(0, 8), ...coins.slice(-8)] : coins;
  chart('coin', 'bar', ends.map((c) => c.asset), ends.map((c) => c.pnl), { horizontal: true });
  const top = holdings.slice(0, 10);
  chart('alloc', 'bar', top.map((h) => h.asset), top.map((h) => h.value), { horizontal: true });

  table('holdings', ['Asset', 'Quantity', 'Price', 'Value', 'Avg cost', 'Unrealized'],
    holdings.map((h) => [h.asset, num(h.qty), num(h.price), usd(h.value), h.avg == null ? '–' : num(h.avg), [signed(h.unrealized), cls(h.unrealized)]]));
  table('coins', ['Coin', 'Sell orders', 'Win rate', 'Realized P&L'],
    coins.map((c) => [c.asset, c.sells, Math.round((c.wins / c.sells) * 100) + '%', [signed(c.pnl), cls(c.pnl)]]));
  trades();
}

function showLogin(message = '') {
  run++; clearTimeout(timer);
  $('app').hidden = true; $('login').hidden = false;
  $('url').value = url; $('loginError').textContent = message;
}

async function refresh() {
  const mine = ++run; // a newer refresh (range change, logout) cancels this one
  clearTimeout(timer);
  try {
    const next = await api();
    if (mine !== run) return;
    data = next;
    $('login').hidden = true; $('app').hidden = false;
    render();
  } catch (e) {
    if (mine !== run) return;
    if (e.status === 401 || e.status === 429 || !data) return showLogin(e.status ? e.message : 'Cannot reach the backend. A sleeping free server takes about a minute to wake; try again.');
    $('state').textContent = 'Connection lost, retrying…';
  }
  timer = setTimeout(refresh, 5000);
}

$('login').onsubmit = (e) => {
  e.preventDefault();
  url = $('url').value.replace(/\/+$/, ''); pass = $('pass').value; data = null;
  store.set('url', url); store.set('pass', pass);
  $('loginError').textContent = 'Connecting…';
  refresh();
};
$('logout').onclick = () => { pass = ''; data = null; store.set('pass', ''); showLogin(); };
$('range').onchange = refresh;
$('search').oninput = trades;
$('csv').onclick = async () => {
  try {
    const { recent } = await api(true);
    const rows = [['time', 'symbol', 'side', 'price', 'qty', 'quoteQty', 'commission', 'commissionAsset'],
      ...recent.map((t) => [new Date(t.time).toISOString(), t.symbol, t.isBuyer ? 'BUY' : 'SELL', t.price, t.qty, t.quoteQty, t.commission, t.commissionAsset])];
    const a = el('a', '');
    a.href = URL.createObjectURL(new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' }));
    a.download = 'trades.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (e) { alert(e.message); }
};

url && pass ? refresh() : showLogin();
