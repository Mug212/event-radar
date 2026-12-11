// Global Event Radar backend. Node 18+.  Run: npm i && npm start  ->  http://localhost:3000
// Optional: set ANTHROPIC_API_KEY to enable AI briefs.
import express from 'express';
import WebSocket from 'ws';
const app = express();
app.use(express.json());
const USGS = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson';
const EONET = 'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=40';
let cache = { t: 0, data: [] };
const mins = (ms) => Math.max(1, Math.round((Date.now() - ms) / 60000));

async function load() {
  if (Date.now() - cache.t < 5 * 60e3) return cache.data;
  const [q, n] = await Promise.allSettled([
    fetch(USGS).then((r) => r.json()),
    fetch(EONET).then((r) => r.json()),
  ]);
  const out = [];
  if (q.status === 'fulfilled') {
    for (const f of q.value.features) {
      const m = f.properties.mag, [lon, lat] = f.geometry.coordinates;
      out.push({
        id: 'q' + f.id, t: 'disaster', lat, lon, sev: m >= 7 ? 5 : m >= 6 ? 4 : m >= 5 ? 3 : 2,
        title: `M${m.toFixed(1)} earthquake`, place: f.properties.place || 'Unknown',
        mins: mins(f.properties.time), src: 'USGS',
        sum: `Magnitude ${m.toFixed(1)} earthquake, depth ${f.geometry.coordinates[2].toFixed(0)} km.`,
      });
    }
  }
  if (n.status === 'fulfilled') {
    for (const e of n.value.events) {
      const g = e.geometry[e.geometry.length - 1];
      if (g.type !== 'Point') continue;
      const c = e.categories[0]?.id || '';
      out.push({
        id: 'n' + e.id, t: 'disaster', lat: g.coordinates[1], lon: g.coordinates[0],
        sev: c === 'volcanoes' || c === 'severeStorms' ? 3 : 2,
        title: e.title, place: e.categories[0]?.title || 'Natural event',
        mins: mins(new Date(g.date).getTime()), src: 'NASA EONET',
        sum: `Open ${e.categories[0]?.title?.toLowerCase() || 'event'} tracked by NASA EONET.`,
      });
    }
  }
  if (out.length) cache = { t: Date.now(), data: out.sort((a, b) => b.sev - a.sev).slice(0, 60) };
  return cache.data;
}

app.get('/api/events', async (_q, res) => {
  try { res.json(await load()); } catch { res.status(502).json([]); }
});

app.post('/api/brief', async (req, res) => {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(501).json({ error: 'no key' });
  const e = req.body || {};
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6', max_tokens: 300,
        messages: [{ role: 'user', content: `Write a 3-sentence neutral intelligence-style brief: what happened, why it matters, what to watch next.\nEvent: ${String(e.title).slice(0, 200)} | ${String(e.place).slice(0, 120)} | severity ${Number(e.sev)}/5 | ${String(e.sum).slice(0, 400)}` }],
      }),
    });
    const d = await r.json();
    res.json({ text: d.content?.[0]?.text || '' });
  } catch { res.status(502).json({ error: 'upstream' }); }
});

// Live flights (OpenSky, anonymous, cached 90s, thinned to ~2500 points)
let fl = { t: 0, d: [] }, tle = { t: 0, d: {} };
app.get('/api/flights', async (_q, res) => {
  try {
    if (Date.now() - fl.t > 90e3) {
      const j = await fetch('https://opensky-network.org/api/states/all').then((r) => r.json());
      const all = (j.states || []).filter((s) => s[5] != null && s[6] != null && !s[8]);
      const step = Math.max(1, Math.ceil(all.length / 2500));
      fl = {
        t: Date.now(),
        d: all.filter((_, i) => i % step === 0).map((s) => ({
          id: s[0], cs: (s[1] || '').trim(), c: s[2], lon: s[5], lat: s[6],
          alt: s[7] || s[13] || 10000, v: s[9] || 0, hdg: Math.round(s[10] || 0),
        })),
      };
    }
  } catch {}
  res.json(fl.d);
});

