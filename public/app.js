// Paseo del Este MUD — lobby display
// Rotates notices, weather and local headlines. Built to run unattended for months:
// it checks for new data every few minutes, picks up design changes on its own,
// keeps working through internet drops, and reloads itself nightly as a safety net.

const DATA_URL = 'data.json';
const $ = (sel, root = document) => root.querySelector(sel);

const state = {
  data: null,
  pending: null,      // newer data, applied at the end of the current cycle
  build: null,        // build id of the code this page loaded with
  slides: [],
  index: -1,
  timer: null,
  paused: false,
  pinned: location.hash.slice(1) || null, // e.g. #weather shows only that slide (for review)
  lastReloadDay: null,
  cycle: 0,           // counts full rotations; picks which tip to show
};

// ── Formatting ──────────────────────────────────────────────────────────────

// A preview build freezes "now" at its snapshot time, so sample data never looks stale.
const clockNow = () => (state.data?.preview ? Date.parse(state.data.generatedAt) : Date.now());

const tz = () => state.data?.site?.timeZone || 'America/Denver';
const fmt = (opts, locale = 'en-US') => new Intl.DateTimeFormat(locale, { timeZone: tz(), ...opts });
const lower = (s) => s.replace(/\s?([AP])M/, (_, x) => ` ${x.toLowerCase()}m`);

const timeOf = (d) => lower(fmt({ hour: 'numeric', minute: '2-digit' }).format(d));
const hourOf = (d) => lower(fmt({ hour: 'numeric' }).format(d));
const dayKey = (d) => fmt({ year: 'numeric', month: '2-digit', day: '2-digit' }, 'en-CA').format(d);

function ago(iso) {
  const min = Math.round((clockNow() - Date.parse(iso)) / 60000);
  if (min < 5) return 'Just now';
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  return hr < 48 ? 'Yesterday' : fmt({ weekday: 'long' }).format(new Date(iso));
}

function dayNames(day) {
  const date = new Date(`${day.date}T12:00:00Z`);
  const opts = { weekday: 'long', timeZone: 'UTC' };
  if (day.date === dayKey(new Date(clockNow()))) {
    return day.high == null ? ['Tonight', 'Esta noche'] : ['Today', 'Hoy'];
  }
  return [
    new Intl.DateTimeFormat('en-US', opts).format(date),
    new Intl.DateTimeFormat('es-MX', opts).format(date),
  ];
}

// ── Office hours ────────────────────────────────────────────────────────────

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAYS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const hm = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const hmLabel = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };

