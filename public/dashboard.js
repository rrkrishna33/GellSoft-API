const REFRESH_MS = 10000;
// The ESP32 sends at least every 5 minutes, so 7 minutes of silence means trouble.
const OFFLINE_AFTER_S = 7 * 60;

let newestSeen = null;

const $ = (id) => document.getElementById(id);
const count = (n) => n.toLocaleString('en-IN');

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function ago(seconds) {
  if (seconds < 60) return `${Math.max(seconds, 0)} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86400)} days ago`;
}

// "2026-12-11 14:05:09.123" -> "11 Dec, 14:05:09"
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function time(text) {
  const [date, clock] = text.split(' ');
  const [, month, day] = date.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1]}, ${clock.slice(0, 8)}`;
}

// 'online', 'offline' or 'idle' (nothing yet, or blocked), with the words to show.
function stateOf(d) {
  if (d.revoked) return ['idle', 'Blocked'];
  if (d.seconds_ago === null) return ['idle', 'No data yet'];
  return d.seconds_ago <= OFFLINE_AFTER_S ? ['online', 'Online'] : ['offline', 'Offline'];
}

function hourChart(hourly) {
  const now = new Date().getHours();
  const peak = Math.max(...hourly, 1);
  const bars = el('div', undefined, 'bars');
  hourly.forEach((n, hour) => {
    const bar = el('i', undefined, hour === now ? 'now' : hour > now ? 'future' : '');
    if (hour <= now) bar.style.height = `${Math.max((n / peak) * 100, 6)}%`;
    bar.title = `${String(hour).padStart(2, '0')}:00  ${count(n)}`;
    bars.append(bar);
  });
  const axis = el('div', undefined, 'axis');
  for (const label of ['0', '6', '12', '18', '24']) axis.append(el('span', label));
  const box = el('div', undefined, 'chart');
  box.append(el('div', 'Per hour today', 'chart-title'), bars, axis);
  return box;
}

function deviceCard(d) {
  const [state, words] = stateOf(d);
  const card = el('div', undefined, state === 'offline' ? 'card off' : 'card');

  const head = el('div', undefined, 'head');
  head.append(el('span', d.device_id, 'name'), el('span', words, `pill ${state}`));

  const today = el('div', undefined, 'today');
  today.append(el('span', count(d.produced_today), 'big num'), el('span', 'today', 'muted'));

  const facts = el('div', undefined, 'facts num');
  facts.append(
    el('span', d.production_count === null ? 'Total –' : `Total ${count(d.production_count)}`),
    el('span', d.recorded_at ? `Updated ${ago(d.seconds_ago)}` : 'Nothing received')
  );

  card.append(head, today, facts, hourChart(d.hourly));
  return card;
}

// How much each reading added to the one before it from the same machine.
function changeOf(r, readings) {
  const earlier = readings.find((o) => o.device_id === r.device_id && o.id < r.id);
  return earlier ? r.production_count - earlier.production_count : null;
}

function readingRow(r, readings) {
  const row = el('tr', undefined, newestSeen !== null && r.id > newestSeen ? 'new' : '');
  const change = changeOf(r, readings);
  const chip = el('td');
  chip.append(el('span', r.device_id, 'chip'));
  row.append(
    el('td', time(r.recorded_at), 'num'),
    chip,
    el('td', count(r.production_count), 'r num'),
    el(
      'td',
      change === null ? '' : change > 0 ? `+${count(change)}` : change === 0 ? '0' : count(change),
      `r num delta${change === 0 ? ' flat' : ''}`
    )
  );
  return row;
}

function show(data) {
  const live = data.devices.filter((d) => !d.revoked);
  const states = live.map(stateOf);
  const online = states.filter(([s]) => s === 'online').length;
  const down = live.filter((d, i) => states[i][0] === 'offline').map((d) => d.device_id);

  const alert = $('alert');
  alert.hidden = down.length === 0;
  alert.textContent = down.length
    ? `${down.join(', ')} ${down.length === 1 ? 'has' : 'have'} stopped sending data.`
    : '';
  document.title = down.length ? `(${down.length} offline) Production · GellSoft` : 'Production · GellSoft';

  $('t-today').textContent = count(data.devices.reduce((sum, d) => sum + d.produced_today, 0));
  const total = $('t-online');
  total.replaceChildren(`${online} `, el('small', `of ${live.length}`));
  const recent = data.devices.map((d) => d.seconds_ago).filter((s) => s !== null);
  $('t-last').textContent = recent.length ? ago(Math.min(...recent)) : '–';

  $('devices').replaceChildren(...data.devices.map(deviceCard));
  $('readings').replaceChildren(...data.readings.map((r) => readingRow(r, data.readings)));
  $('none').hidden = data.readings.length > 0;
  newestSeen = data.readings[0]?.id ?? 0;
}

async function refresh() {
  const live = $('live');
  try {
    const response = await fetch('/dashboard/data', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    show(await response.json());
    $('status').textContent = `Live · checked ${new Date().toLocaleTimeString()}`;
    live.classList.remove('stale');
  } catch (err) {
    $('status').textContent = `Can't refresh (${err.message}). Figures may be old.`;
    live.classList.add('stale');
  } finally {
    setTimeout(refresh, REFRESH_MS);
  }
}

refresh();
