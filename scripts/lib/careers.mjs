// Open positions, read from the Careers page on pdemud1.gov.
// Postings marked hidden in Webflow (filled roles) are skipped.

import * as cheerio from 'cheerio';
import { clean } from './text.mjs';

const FACTS = {
  department: /^department$/i,
  type: /^(employment type|job type|type|schedule)$/i,
  pay: /^(salary|pay|pay rate|wage|compensation)$/i,
};

export function parseCareers(html, cfg) {
  const $ = cheerio.load(html);
  $('br').replaceWith('\n');

  const intro = clean($(cfg.introSelector).first().text());
  const email = intro.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0] || cfg.applyEmail;

  const jobs = [];
  $(cfg.selector).each((_, el) => {
    const node = $(el);
    if (node.hasClass(cfg.hiddenClass) || node.hasClass('w-condition-invisible')) return;

    const title = clean(node.find(cfg.titleSelector).first().text()).replace(/^job title:\s*/i, '');
    if (!title) return;

    // Pull "Label: value" lines such as "Salary: $23.00/hour" or "Employment Type: Full-Time".
    const facts = {};
    node.find('p').each((__, p) => {
      clean($(p).text()).split('\n').forEach((line) => {
        const m = line.match(/^([A-Za-z &]+):\s*(.{1,60})$/);
        if (!m) return;
        const key = Object.keys(FACTS).find((k) => FACTS[k].test(m[1].trim()));
        if (key && !facts[key]) facts[key] = m[2].trim();
      });
    });

    jobs.push({ title, ...facts });
  });

  return { jobs: jobs.slice(0, cfg.maxItems), email, url: cfg.url };
}

export async function fetchCareers(cfg, get) {
  return parseCareers(await get(cfg.url, 'text/html'), cfg);
}