function officeStatus(now) {
  const office = state.data?.display?.office;
  if (!office) return null;
  const parts = Object.fromEntries(fmt({ year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }, 'en-CA').formatToParts(now).map((p) => [p.type, p.value]));
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  const base = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
  const closures = Object.fromEntries((office.closures || []).map((c) => [c.date, c]));

  const day = (k) => {
    const d = new Date(base + k * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    const regular = office.hours[d.getUTCDay()];
    const closure = closures[key];
    // A closure with "closes" is an early close: open as usual, shut at that time.
    const hours = !closure ? regular : closure.closes && regular ? [regular[0], closure.closes] : null;
    return { key, weekday: d.getUTCDay(), hours };
  };

  const today = day(0);
  if (today.hours && minutes >= hm(today.hours[0]) && minutes < hm(today.hours[1])) {
    return { open: true, en: 'Office open', es: 'Oficina abierta', sub: `Until ${hmLabel(today.hours[1])} · Hasta las ${hmLabel(today.hours[1])}` };
  }
  for (let k = 0; k < 15; k += 1) {
    const d = day(k);
    if (!d.hours || (k === 0 && minutes >= hm(d.hours[0]))) continue;
    const time = hmLabel(d.hours[0]);
    const when = k === 0 ? ['today', 'hoy'] : k === 1 ? ['tomorrow', 'mañana'] : [WEEKDAYS[d.weekday], `el ${WEEKDAYS_ES[d.weekday]}`];
    const reason = closures[today.key]?.label ? ` · ${closures[today.key].label}` : '';
    return { open: false, en: `Office closed${reason}`, es: 'Oficina cerrada', sub: `Opens ${when[0]} ${time} · Abre ${when[1]} a las ${time}` };
  }
  return { open: false, en: 'Office closed', es: 'Oficina cerrada', sub: '' };
}

const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const deg = (n) => (n == null ? '–' : `${n}°`);

// ── Icons ───────────────────────────────────────────────────────────────────

const CLOUD = 'M18 46h28a8 8 0 0 0 0-16 13 13 0 0 0-25-3 9.5 9.5 0 0 0-3 19z';
const UP = 'transform="translate(0 -6)"';
const rays = (cx, cy, r1, r2, skip = []) => Array.from({ length: 8 }, (_, i) => {
  if (skip.includes(i)) return '';
  const a = (i * Math.PI) / 4;
  const p = (r) => `${(cx + Math.cos(a) * r).toFixed(1)} ${(cy + Math.sin(a) * r).toFixed(1)}`;
  return `M${p(r1)}L${p(r2)}`;
}).join('');
const sun = (cx, cy, r, skip) => `<g class="sun"><circle cx="${cx}" cy="${cy}" r="${r}"/><path d="${rays(cx, cy, r + 5, r + 10, skip)}"/></g>`;
const moon = (s = 1, x = 0, y = 0) => `<path class="sun" transform="translate(${x} ${y}) scale(${s})" d="M44 38A16 16 0 0 1 26 16a17 17 0 1 0 18 22z"/>`;

const ICONS = {
  clear: (night) => (night ? moon() : sun(32, 32, 10)),
  partly: (night) => `${night ? moon(.62, 4, 2) : sun(24, 24, 7, [0, 1, 2])}<path d="${CLOUD}" transform="translate(4 4)"/>`,
  cloudy: () => `<path d="${CLOUD}"/>`,
  rain: () => `<path d="${CLOUD}" ${UP}/><path class="drop" d="M24 46l-3 8M33 46l-3 8M42 46l-3 8"/>`,
  storm: () => `<path d="${CLOUD}" ${UP}/><path class="sun" d="M35 42l-6 9h7l-5 9"/>`,
  snow: () => `<path d="${CLOUD}" ${UP}/><circle class="dot" cx="24" cy="50" r="1.8"/><circle class="dot" cx="33" cy="55" r="1.8"/><circle class="dot" cx="42" cy="50" r="1.8"/>`,
  fog: () => '<path d="M14 24h36M10 32h44M14 40h36M20 48h24"/>',
  wind: () => '<path d="M10 26h28a6 6 0 1 0-6-6M10 36h38a6 6 0 1 1-6 6M10 46h20"/>',
  haze: () => `${sun(32, 26, 8, [1, 2, 3])}<path d="M12 44h40M18 52h28"/>`,
};
ICONS.mostly = ICONS.partly;

const icon = (w) => `<svg class="icon" viewBox="0 0 64 64" aria-hidden="true">${(ICONS[w?.icon] || ICONS.cloudy)(w?.night)}</svg>`;

// ── Slides ──────────────────────────────────────────────────────────────────

const eyebrow = (en, es, count = '') =>
  `<div class="eyebrow"><span>${en} <span class="es">· ${es}</span></span><span class="count">${count}</span></div>`;

function minutesSince(iso) { return iso ? (clockNow() - Date.parse(iso)) / 60000 : Infinity; }

// Alerts still in effect, from weather data under 3 hours old. Checked on the screen too,
// so an alert drops off when it expires even if new data is slow to arrive.
function activeAlerts(data) {
  if (minutesSince(data.status?.weather?.updatedAt) >= 180) return [];
  return (data.weather?.alerts || []).filter((a) => !a.ends || Date.parse(a.ends) > clockNow());
}

function staleNote(section) {
  const s = state.data.status?.[section];
  if (!s || s.ok || !s.updatedAt) return '';
  return `<p class="note">Last updated ${timeOf(new Date(s.updatedAt))}</p>`;
}

function sunLabel(sun) {
  if (!sun?.today?.sunrise) return null;
  const now = clockNow();
  if (now < Date.parse(sun.today.sunrise)) return ['Sunrise', timeOf(new Date(sun.today.sunrise))];
  if (now < Date.parse(sun.today.sunset)) return ['Sunset', timeOf(new Date(sun.today.sunset))];
  return sun.tomorrow?.sunrise ? ['Sunrise', timeOf(new Date(sun.tomorrow.sunrise))] : null;
}

// Each day's low–high span on one scale for the whole week, tinted cool to warm.
function rangeBar(day, days) {
  const temps = days.flatMap((d) => [d.low, d.high]).filter((t) => t != null);
  const min = Math.min(...temps);
  const span = Math.max(...temps) - min || 1;
  const lo = day.low ?? day.high;
  const hi = day.high ?? day.low;
  if (lo == null) return '';
  const left = ((lo - min) / span) * 100;
  const width = Math.max(((hi - lo) / span) * 100, 3);
  const size = (100 / width) * 100;
  const pos = width >= 100 ? 0 : (left / (100 - width)) * 100;
  return `<div class="range"><span style="left:${left.toFixed(1)}%;width:${width.toFixed(1)}%;background-size:${size.toFixed(1)}% 100%;background-position:${pos.toFixed(1)}% 0"></span></div>`;
}

const SECTIONS = { alert: 'Alert', notices: 'Notices', weather: 'Weather', forecast: 'Forecast', news: 'News', careers: 'Careers', tip: 'Did you know?', info: 'Office' };

function renderSections(active, seconds, running) {
  const ids = state.sectionIds || [];
  $('#sections').innerHTML = ids.length > 1 ? ids.map((id) => `<span class="section${id === active ? ' is-active' : ''}"${id === active && running ? ` style="--dur:${seconds}s"` : ''}>${SECTIONS[id] || id}<i${id === active && running ? ' class="is-running"' : ''}></i></span>`).join('') : '';
}

function buildSlides(data) {
  const secs = data.display.seconds;
  const slides = [];
  const w = data.weather;
  const weatherAge = minutesSince(data.status?.weather?.updatedAt);
  const newsAge = minutesSince(data.status?.news?.updatedAt);

  // Severe weather comes first and is repeated on every slide by the alert band.
  activeAlerts(data).forEach((a) => slides.push({
    id: 'alert', seconds: secs.alert, className: 'alert',
    html: `${eyebrow('Weather alert', 'Alerta del tiempo')}
      <h1>${esc(a.event)}</h1><p>${esc(a.headline || '')}</p>
      <p class="note">National Weather Service</p>`,
  }));

  data.notices.forEach((n, i) => slides.push({
    id: 'notices', seconds: secs.notice, className: `notice${n.important ? ' is-important' : ''}`, fit: '.notice-body',
    html: `${eyebrow(n.important ? 'Important notice' : 'Notice', n.important ? 'Aviso importante' : 'Aviso', data.notices.length > 1 ? `${i + 1} / ${data.notices.length}` : '')}
      <h1>${esc(n.title)}</h1>
      <div class="notice-body">${n.en ? `<p>${esc(n.en)}</p>` : ''}${n.es ? `<p lang="es">${esc(n.es)}</p>` : ''}</div>`,
  }));

  // Weather older than 6 hours is worse than none.
  if (w?.current && weatherAge < 360) {
    const c = w.current;
    const meta = [
      w.today && ['High / Low', `${deg(w.today.high)} / ${deg(w.today.low)}`],
      c.feelsLike != null && ['Feels like', deg(c.feelsLike)],
      c.humidity != null && ['Humidity', `${c.humidity}%`],
      c.wind && ['Wind', esc(c.wind)],
    ].filter(Boolean);
    const sun = sunLabel(w.sun);
    if (sun) meta.splice(Math.min(2, meta.length), 0, sun);
    meta.length = Math.min(meta.length, 4);

    slides.push({
      id: 'weather', seconds: secs.weather, className: 'weather',
      html: `${eyebrow('Weather now', 'Clima actual', 'El Paso')}
        <div class="now">
          <div class="now-main">
            <div class="now-reading">${icon(c)}<div class="now-temp">${c.temp ?? '–'}<sup>°F</sup></div></div>
            <div class="now-text">${esc(c.text)}</div>
            <div class="now-meta">${meta.map(([k, v]) => `<div><b>${k}</b>${v}</div>`).join('')}</div>
          </div>
          <div class="hours">
            <h2>Next hours · Próximas horas</h2>
            ${w.hourly.map((h) => `<div class="hour">
              <span class="hour-time">${hourOf(new Date(h.time))}</span>${icon(h)}
              <span class="hour-temp">${deg(h.temp)}</span>
              <span class="hour-pop">${h.pop >= 20 ? `${h.pop}%` : ''}</span></div>`).join('')}
          </div>
        </div>${staleNote('weather')}`,
    });

    slides.push({
      id: 'forecast', seconds: secs.forecast, className: 'forecast',
      html: `${eyebrow(`${w.daily.length}-day forecast`, `Pronóstico de ${w.daily.length} días`, 'El Paso')}
        <div class="days">${w.daily.map((d) => {
          const [en, es] = dayNames(d);
          const range = rangeBar(d, w.daily);
          return `<div class="day">
            <div class="day-name">${en}</div><div class="day-es">${es}</div>
            ${icon(d)}
            <div class="day-temps">${d.high != null ? `${d.high}° ` : ''}<span>${deg(d.low)}</span></div>
            ${range}
            <div class="day-text">${esc(d.text)}</div>
            <div class="day-pop">${d.pop >= 20 ? `${d.pop}% rain` : ''}</div></div>`;
        }).join('')}</div>${staleNote('weather')}`,
    });
  }

  // Headlines older than a day are no longer news.
  if (data.news.length && newsAge < 1440) {
    const per = data.display.newsPerSlide;
    const pages = Math.ceil(data.news.length / per);
    for (let p = 0; p < pages; p += 1) {
      const items = data.news.slice(p * per, p * per + per);
      slides.push({
        id: 'news', seconds: secs.news, className: 'news', fit: '.headlines',
        html: `${eyebrow('Local news', 'Noticias locales', pages > 1 ? `${p + 1} / ${pages}` : '')}
          <ul class="headlines">${items.map((n) => `<li class="headline">
            <h2>${esc(n.title)}</h2><p>${esc(n.source)} &nbsp;·&nbsp; ${ago(n.published)}</p></li>`).join('')}</ul>`,
      });
    }
  }

  // Open positions from pdemud1.gov/careers: titles and key facts only; the QR code has the details.
  const jobs = data.careers?.jobs || [];
  if (jobs.length && minutesSince(data.status?.careers?.updatedAt) < 2880) {
    const c = data.careers;
    slides.push({
      id: 'careers', seconds: secs.careers, className: 'careers',
      html: `${eyebrow('Now hiring', 'Estamos contratando', `${jobs.length} open position${jobs.length > 1 ? 's' : ''}`)}
        <div class="careers-grid">
          <div>
            <h1>Join our team <span lang="es">Únase a nuestro equipo</span></h1>
            <ul class="jobs">${jobs.map((j) => `<li>
              <h2>${esc(j.title)}</h2>
              ${[j.type, j.pay, j.department].filter(Boolean).length ? `<p>${[j.type, j.pay, j.department].filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ')}</p>` : ''}
            </li>`).join('')}</ul>
            ${c.email ? `<p class="apply">To apply, email your résumé to <b>${esc(c.email)}</b><span lang="es">Para solicitar, envíe su currículum a ${esc(c.email)}</span></p>` : ''}
          </div>
          <figure class="qr-card">
            <img src="careers-qr.svg" alt="" onerror="this.closest('figure').remove()">
            <figcaption><b>Full job details</b><span lang="es">Detalles de cada puesto</span>
            <small>Scan with your phone camera<br>Escanee con la cámara</small></figcaption>
          </figure>
        </div>`,
    });
  }

  // One tip per rotation, so the cycle stays short and the tips take turns.
  const tips = data.display.tips || [];
  if (tips.length) {
    const n = state.cycle % tips.length;
    const t = tips[n];
    slides.push({
      id: 'tip', seconds: secs.tip, className: 'tip', fit: '.tip-body',
      html: `${eyebrow('Did you know?', '¿Sabía usted?', `${n + 1} / ${tips.length}`)}
        <div class="tip-grid">
          <h1>${esc(t.title)}<span lang="es">${esc(t.titleEs)}</span></h1>
          <div class="tip-body"><p>${esc(t.en)}</p><p lang="es">${esc(t.es)}</p></div>
        </div>`,
    });
  }

  const info = data.display.info;
  if (info) {
    slides.push({
      id: 'info', seconds: secs.info, className: 'info',
      html: `${eyebrow('District office', 'Oficina del distrito')}
        <div class="info-grid">
          <div>
            <h1>${esc(info.title)} <span lang="es">${esc(info.titleEs)}</span></h1>
            <dl>${info.lines.map((l) => `<dt>${esc(l.label)}<small lang="es">${esc(l.labelEs)}</small></dt><dd>${esc(l.value)}</dd>`).join('')}</dl>
          </div>
          ${info.payUrl ? `<figure class="qr-card">
            <img src="pay-qr.svg" alt="" onerror="this.closest('figure').remove()">
            <figcaption><b>${esc(info.payLabel)}</b><span lang="es">${esc(info.payLabelEs)}</span>
            <small>Scan with your phone camera<br>Escanee con la cámara</small></figcaption>
          </figure>` : ''}
        </div>`,
    });
  }

  state.sectionIds = [...new Set(slides.map((s) => s.id))];
  const pinned = state.pinned && slides.filter((s) => s.id === state.pinned);
  return pinned?.length ? pinned : slides;
}

// ── Rotation ────────────────────────────────────────────────────────────────

function fit(el) {
  // Shrink long notices until they fit; never below 70% of the design size.
  const base = parseFloat(getComputedStyle(el).fontSize);
  let scale = 1;
  while (el.scrollHeight > el.clientHeight + 2 && scale > 0.7) {
    scale -= 0.04;
    el.style.fontSize = `${base * scale}px`;
  }
}

function show(i) {
  const stage = $('#stage');
  const slide = state.slides[i];
  if (!slide) return;

  const el = document.createElement('section');
  el.className = `slide ${slide.className}`;
  el.innerHTML = slide.html;
  stage.append(el);
  if (slide.fit) fit($(slide.fit, el));

  // Clear every other slide, not just the visible one. Background tabs pause animation
  // frames, so slides can pile up unactivated; this keeps exactly one on stage.
  stage.querySelectorAll('.slide').forEach((old) => {
    if (old === el) return;
    old.classList.remove('is-active');
    old.classList.add('is-leaving');
    setTimeout(() => old.remove(), 900);
  });
  void el.offsetWidth; // commit the starting style so the entrance still animates
  el.classList.add('is-active');

  renderSections(slide.id, slide.seconds, !state.paused && state.slides.length > 1);

  document.body.classList.toggle('on-alert', slide.id === 'alert');
  state.index = i;
  clearTimeout(state.timer);
  if (!state.paused && state.slides.length > 1) state.timer = setTimeout(next, slide.seconds * 1000);
}

function next(step = 1) {
  let i = state.index + step;
  if (i >= state.slides.length || i < 0) {
    // End of a cycle: the moment to apply new data or new code. A new design reloads the
    // page; if that can't happen right now (offline), keep rotating with the new data.
    if (state.pending?.build && state.build && state.pending.build !== state.build) reload();
    if (state.pending) { state.data = state.pending; state.pending = null; }
    renderChrome(); // re-check alerts every cycle, so an expired one leaves the band
    state.cycle += 1;
    state.slides = buildSlides(state.data);
    i = step > 0 ? 0 : state.slides.length - 1;
  }
  show(i);
}

// ── Chrome: clock, alert band, footer ───────────────────────────────────────

function tick() {
  const now = new Date();
  $('#clock-time').textContent = timeOf(now);
  $('#clock-date').textContent = `${fmt({ weekday: 'long', month: 'long', day: 'numeric' }).format(now)}  ·  ${fmt({ weekday: 'long', day: 'numeric', month: 'long' }, 'es-MX').format(now)}`;

  const status = officeStatus(now);
  const el = $('#status');
  el.hidden = !status;
  if (status) {
    el.classList.toggle('is-open', status.open);
    $('#status-text').textContent = `${status.en} · ${status.es}`;
    $('#status-sub').textContent = status.sub;
  }

  if (state.data) {
    const age = minutesSince(state.data.generatedAt);
    const updated = $('#updated');
    updated.textContent = `Updated ${timeOf(new Date(state.data.generatedAt))}`;
    updated.classList.toggle('is-stale', age > state.data.display.staleMinutes);

    // Nightly safety reload.
    const [h, m] = state.data.display.reloadAt.split(':').map(Number);
    const parts = Object.fromEntries(fmt({ hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now).map((p) => [p.type, p.value]));
    if (Number(parts.hour) === h && Number(parts.minute) === m && state.lastReloadDay !== dayKey(now)) {
      state.lastReloadDay = dayKey(now);
      reload();
    }
  }
}

function renderChrome() {
  const alerts = activeAlerts(state.data);
  const band = $('#alert-band');
  band.hidden = !alerts.length;
  band.textContent = alerts.map((a) => `${a.event}${a.ends ? ` until ${timeOf(new Date(a.ends))}` : ''}`).join('   ·   ');
  tick();
}

// ── Data ────────────────────────────────────────────────────────────────────

async function load() {
  const res = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function poll() {
  try {
    const data = await load();
    if (data.generatedAt !== (state.pending || state.data)?.generatedAt) state.pending = data;
  } catch { /* offline: keep showing what we have */ }
  // A single slide never reaches the end of a cycle, so apply new data now.
  if (state.pending && state.slides.length <= 1 && !state.paused) next();
}

async function reload() {
  // Only reload when the page can actually be fetched, so the screen never lands on an error.
  try {
    const res = await fetch(`index.html?t=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) location.reload();
  } catch { /* stay put */ }
}

// ── Kiosk niceties ──────────────────────────────────────────────────────────

async function keepAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* not supported or not allowed */ }
}

function keys(e) {
  if (e.key === 'ArrowRight') next(1);
  else if (e.key === 'ArrowLeft') next(-1);
  else if (e.key === ' ') { state.paused = !state.paused; show(state.index); }
}

// ── Start ───────────────────────────────────────────────────────────────────

async function start() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  tick();
  const clock = setInterval(tick, 1000);
  for (let attempt = 0; !state.data; attempt += 1) {
    try { state.data = await load(); } catch { await new Promise((r) => setTimeout(r, Math.min(30, 2 ** attempt) * 1000)); }
  }
  state.build = state.data.build ?? null;

  renderChrome();
  state.slides = buildSlides(state.data);
  if (state.pinned) state.paused = true;
  show(0);

  void clock;
  setInterval(poll, state.data.display.pollMinutes * 60_000);
  keepAwake();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    keepAwake();
    show(state.index); // redraw cleanly after the tab or screen was hidden
  });
  document.addEventListener('keydown', keys);
  addEventListener('hashchange', () => {
    state.pinned = location.hash.slice(1) || null;
    state.paused = !!state.pinned;
    state.slides = buildSlides(state.data);
    show(0);
  });
}

start();
