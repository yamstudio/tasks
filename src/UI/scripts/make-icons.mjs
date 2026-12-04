// Renders the app icon to PNG (iOS needs PNGs for the Home Screen; the SVG is the favicon).
// Usage: node scripts/make-icons.mjs   (writes into public/)
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

/** `rounded`: the tile has its own corners (favicon, "any" icon). Otherwise full-bleed, for iOS and maskable use, which round it themselves. */
const svg = ({
  rounded,
  mark = 1,
}) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <linearGradient id="tile" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ff9d55"/>
      <stop offset="0.55" stop-color="#f26a35"/>
      <stop offset="1" stop-color="#e2412a"/>
    </linearGradient>
    <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity="0.55"/>
      <stop offset="0.5" stop-color="#fff" stop-opacity="0.08"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0.22"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.3" cy="0.05" r="0.9">
      <stop offset="0" stop-color="#fff" stop-opacity="0.38"/>
      <stop offset="0.6" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="150%">
      <feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#6e1a08" flood-opacity="0.35"/>
    </filter>
  </defs>
  <rect width="1024" height="1024" ${rounded ? 'rx="228"' : ''} fill="url(#tile)"/>
  <rect width="1024" height="1024" ${rounded ? 'rx="228"' : ''} fill="url(#glow)"/>
  <rect x="9" y="9" width="1006" height="1006" ${rounded ? 'rx="219"' : ''} fill="none" stroke="url(#rim)" stroke-width="18"/>
  <g transform="translate(512 512) scale(${mark}) translate(-512 -512)" filter="url(#soft)">
    <path d="M286 540 L450 704 L750 326" fill="none" stroke="#fff" stroke-width="112" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>`;

fs.writeFileSync(path.join(out, 'favicon.svg'), svg({ rounded: true }) + '\n');

const targets = [
  ['apple-touch-icon.png', 180, { rounded: false }],
  ['logo192.png', 192, { rounded: true }],
  ['logo512.png', 512, { rounded: true }],
  // Maskable icons are cropped to a circle or squircle by the platform: keep the mark inside the middle 80%.
  ['logo-maskable512.png', 512, { rounded: false, mark: 0.8 }],
];

const browser = await chromium.launch();
for (const [name, size, options] of targets) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg(options)}`,
  );
  await page.screenshot({
    path: path.join(out, name),
    omitBackground: true,
    clip: { x: 0, y: 0, width: size, height: size },
  });
  await page.close();
}
await browser.close();

// favicon.ico: PNG-compressed 16, 32 and 48 px images in an ICO container, rendered from the PNG tile above.
const sizes = [16, 32, 48];
const source = fs.readFileSync(path.join(out, 'logo512.png'));
const shots = [];
const b2 = await chromium.launch();
for (const size of sizes) {
  const page = await b2.newPage({ viewport: { width: size, height: size } });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}img{display:block;width:${size}px;height:${size}px}</style><img src="data:image/png;base64,${source.toString('base64')}">`,
  );
  shots.push(
    await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }),
  );
  await page.close();
}
await b2.close();
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((size, i) => {
  const at = 6 + 16 * i;
  header.writeUInt8(size, at); // width
  header.writeUInt8(size, at + 1); // height
  header.writeUInt16LE(1, at + 4); // colour planes
  header.writeUInt16LE(32, at + 6); // bits per pixel
  header.writeUInt32LE(shots[i].length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += shots[i].length;
});
fs.writeFileSync(path.join(out, 'favicon.ico'), Buffer.concat([header, ...shots]));