// Satellite orbital elements by category (CelesTrak, cached 6h). Propagated in the browser.
const GROUPS = { stations: 'stations', bright: 'visual', gps: 'gps-ops', weather: 'weather' };
app.get('/api/tle', async (_q, res) => {
  try {
    if (Date.now() - tle.t > 6 * 3600e3) {
      const out = {};
      for (const [k, g] of Object.entries(GROUPS)) {
        const t = await fetch(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${g}&FORMAT=tle`).then((r) => r.text());
        if (/\n1 /.test(t)) out[k] = t;
      }
      if (Object.keys(out).length) tle = { t: Date.now(), d: out };
    }
  } catch {}
  res.json(tle.d);
});

// Real conflict / cyber / politics hotspots from GDELT GEO (no key needed).
// Cached 15 min; the three requests are spaced 6s apart to respect GDELT's rate limit.
const THEMES = { conflict: 'theme:ARMEDCONFLICT', cyber: 'theme:CYBER_ATTACK', politics: '(theme:PROTEST OR theme:ELECTION)' };
const LABEL = { conflict: 'Conflict', cyber: 'Cyber', politics: 'Unrest / politics' };
let news = { t: 0, d: [] }, newsBusy = false;
async function loadNews() {
  if (newsBusy || Date.now() - news.t < 15 * 60e3) return;
  newsBusy = true;
  const out = [];
  for (const [t, q] of Object.entries(THEMES)) {
    try {
      const u = `https://api.gdeltproject.org/api/v2/geo/geo?query=${encodeURIComponent(q)}&format=GeoJSON&timespan=24h`;
      const j = await fetch(u, { signal: AbortSignal.timeout(20000) }).then((r) => r.json());
      const f = (j.features || []).filter((x) => x.geometry && x.properties)
        .sort((a, b) => b.properties.count - a.properties.count).slice(0, 12);
      f.forEach((x, i) => {
        const p = x.properties, [lon, lat] = x.geometry.coordinates;
        const head = (String(p.html || '').match(/<a [^>]*>([^<]{12,})<\/a>/) || [])[1];
        out.push({
          id: `g${t}${i}`, t, lat, lon, sev: i < 2 ? 5 : i < 5 ? 4 : i < 8 ? 3 : 2,
          title: `${LABEL[t]} reporting: ${p.name}`, place: p.name, mins: 60, src: 'GDELT',
          sum: `${p.count} news mentions in the last 24h.` + (head ? ` Top headline: ${head.replace(/&amp;/g, '&').trim().slice(0, 140)}` : ''),
        });
      });
    } catch {}
    await new Promise((r) => setTimeout(r, 6000));
  }
  if (out.length) news = { t: Date.now(), d: out };
  newsBusy = false;
}
app.get('/api/news', (_q, res) => { loadNews(); res.json(news.d); });

// Live ships from AISStream.io (free key). Start with:  $env:AISSTREAM_KEY="your-key"; npm start
const ships = new Map();
if (process.env.AISSTREAM_KEY) {
  const connect = () => {
    const ws = new WebSocket('wss://stream.aisstream.io/v0/stream');
    ws.on('open', () => ws.send(JSON.stringify({
      APIKey: process.env.AISSTREAM_KEY, BoundingBoxes: [[[-90, -180], [90, 180]]], FilterMessageTypes: ['PositionReport'],
    })));
    ws.on('message', (m) => {
      try {
        const j = JSON.parse(m), r = j.Message?.PositionReport, md = j.MetaData;
        if (!r || !md) return;
        ships.set(md.MMSI, { mmsi: md.MMSI, name: (md.ShipName || '').trim(), lat: md.latitude, lon: md.longitude, sog: r.Sog, cog: r.Cog, t: Date.now() });
        if (ships.size > 4000) ships.delete(ships.keys().next().value);
      } catch {}
    });
    ws.on('close', () => setTimeout(connect, 5000));
    ws.on('error', () => { try { ws.close(); } catch {} });
  };
  connect();
}
app.get('/api/ships', (_q, res) => res.json([...ships.values()].filter((s) => Date.now() - s.t < 15 * 60e3).slice(-3000)));
// Optional: CESIUM_ION_TOKEN (free at ion.cesium.com) turns on 3D terrain and 3D buildings.
app.get('/api/config', (_q, res) => res.json({ ion: process.env.CESIUM_ION_TOKEN || '', ais: !!process.env.AISSTREAM_KEY }));

app.get('/', (_q, res) => res.sendFile(process.cwd() + '/earth.html'));
app.get('/lite', (_q, res) => res.sendFile(process.cwd() + '/index.html'));
app.listen(3000, () => console.log('Event Radar on http://localhost:3000'));