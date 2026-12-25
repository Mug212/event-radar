# Global Event Radar

**Live demo:** https://mug212.github.io/Portfolio/demos/event-radar/ (static build: AI briefs and ships need the Node server)

A live 3D globe that shows what's happening around the world right now: earthquakes, wildfires and storms, flights, satellites, ships and breaking news, all on one map. Click a region and it can write you a short AI summary of what's going on there.

## What's on the globe

- **Earthquakes** from USGS and **natural events** (wildfires, storms, volcanoes) from NASA EONET
- **Flights** from OpenSky Network
- **Satellites** from CelesTrak, with orbits worked out in the browser using satellite.js
- **Ships** from AISStream (optional, needs a free key)
- **News** from GDELT, placed on the map
- **Weather radar** from RainViewer and **cloud cover** from NASA GIBS
- **AI briefs** per region using the Claude API (optional)

## Built with

Node.js, Express and WebSockets on the server. CesiumJS for the globe in the browser.

The server pulls from the public sources above, caches the results and hands them to the page through a few small endpoints (`/api/events`, `/api/flights`, `/api/tle`, `/api/news`, `/api/ships`, `/api/brief`).

## Run it locally

You need [Node.js](https://nodejs.org) 18 or newer.

```sh
git clone https://github.com/Mug212/event-radar.git
cd event-radar
npm install
npm start
```

Then open http://localhost:3000.

Everything works without keys. These turn on the optional parts:

| Variable | What it turns on |
|---|---|
| `ANTHROPIC_API_KEY` | AI summaries per region |
| `AISSTREAM_KEY` | Live ship positions |
| `CESIUM_ION_TOKEN` | Cesium's own imagery and terrain |
