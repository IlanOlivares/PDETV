#!/usr/bin/env node
// Builds public/data.json for the lobby display.
//
//   npm run build                 live sources (what the GitHub Action runs)
//   npm run build:fixtures        saved sample data in test/fixtures, no network
//
// Each section is fetched on its own. If one source is down, that section keeps
// its last good copy (from the live site, or the local file) and is marked stale,
// so the screen never goes blank because one feed hiccuped.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { fetchWeather } from './lib/weather.mjs';
import { fetchNotices } from './lib/notices.mjs';
import { fetchNews } from './lib/news.mjs';
import { fetchCareers } from './lib/careers.mjs';
import QRCode from 'qrcode';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public');
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };

const config = JSON.parse(await readFile(path.join(ROOT, 'config.json'), 'utf8'));
const fixturesDir = flag('--fixtures');
const now = flag('--now') ? new Date(flag('--now')) : new Date();

// ── Fetching ────────────────────────────────────────────────────────────────

async function liveGet(url, accept, attempt = 1) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': config.site.userAgent, Accept: accept },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.text();
  } catch (err) {
    if (attempt >= 3) throw err;
    await new Promise((r) => setTimeout(r, attempt * 2000));
    return liveGet(url, accept, attempt + 1);
  }
}

async function fixtureGet(url) {
  const index = JSON.parse(await readFile(path.join(fixturesDir, 'index.json'), 'utf8'));
  const file = index[url];
  if (!file) throw new Error(`No fixture for ${url}`);
  return readFile(path.join(fixturesDir, file), 'utf8');
}

const get = fixturesDir ? fixtureGet : liveGet;

// ── Last good data ──────────────────────────────────────────────────────────

async function previousData() {
  const url = process.env.PREVIOUS_DATA_URL;
  if (url && !fixturesDir) {
    try { return JSON.parse(await liveGet(`${url}?t=${Date.now()}`, 'application/json')); } catch { /* fall through */ }
  }
  const local = path.join(OUT, 'data.json');
  if (existsSync(local)) {
    try { return JSON.parse(await readFile(local, 'utf8')); } catch { /* ignore */ }
  }
  return null;
}

async function section(name, load, previous) {
  try {
    const data = await load();
    return { data, status: { ok: true, updatedAt: now.toISOString() } };
  } catch (err) {
    console.error(`✗ ${name}: ${err.message}`);
    return {
      data: previous?.[name] ?? null,
      status: { ok: false, updatedAt: previous?.status?.[name]?.updatedAt ?? null, error: err.message },
    };
  }
}

async function saveLogo() {
  if (fixturesDir) return;
  try {
    const res = await fetch(config.site.logoUrl, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await writeFile(path.join(OUT, 'logo.png'), Buffer.from(await res.arrayBuffer()));
  } catch (err) {
    console.warn(`Logo not refreshed (${err.message}); keeping the existing file.`);
  }
}

async function saveQr(url, file) {
  if (!url) return;
  const svg = await QRCode.toString(url, {
    type: 'svg', margin: 0, errorCorrectionLevel: 'M',
    color: { dark: '#00205cff', light: '#00000000' },
  });
  await writeFile(path.join(OUT, file), svg);
}

// ── Build ───────────────────────────────────────────────────────────────────

const previous = await previousData();
const tz = config.site.timeZone;

const [weather, notices, news, careers] = await Promise.all([
  section('weather', () => fetchWeather(config.weather, tz, get, now), previous),
  section('notices', () => fetchNotices(config.notices, get), previous),
  section('news', () => fetchNews(config.news, get, now), previous),
  section('careers', () => fetchCareers(config.careers, get), previous),
  saveLogo(),
  saveQr(config.display.info?.payUrl, 'pay-qr.svg'),
  saveQr(config.careers?.url, 'careers-qr.svg'),
]);

// A fingerprint of the display code. Screens compare it on every check and
// reload themselves when a new design is deployed.
const hash = createHash('sha256');
for (const file of ['index.html', 'styles.css', 'app.js', 'sw.js']) {
  hash.update(await readFile(path.join(OUT, file)));
}

const data = {
  version: 1,
  build: hash.digest('hex').slice(0, 12),
  generatedAt: now.toISOString(),
  site: { name: config.site.name, fullName: config.site.fullName, timeZone: tz },
  display: config.display,
  weather: weather.data,
  notices: notices.data ?? [],
  news: news.data ?? [],
  careers: careers.data ?? null,
  status: { weather: weather.status, notices: notices.status, news: news.status, careers: careers.status },
};

await mkdir(OUT, { recursive: true });
await writeFile(path.join(OUT, 'data.json'), `${JSON.stringify(data, null, 2)}\n`);

const summary = [
  `weather ${weather.status.ok ? '✓' : '✗'}`,
  `notices ${notices.status.ok ? '✓' : '✗'} (${data.notices.length})`,
  `news ${news.status.ok ? '✓' : '✗'} (${data.news.length})`,
  `careers ${careers.status.ok ? '✓' : '✗'} (${data.careers?.jobs.length ?? 0})`,
].join('  ');
console.log(`data.json written · ${summary}`);

// Fail the run only if nothing at all could be built.
if (!weather.data && !data.notices.length && !data.news.length) process.exit(1);
