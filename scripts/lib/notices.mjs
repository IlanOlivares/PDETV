// District notices, read from the existing Notices page on pdemud1.gov.
// Staff keep editing that page in Webflow; the lobby screen follows it.

import * as cheerio from 'cheerio';
import { clean, summarize, isSpanish, stripEmoji } from './text.mjs';

const IMPORTANT = /⚠|emergency|urgent|boil|outage|emergencia|urgente/i;

export function parseNotices(html, cfg) {
  const $ = cheerio.load(html);
  $('br').replaceWith('\n');

  const notices = [];
  $(cfg.selector).each((_, el) => {
    const node = $(el);
    if (node.hasClass('w-condition-invisible') || node.attr('style')?.includes('display:none')) return;

    const rawTitle = clean(node.find(cfg.titleSelector).first().text());
    if (!rawTitle) return;

    const en = [];
    const es = [];
    node.find(cfg.bodySelector).each((__, p) => {
      const text = clean($(p).text());
      if (!text) return;
      (isSpanish(text) ? es : en).push(text);
    });

    notices.push({
      title: stripEmoji(rawTitle),
      important: IMPORTANT.test(rawTitle),
      en: summarize(en.join('\n\n'), cfg.maxChars),
      es: summarize(es.join('\n\n'), cfg.maxChars),
    });
  });

  // Important notices first, otherwise keep the order staff set on the page.
  return notices
    .map((n, i) => ({ n, i }))
    .sort((a, b) => (b.n.important - a.n.important) || (a.i - b.i))
    .map(({ n }) => n)
    .slice(0, cfg.maxItems);
}

export async function fetchNotices(cfg, get) {
  const html = await get(cfg.url, 'text/html');
  // An empty list is allowed: staff may have cleared every notice.
  // The build log warns, in case the page structure changed instead.
  const notices = parseNotices(html, cfg);
  if (!notices.length) console.warn(`No notices matched "${cfg.selector}" on ${cfg.url}`);
  return notices;
}
