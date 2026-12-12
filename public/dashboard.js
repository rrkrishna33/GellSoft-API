const REFRESH_MS = 10000;
// The ESP32 sends at least every 5 minutes, so 7 minutes of silence means it is offline.
const OFFLINE_AFTER_S = 7 * 60;
// A machine is running if its count went up in the last 3 minutes.
const RUNNING_WITHIN_S = 3 * 60;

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

// "2026-12-10 07:14:31.123" -> "10/12/2026, 07:14:31 am"
function stamp(text) {
  const [date, clock] = text.split(' ');
  const [year, month, day] = date.split('-');
  const [h, m, s] = clock.split(':');
  const hour = Number(h);
  const hour12 = String(hour % 12 || 12).padStart(2, '0');
  return `${day}/${month}/${year}, ${hour12}:${m}:${s.slice(0, 2)} ${hour < 12 ? 'am' : 'pm'}`;
}

const nameOf = (d) => d.label || d.device_id;

// One of: blocked, nodata, offline, running, idle.
function stateOf(d) {
  if (d.revoked) return 'blocked';
  if (d.seconds_ago === null) return 'nodata';
  if (d.seconds_ago > OFFLINE_AFTER_S) return 'offline';
  return d.increase_ago !== null && d.increase_ago <= RUNNING_WITHIN_S ? 'running' : 'idle';
}

const WORDS = { running: 'Running', idle: 'Idle', offline: 'Offline', nodata: 'No data', blocked: 'Blocked' };

function hourChart(hourly, hour) {
  const peak = Math.max(...hourly, 1);
  const bars = el('div', undefined, 'bars');
  hourly.forEach((n, h) => {
    const bar = el('i', undefined, h === hour ? 'now' : h > hour ? 'future' : '');
    if (h <= hour) bar.style.height = `${Math.max((n / peak) * 100, 6)}%`;
    bar.title = `${String(h).padStart(2, '0')}:00  ${count(n)}`;
    bars.append(bar);
  });
  const axis = el('div', undefined, 'axis');
  for (const label of ['0', '6', '12', '18', '24']) axis.append(el('span', label));
  const box = el('div', undefined, 'chart');
  box.append(el('div', 'Production per hour today', 'chart-title'), bars, axis);
  return box;
}

function row(label, value, valueClass) {
  const item = el('div', undefined, 'row');
  item.append(el('dt', `${label}:`), el('dd', value, valueClass));
  return item;
}

function machineCard(d, data) {
  const state = stateOf(d);
  const connection =
    state === 'nodata' || state === 'blocked'
      ? ['–', '']
      : state === 'offline'
        ? ['DISCONNECTED', 'strong offline']
        : ['CONNECTED', 'strong running'];
  const list = el('dl');
  list.append(row('Machine', nameOf(d)));
  if (d.label) list.append(row('Device ID', d.device_id));
  list.append(
    row('Connection', connection[0], connection[1]),
    row('Status', WORDS[state], `strong ${state === 'idle' ? 'idle' : state}`),
    row('Today', `${count(d.produced_today)} ${data.unit}`),
    row('This shift', `${count(d.produced_shift)} ${data.unit}`),
    row('Total count', d.production_count === null ? '–' : count(d.production_count)),
    row('Last update', d.recorded_at ? `${stamp(d.recorded_at)} (${ago(d.seconds_ago)})` : 'Nothing received')
  );
  const card = el('div', undefined, 'machine');
  card.append(list, hourChart(d.hourly, data.hour));
  return card;
}

// How much each reading added to the one before it from the same machine.
function changeOf(r, readings) {
  const earlier = readings.find((o) => o.device_id === r.device_id && o.id < r.id);
  return earlier ? r.production_count - earlier.production_count : null;
}

function readingRow(r, readings) {
  const tr = el('tr', undefined, newestSeen !== null && r.id > newestSeen ? 'new' : '');
  const change = changeOf(r, readings);
  const chip = el('td');
  chip.append(el('span', r.label || r.device_id, 'chip'));
  tr.append(
    el('td', stamp(r.recorded_at), 'num'),
    chip,
    el('td', count(r.production_count), 'r num'),
    el(
      'td',
      change === null ? '' : change > 0 ? `+${count(change)}` : change === 0 ? '0' : count(change),
      `r num delta${change === 0 ? ' flat' : ''}`
    )
  );
  return tr;
}

function setState(states, total) {
  const box = $('t-state');
  const counts = (s) => states.filter((x) => x === s).length;
  let kind;
  let note;
  if (total === 0) [kind, note] = ['nodata', 'No machines'];
  else if (counts('running') === total) [kind, note] = ['running', total === 1 ? '' : `All ${total} machines`];
  else if (counts('running') > 0) [kind, note] = ['partly', `${counts('running')} of ${total} machines`];
  else if (counts('offline') === total) [kind, note] = ['offline', total === 1 ? '' : `All ${total} machines`];
  else if (counts('nodata') === total) [kind, note] = ['nodata', ''];
  else [kind, note] = ['idle', 'Nothing being produced'];
  box.textContent = { running: 'Running', partly: 'Partly running', idle: 'Idle', offline: 'Offline', nodata: 'No data' }[kind];
  box.className = `value status ${kind}`;
  return note;
}

function show(data) {
  document.title = data.title === 'TrackPro' ? 'TrackPro · Production Tracking' : `${data.title} · Production Tracking`;
  $('title').textContent = data.title;
  $('foot-title').textContent = `GellSoft ${data.title}`;
  $('h-label').textContent = `Total ${data.unit} produced`;
  for (const note of document.querySelectorAll('.unit')) note.textContent = data.unit;

  const machines = data.devices.filter((d) => !d.revoked);
  const states = machines.map(stateOf);
  const sum = (key) => machines.reduce((total, d) => total + (d[key] ?? 0), 0);

  $('h-total').textContent = count(sum('production_count'));
  $('t-today').textContent = count(sum('produced_today'));
  $('t-shift').textContent = count(sum('produced_shift'));
  $('n-shift').textContent = `${data.unit} · ${data.shift.name} (${data.shift.from}–${data.shift.to})`;
  $('t-hour').textContent = count(sum('produced_hour'));
  const only = machines.length === 1 ? nameOf(machines[0]) : '';
  $('n-state').textContent = setState(states, machines.length) || only;

  const down = machines.filter((d, i) => states[i] === 'offline').map(nameOf);
  const alert = $('alert');
  alert.hidden = down.length === 0;
  alert.textContent = down.length
    ? `${down.join(', ')} ${down.length === 1 ? 'has' : 'have'} stopped sending data.`
    : '';
  if (down.length) document.title = `(${down.length} offline) ${document.title}`;

  $('machines').replaceChildren(...data.devices.map((d) => machineCard(d, data)));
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
