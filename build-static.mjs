// Builds a static copy of the globe into dist/ for hosts with no Node server.
// No dependencies: node build-static.mjs
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
const html = readFileSync('earth.html', 'utf8');
const marker = '<script src="https://cdn.jsdelivr.net/npm/satellite.js';
if (!html.includes(marker)) throw new Error('earth.html changed: script marker not found');
mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', html.replace(marker, '<script src="static-api.js"></script>\n' + marker));
copyFileSync('static-api.js', 'dist/static-api.js');
writeFileSync('dist/.nojekyll', '');
console.log('Static build written to dist/');
