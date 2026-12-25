// Static demo mode for hosts without a Node server (for example GitHub Pages).
// It answers the page's /api/* requests in the browser, straight from the same
// public sources server.js uses. Loaded only by the static build (npm run build:static).
(() => {
  const realFetch = window.fetch.bind(window);
  const json = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const mins = (ms) => Math.max(1, Math.round((Date.now() - ms) / 60000));
  const get = (u) => realFetch(u).then((r) => { if (!r.ok) throw new Error(r.status); return r; });

  async function events() {
    const [q, n] = await Promise.allSettled([
      get('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson').then((r) => r.json()),
      get('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=40').then((r) => r.json()),
    ]);
    const out = [];
    if (q.status === 'fulfilled') {
      for (const f of q.value.features) {
        const m = f.properties.mag, [lon, lat, depth] = f.geometry.coordinates;
        out.push({
          id: 'q' + f.id, t: 'disaster', lat, lon, sev: m >= 7 ? 5 : m >= 6 ? 4 : m >= 5 ? 3 : 2,
          title: `M${m.toFixed(1)} earthquake`, place: f.properties.place || 'Unknown',
          mins: mins(f.properties.time), src: 'USGS',
          sum: `Magnitude ${m.toFixed(1)} earthquake, depth ${depth.toFixed(0)} km.`,
        });
      }
    }
    if (n.status === 'fulfilled') {
      for (const e of n.value.events) {
        const g = e.geometry[e.geometry.length - 1];
        if (!g || g.type !== 'Point') continue;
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
    return out.sort((a, b) => b.sev - a.sev).slice(0, 60);
  }

  async function flights() {
    const j = await get('https://opensky-network.org/api/states/all').then((r) => r.json());
    const all = (j.states || []).filter((s) => s[5] != null && s[6] != null && !s[8]);
    const step = Math.max(1, Math.ceil(all.length / 2500));
    return all.filter((_, i) => i % step === 0).map((s) => ({
      id: s[0], cs: (s[1] || '').trim(), c: s[2], lon: s[5], lat: s[6],
      alt: s[7] || s[13] || 10000, v: s[9] || 0, hdg: Math.round(s[10] || 0),
    }));
  }

  const GROUPS = { stations: 'stations', bright: 'visual', gps: 'gps-ops', weather: 'weather' };
  async function tle() {
    const out = {};
    await Promise.all(Object.entries(GROUPS).map(async ([k, g]) => {
      try {
        const t = await get(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${g}&FORMAT=tle`).then((r) => r.text());
        if (/\n1 /.test(t)) out[k] = t;
      } catch {}
    }));
    return out;
  }

  const THEMES = { conflict: 'theme:ARMEDCONFLICT', cyber: 'theme:CYBER_ATTACK', politics: '(theme:PROTEST OR theme:ELECTION)' };
  const LABEL = { conflict: 'Conflict', cyber: 'Cyber', politics: 'Unrest / politics' };
  let newsCache = null;
  async function news() {
    if (newsCache) return newsCache;
    const out = [];
    for (const [t, q] of Object.entries(THEMES)) {
      try {
        const u = `https://api.gdeltproject.org/api/v2/geo/geo?query=${encodeURIComponent(q)}&format=GeoJSON&timespan=24h`;
        const j = await get(u).then((r) => r.json());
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
      await new Promise((r) => setTimeout(r, 6000)); // GDELT asks for spaced requests
    }
    if (out.length) newsCache = out;
    return out;
  }

  const routes = {
    '/api/events': events,
    '/api/flights': flights,
    '/api/tle': tle,
    '/api/news': news,
    '/api/ships': async () => [],
    '/api/config': async () => ({ ion: '', ais: false }),
  };

  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('/api/')) {
      const path = url.split('?')[0];
      if (path === '/api/brief') return json({ error: 'static demo' }, 501);
      const fn = routes[path];
      if (!fn) return json({ error: 'not found' }, 404);
      try { return json(await fn()); } catch { return json([], 502); }
    }
    return realFetch(input, init);
  };
})();
