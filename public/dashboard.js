const REFRESH_MS = 10000;
// The ESP32 sends at least every 5 minutes, so 7 minutes of silence means trouble.
const OFFLINE_AFTER_S = 7 * 60;

let newestSeen = null;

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

// "2026-12-11 14:05:09.123" -> "11-12-2026 14:05:09"
function time(text) {
  const [date, clock] = text.split(' ');
  return `${date.split('-').reverse().join('-')} ${clock.slice(0, 8)}`;
}

function deviceCard(d) {
  const card = el('div', undefined, 'card');
  const name = el('div', undefined, 'name');
  let state = ['No data yet', 'muted'];
  if (d.revoked) state = ['Blocked', 'muted'];
  else if (d.seconds_ago !== null) {
    state = d.seconds_ago <= OFFLINE_AFTER_S ? ['● Online', 'online'] : ['● Offline', 'offline'];
  }
  name.append(el('span', d.device_id), el('span', ...state));
  card.append(name);
  card.append(el('div', d.production_count === null ? '–' : d.production_count.toLocaleString('en-IN'), 'big'));
  card.append(el('div', `Today: ${d.produced_today.toLocaleString('en-IN')}`));
  card.append(
    el('div', d.recorded_at ? `Updated ${ago(d.seconds_ago)}` : 'Nothing received', 'muted')
  );
  return card;
}

function readingRow(r) {
  const row = el('tr', undefined, newestSeen !== null && r.id > newestSeen ? 'new' : '');
  row.append(el('td', time(r.recorded_at)), el('td', r.device_id),
    el('td', r.production_count.toLocaleString('en-IN'), 'num'));
  return row;
}

async function refresh() {
  const status = document.getElementById('status');
  try {
    const response = await fetch('/dashboard/data', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();

    document.getElementById('devices').replaceChildren(...data.devices.map(deviceCard));
    document.getElementById('readings').replaceChildren(...data.readings.map(readingRow));
    newestSeen = data.readings[0]?.id ?? 0;

    status.textContent = `Checked at ${new Date().toLocaleTimeString()}`;
    status.className = 'muted';
  } catch (err) {
    status.textContent = `Could not refresh (${err.message}). The figures below may be old.`;
    status.className = 'error';
  } finally {
    setTimeout(refresh, REFRESH_MS);
  }
}

refresh();
