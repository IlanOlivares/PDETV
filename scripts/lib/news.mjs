// Local headlines from station RSS feeds, filtered for a public lobby:
// local stories only, no crime or politics, nothing older than a few days.

import { XMLParser } from 'fast-xml-parser';
import { clean, similarity } from './text.mjs';

const parser = new XMLParser({ ignoreAttributes: true, processEntities: true, htmlEntities: true });
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const text = (v) => clean(typeof v === 'object' && v !== null ? v['#text'] ?? '' : v ?? '');

export function parseFeed(xml) {
  const doc = parser.parse(xml);
  return list(doc?.rss?.channel?.item).map((item) => {
    const time = Date.parse(text(item.pubDate));
    return {
      title: text(item.title),
      link: text(item.link),
      published: Number.isNaN(time) ? null : new Date(time).toISOString(),
      categories: list(item.category).map(text),
    };
  }).filter((i) => i.title && i.published); // skip, rather than fail on, an item with a bad date
}

function blocked(item, cfg) {
  const cats = item.categories.map((c) => c.toLowerCase());
  if (cfg.blockCategories.some((c) => cats.includes(c.toLowerCase()))) return true;
  const title = item.title.toLowerCase();
  return cfg.blockWords.some((w) => new RegExp(`\\b${w.toLowerCase()}\\b`).test(title));
}

export function selectNews(feeds, cfg, now = new Date()) {
  const oldest = now.getTime() - cfg.maxAgeHours * 3_600_000;
  const candidates = [];

  for (const { source, items } of feeds) {
    const required = (source.requireCategories || []).map((c) => c.toLowerCase());
    for (const item of items) {
      const cats = item.categories.map((c) => c.toLowerCase());
      if (required.length && !required.some((c) => cats.includes(c))) continue;
      if (Date.parse(item.published) < oldest || Date.parse(item.published) > now.getTime() + 3_600_000) continue;
      if (blocked(item, cfg)) continue;
      candidates.push({ title: item.title, source: source.name, published: item.published });
    }
  }

  candidates.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));

  // Two stations often cover the same story; keep the newest telling.
  const unique = [];
  for (const c of candidates) {
    if (!unique.some((p) => similarity(p.title, c.title) >= 0.5)) unique.push(c);
  }

  // Keep a mix of stations: cap each source first, then fill any open slots.
  const cap = cfg.maxPerSource ?? cfg.maxItems;
  const perSource = {};
  const picked = unique.filter((c) => {
    perSource[c.source] = (perSource[c.source] || 0) + 1;
    return perSource[c.source] <= cap;
  }).slice(0, cfg.maxItems);
  for (const c of unique) {
    if (picked.length >= cfg.maxItems) break;
    if (!picked.includes(c)) picked.push(c);
  }
  return picked.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
}

export async function fetchNews(cfg, get, now) {
  const feeds = [];
  const errors = [];
  await Promise.all(cfg.sources.map(async (source) => {
    try {
      feeds.push({ source, items: parseFeed(await get(source.url, 'application/rss+xml')) });
    } catch (err) {
      errors.push(`${source.name}: ${err.message}`);
    }
  }));
  if (!feeds.length) throw new Error(errors.join('; '));
  if (errors.length) console.warn(`News feeds skipped: ${errors.join('; ')}`);
  return selectNews(feeds, cfg, now);
}
