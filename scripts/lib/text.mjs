// Text helpers shared by the notice and news parsers.

const ABBREVIATIONS = [
  'No', 'a.m', 'p.m', 'Dr', 'Blvd', 'St', 'Ave', 'Rd', 'Ct', 'Mr', 'Mrs', 'Ms', 'Jr', 'Sr',
  'U.S', 'Inc', 'Co', 'Corp', 'Dept', 'Gov', 'Sra', 'Ud', 'Uds', 'Av', 'etc', 'vs',
];

/** Collapse whitespace inside lines, keep line breaks, drop zero-width characters. */
export function clean(text = '') {
  return String(text)
    .replace(/[​-‍﻿]/g, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Split prose into sentences without breaking on common abbreviations ("No. 1", "8:00 a.m."). */
export function sentences(text) {
  let guarded = text;
  ABBREVIATIONS.forEach((abbr, i) => {
    const pattern = new RegExp(`\\b${abbr.replace(/\./g, '\\.')}\\.`, 'g');
    guarded = guarded.replace(pattern, `${abbr}\u0000${i}\u0000`);
  });
  const parts = guarded.match(/[^.!?]+(?:[.!?]+["”’)]*|$)(?:\s+|$)/g) || [guarded];
  return parts
    .map((s) => s.replace(/\u0000\d+\u0000/g, '.').trim())
    .filter(Boolean);
}

/**
 * Shorten a notice for a screen read from across a room.
 * Drops salutations and sign-offs, keeps whole paragraphs while they fit,
 * and falls back to whole sentences. Never cuts mid-word.
 */
export function summarize(text, max = 300) {
  let body = clean(text)
    .replace(/^(dear|estimad[oa]s?|querid[oa]s?)\b[^\n]*\n+/i, '')
    .replace(/\n+(sincerely|atentamente|thank you,|regards)[,\s\S]*$/i, '')
    .replace(/\/\s*$/gm, '')
    .trim();
  if (!body) return '';
  if (body.length <= max) return body;

  const paragraphs = body.split(/\n\s*\n/);
  let out = '';
  for (const para of paragraphs) {
    const next = out ? `${out}\n\n${para}` : para;
    if (next.length > max) break;
    out = next;
  }
  if (out) return out;

  // First paragraph alone is too long: keep whole sentences.
  for (const sentence of sentences(paragraphs[0].replace(/\n/g, ' '))) {
    const next = out ? `${out} ${sentence}` : sentence;
    if (next.length > max) break;
    out = next;
  }
  if (out) return out;

  return `${paragraphs[0].slice(0, max).replace(/\s+\S*$/, '')}…`;
}

const SPANISH = /\b(el|la|los|las|del|de|que|para|por|está|estará|estarán|una|un|su|sus|con|y|en|gracias|oficina|horario)\b/gi;
const ENGLISH = /\b(the|and|of|to|is|will|be|for|with|our|your|you|office|please|thank)\b/gi;

/** Rough language guess for the site's bilingual notices. */
export function isSpanish(text) {
  const es = (text.match(SPANISH) || []).length;
  const en = (text.match(ENGLISH) || []).length;
  return es > en;
}

/** Remove emoji and pictographs from a heading. */
export function stripEmoji(text) {
  return text
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function wordSet(text) {
  return new Set(
    text.toLowerCase().replace(/[^a-z0-9áéíóúñ\s]/g, ' ').split(/\s+/).filter((w) => w.length > 3),
  );
}

/** Share of words two headlines have in common (0–1). */
export function similarity(a, b) {
  const A = wordSet(a);
  const B = wordSet(b);
  if (!A.size || !B.size) return 0;
  let shared = 0;
  A.forEach((w) => { if (B.has(w)) shared += 1; });
  return shared / Math.min(A.size, B.size);
}
