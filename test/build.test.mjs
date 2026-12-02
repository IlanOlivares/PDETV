import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { summarize, sentences, isSpanish, stripEmoji } from '../scripts/lib/text.mjs';
import { parseNotices } from '../scripts/lib/notices.mjs';
import { parseCareers } from '../scripts/lib/careers.mjs';
import { parseFeed, selectNews } from '../scripts/lib/news.mjs';
import { iconFor, shapeWeather } from '../scripts/lib/weather.mjs';

const config = JSON.parse(await readFile(new URL('../config.json', import.meta.url)));
const fixture = (f) => readFile(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const NOW = new Date('2026-11-13T21:40:00Z');

test('sentences do not break on abbreviations', () => {
  const s = sentences('Open 8:00 a.m. to 5:00 p.m. at 460 Bill Burnett Dr. today. Utility District No. 1 thanks you.');
  assert.equal(s.length, 2);
});

test('summaries drop salutations and stay under the limit', () => {
  const out = summarize('Dear Valued Customer,\nWe moved.\n\nSincerely,\nThe District', 300);
  assert.equal(out, 'We moved.');
  const long = summarize('A sentence that goes on. '.repeat(40), 120);
  assert.ok(long.length <= 120);
  assert.ok(long.endsWith('.'));
});

test('language and emoji helpers', () => {
  assert.ok(isSpanish('La oficina estará cerrada todo el día'));
  assert.ok(!isSpanish('The office will be closed all day'));
  assert.equal(stripEmoji('⚠️ Unauthorized ATV riding'), 'Unauthorized ATV riding');
});

test('notices: bilingual pairs, important first', async () => {
  const notices = parseNotices(await fixture('notices.html'), config.notices);
  assert.equal(notices.length, 5);
  assert.equal(notices[0].title, 'Unauthorized ATV riding');
  assert.ok(notices[0].important);
  const veterans = notices.find((n) => n.title.startsWith('Veterans Day'));
  assert.match(veterans.en, /^Office will be closed/);
  assert.match(veterans.es, /^La oficina estará cerrada/);
  notices.forEach((n) => assert.ok(n.en.length <= config.notices.maxChars));
});

test('news: local only, no crime or politics, no duplicates', async () => {
  const feeds = await Promise.all(config.news.sources.map(async (source, i) => ({
    source, items: parseFeed(await fixture(['ktsm.xml', 'kvia.xml'][i])),
  })));
  const news = selectNews(feeds, config.news, NOW);
  assert.ok(news.length > 0 && news.length <= config.news.maxItems);
  const titles = news.map((n) => n.title.toLowerCase()).join(' | ');
  for (const word of ['shooting', 'murder', 'arrested', 'accused', 'stabbing', 'election']) {
    assert.ok(!titles.includes(word), `"${word}" should be filtered`);
  }
  assert.equal(news.filter((n) => /boxing/i.test(n.title)).length <= 1, true);
  for (let i = 1; i < news.length; i += 1) assert.ok(news[i - 1].published >= news[i].published);
  const counts = news.reduce((m, n) => ({ ...m, [n.source]: (m[n.source] || 0) + 1 }), {});
  Object.values(counts).forEach((n) => assert.ok(n <= config.news.maxPerSource));
});

test('news: blocks exploitation and lawsuit stories', () => {
  const item = (title) => ({ title, link: '', published: '2026-12-02T15:00:00Z', categories: ['Local News'] });
  const feeds = [{ source: { name: 'Test', requireCategories: ['Local News'] }, items: [
    item('NMDOJ sues Musk, X over AI-generated child porn photos'),
    item('Collision at Loop 375 and Montana delays traffic'),
    item('Sunland Park welcomes in holidays with 2-night tree lighting'),
  ] }];
  const news = selectNews(feeds, config.news, new Date('2026-12-02T17:00:00Z'));
  assert.deepEqual(news.map((n) => n.title), ['Sunland Park welcomes in holidays with 2-night tree lighting']);
});

test('weather: icons and shaping', async () => {
  assert.deepEqual(iconFor('https://api.weather.gov/icons/land/night/tsra_sct,40/tsra_sct,20?size=medium'), { icon: 'storm', night: true });
  assert.deepEqual(iconFor('https://api.weather.gov/icons/land/day/skc?size=medium'), { icon: 'clear', night: false });

  const [forecast, hourly, observation] = await Promise.all(['forecast.json', 'hourly.json', 'observation.json'].map(async (f) => JSON.parse(await fixture(f))));
  const w = shapeWeather({ forecast, hourly, observation, station: 'KELP', alerts: { features: [] } }, config.weather, config.site.timeZone, NOW);
  assert.equal(w.current.temp, 61);          // 16 °C observed
  assert.equal(w.today.high, 73);
  assert.equal(w.today.low, 50);
  assert.equal(w.daily.length, 5);
  assert.equal(w.hourly.length, 6);
});

test('weather: stale observation falls back to the hourly forecast', async () => {
  const [forecast, hourly, observation] = await Promise.all(['forecast.json', 'hourly.json', 'observation.json'].map(async (f) => JSON.parse(await fixture(f))));
  observation.properties.timestamp = '2026-11-13T10:00:00Z';
  const w = shapeWeather({ forecast, hourly, observation, station: 'KELP' }, config.weather, config.site.timeZone, NOW);
  assert.equal(w.current.temp, 71);
  assert.equal(w.current.source, 'NWS forecast');
});

test('sun times land on the requested local day', async () => {
  const { sunTimes } = await import('../scripts/lib/solar.mjs');
  const { sunrise, sunset } = sunTimes('2026-11-13', 31.699, -106.261);
  const local = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Denver', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  assert.match(local(sunrise), /^11\/13, 6:3\d AM$/);
  assert.match(local(sunset), /^11\/13, 5:0\d PM$/);
});

test('careers: open roles only, with key facts and the apply address', async () => {
  const c = parseCareers(await fixture('careers.html'), config.careers);
  assert.deepEqual(c.jobs.map((j) => j.title), ['Customer Service Representative', 'Equipment & Facilities Maintenance Technician', 'Utility Technician']);
  assert.equal(c.email, 'hr@pdemud1.gov');
  const tech = c.jobs[1];
  assert.equal(tech.pay, '$23.00/hour');
  assert.equal(tech.type, 'Full-Time');
  assert.equal(tech.department, 'Operations / Facilities');
});

test('weather: only real, unexpired alerts reach the screen', async () => {
  const [forecast, hourly, observation] = await Promise.all(['forecast.json', 'hourly.json', 'observation.json'].map(async (f) => JSON.parse(await fixture(f))));
  const alert = (props) => ({ properties: { event: 'Flash Flood Warning', headline: 'x', severity: 'Severe', status: 'Actual', messageType: 'Alert', ends: '2026-11-14T03:00:00Z', ...props } });
  const alerts = { features: [
    alert({}),
    alert({ event: 'Test Message', status: 'Test' }),
    alert({ event: 'Cancelled', messageType: 'Cancel' }),
    alert({ event: 'Expired', ends: '2026-11-13T20:00:00Z' }),
  ] };
  const w = shapeWeather({ forecast, hourly, observation, station: 'KELP', alerts }, config.weather, config.site.timeZone, NOW);
  assert.deepEqual(w.alerts.map((a) => a.event), ['Flash Flood Warning']);
});

test('weather: still air reads as calm', async () => {
  const [forecast, hourly, observation] = await Promise.all(['forecast.json', 'hourly.json', 'observation.json'].map(async (f) => JSON.parse(await fixture(f))));
  observation.properties.windSpeed.value = 0;
  const w = shapeWeather({ forecast, hourly, observation, station: 'KELP' }, config.weather, config.site.timeZone, NOW);
  assert.equal(w.current.wind, 'Calm');
});

test('news: an item with a bad date is skipped, not fatal', () => {
  const xml = `<rss><channel>
    <item><title>Good story</title><pubDate>Fri, 13 Nov 2026 20:00:00 +0000</pubDate></item>
    <item><title>Broken date</title><pubDate>not a date</pubDate></item>
  </channel></rss>`;
  assert.deepEqual(parseFeed(xml).map((i) => i.title), ['Good story']);
});
