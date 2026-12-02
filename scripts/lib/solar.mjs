// Sunrise and sunset from the standard sunrise equation (accurate to about a minute).
// Computed locally, so it needs no extra service.

const rad = Math.PI / 180;
const toDate = (jd) => new Date((jd - 2440587.5) * 86_400_000);

/** dateKey "YYYY-MM-DD" (local calendar day) → { sunrise, sunset } as ISO strings. */
export function sunTimes(dateKey, latitude, longitude) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const jdMidnight = Date.UTC(y, m - 1, d) / 86_400_000 + 2440587.5;
  const n = Math.ceil(jdMidnight - 2451545 + 0.0008);

  const jStar = n - longitude / 360;
  const M = (357.5291 + 0.98560028 * jStar) % 360;
  const C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
  const lambda = (M + C + 180 + 102.9372) % 360;
  const transit = 2451545 + jStar + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * lambda * rad);

  const sinDec = Math.sin(lambda * rad) * Math.sin(23.4397 * rad);
  const cosDec = Math.cos(Math.asin(sinDec));
  const cosHour = (Math.sin(-0.833 * rad) - Math.sin(latitude * rad) * sinDec) / (Math.cos(latitude * rad) * cosDec);
  if (cosHour < -1 || cosHour > 1) return { sunrise: null, sunset: null };
  const hour = Math.acos(cosHour) / rad / 360;

  return { sunrise: toDate(transit - hour).toISOString(), sunset: toDate(transit + hour).toISOString() };
}
