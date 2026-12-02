// Weather from the National Weather Service (api.weather.gov): free, no key,
// and the official source for El Paso forecasts and alerts.

import { sunTimes } from './solar.mjs';

const API = 'https://api.weather.gov';

// NWS icon codes → the display's small icon set.
const ICONS = {
  skc: 'clear', few: 'clear', hot: 'clear', cold: 'clear',
  sct: 'partly', bkn: 'mostly',
  ovc: 'cloudy',
  wind_skc: 'wind', wind_few: 'wind', wind_sct: 'wind', wind_bkn: 'wind', wind_ovc: 'wind',
  rain: 'rain', rain_showers: 'rain', rain_showers_hi: 'rain', fzra: 'rain', rain_fzra: 'rain', sleet: 'rain', rain_sleet: 'rain',
  tsra: 'storm', tsra_sct: 'storm', tsra_hi: 'storm', tornado: 'storm', hurricane: 'storm', tropical_storm: 'storm',
  snow: 'snow', rain_snow: 'snow', snow_sleet: 'snow', snow_fzra: 'snow', blizzard: 'snow',
  fog: 'fog',
  dust: 'haze', smoke: 'haze', haze: 'haze',
};

/** "https://api.weather.gov/icons/land/night/tsra_sct,40/tsra_sct,20?size=medium" → { icon: 'storm', night: true } */
export function iconFor(url = '') {
  const m = String(url).match(/\/(day|night)\/([a-z_]+)/);
  if (!m) return { icon: 'cloudy', night: false };
  return { icon: ICONS[m[2]] || 'cloudy', night: m[1] === 'night' };
}

const cToF = (c) => (c == null ? null : Math.round(c * 9 / 5 + 32));
const kmhToMph = (k) => (k == null ? null : Math.round(k * 0.621371));
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const compass = (deg) => (deg == null ? '' : COMPASS[Math.round(deg / 45) % 8]);
const dayKey = (iso, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(new Date(iso));

export function shapeWeather({ forecast, hourly, station, observation, alerts }, cfg, timeZone, now = new Date()) {
  const periods = forecast.properties.periods;
  const hours = hourly.properties.periods.filter((p) => Date.parse(p.endTime ?? p.startTime) > now.getTime());
  const obs = observation?.properties ?? {};

  // Current conditions: the station reading if it is recent, otherwise this hour's forecast.
  const obsFresh = obs.timestamp && now.getTime() - Date.parse(obs.timestamp) < 2 * 3_600_000 && obs.temperature?.value != null;
  const thisHour = hours[0] ?? hourly.properties.periods[0];
  const current = obsFresh
    ? {
        temp: cToF(obs.temperature.value),
        text: obs.textDescription || thisHour.shortForecast,
        ...iconFor(obs.icon || thisHour.icon),
        feelsLike: cToF(obs.heatIndex?.value ?? obs.windChill?.value),
        humidity: obs.relativeHumidity?.value == null ? null : Math.round(obs.relativeHumidity.value),
        wind: obs.windSpeed?.value == null ? null
          : kmhToMph(obs.windSpeed.value) === 0 ? 'Calm'
          : `${compass(obs.windDirection?.value)} ${kmhToMph(obs.windSpeed.value)} mph`.trim(),
        source: station,
      }
    : {
        temp: thisHour.temperature,
        text: thisHour.shortForecast,
        ...iconFor(thisHour.icon),
        feelsLike: null,
        humidity: thisHour.relativeHumidity?.value ?? null,
        wind: thisHour.windSpeed ? `${thisHour.windDirection} ${thisHour.windSpeed}`.trim() : null,
        source: 'NWS forecast',
      };
  if (current.feelsLike === current.temp) current.feelsLike = null;

  // Pair each daytime period with the night that follows it.
  const days = [];
  periods.forEach((p, i) => {
    if (p.isDaytime) {
      const night = periods[i + 1] && !periods[i + 1].isDaytime ? periods[i + 1] : null;
      days.push({
        date: dayKey(p.startTime, timeZone),
        name: p.name,
        high: p.temperature,
        low: night?.temperature ?? null,
        text: p.shortForecast,
        ...iconFor(p.icon),
        pop: Math.max(p.probabilityOfPrecipitation?.value ?? 0, night?.probabilityOfPrecipitation?.value ?? 0),
      });
    } else if (i === 0) {
      // Forecast starts tonight: today's high has passed.
      days.push({
        date: dayKey(p.startTime, timeZone),
        name: 'Tonight',
        high: null,
        low: p.temperature,
        text: p.shortForecast,
        ...iconFor(p.icon),
        pop: p.probabilityOfPrecipitation?.value ?? 0,
      });
    }
  });

  // Sunrise and sunset for today and tomorrow, so evenings can show the next sunrise.
  const today = dayKey(now.toISOString(), timeZone);
  const tomorrow = dayKey(new Date(now.getTime() + 86_400_000).toISOString(), timeZone);
  const sun = { today: sunTimes(today, cfg.latitude, cfg.longitude), tomorrow: sunTimes(tomorrow, cfg.latitude, cfg.longitude) };

  return {
    current,
    sun,
    today: days[0] ?? null,
    hourly: hours.slice(0, cfg.hours).map((h) => ({
      time: h.startTime,
      temp: h.temperature,
      ...iconFor(h.icon),
      pop: h.probabilityOfPrecipitation?.value ?? 0,
    })),
    daily: days.slice(0, cfg.days),
    // Only real, current alerts: NWS also publishes tests, exercises and cancellations.
    alerts: (alerts?.features ?? []).filter((a) => a.properties.status === 'Actual'
      && a.properties.messageType !== 'Cancel'
      && Date.parse(a.properties.ends || a.properties.expires || 0) > now.getTime()).map((a) => ({
      event: a.properties.event,
      headline: a.properties.headline,
      severity: a.properties.severity,
      ends: a.properties.ends || a.properties.expires,
    })),
  };
}

export async function fetchWeather(cfg, timeZone, get, now) {
  const json = async (url) => JSON.parse(await get(url, 'application/geo+json'));
  const point = `${cfg.latitude},${cfg.longitude}`;

  const points = await json(`${API}/points/${point}`);
  const { forecast: forecastUrl, forecastHourly, observationStations } = points.properties;

  const [forecast, hourly, stations, alerts] = await Promise.all([
    json(forecastUrl),
    json(forecastHourly),
    json(observationStations),
    json(`${API}/alerts/active?point=${point}`).catch(() => ({ features: [] })),
  ]);

  const stationId = stations.features?.[0]?.properties?.stationIdentifier;
  const station = stations.features?.[0]?.properties?.name ?? stationId;
  const observation = stationId
    ? await json(`${API}/stations/${stationId}/observations/latest`).catch(() => null)
    : null;

  return shapeWeather({ forecast, hourly, station, observation, alerts }, cfg, timeZone, now);
}
