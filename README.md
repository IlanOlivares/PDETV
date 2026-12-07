# Paseo del Este MUD — Lobby Display

A self-updating screen for the district lobby TV. It cycles through district notices, current weather, a 5-day forecast, local headlines and office information, in English and Spanish. Once the TV is set up, nobody has to touch it.

## How it works

```
GitHub Action, every 15 minutes (:07, :22, :37, :52)
  ├─ Notices  ← pdemud1.gov/notices (the existing Webflow page)
  ├─ Careers  ← pdemud1.gov/careers
  ├─ Weather  ← National Weather Service (api.weather.gov)
  └─ News     ← KTSM 9 and ABC-7 KVIA RSS feeds, filtered
        ↓
  public/data.json  →  GitHub Pages  →  lobby TV (Chrome, kiosk mode)
```

- **Notices** come straight from the Notices page on pdemud1.gov. Staff keep posting there as usual, and the TV picks up changes within 15 minutes. Notices with ⚠️ or words like *Emergency* in the title are marked important and shown first.
- **Weather** is from the National Weather Service: free, no API key, nothing to renew. Active NWS alerts for the district's location take over the screen and stay pinned in a red band until they expire.
- **Careers** lists the open positions on pdemud1.gov/careers with their key facts (job type, pay, department), the email address for applying, and a QR code to the full listings. Postings hidden in Webflow are skipped, and the slide disappears when nothing is open.
- **Did you know?** shows one district tip per rotation (door-tag scams, deposit refunds, the emergency shut-off and more), in the district's own English and Spanish.
- **Office slide** has the address, hours and phone lines, plus a QR code that opens bill pay.
- **The header** shows whether the office is open right now and when it next opens. **The footer** shows where the screen is in the rotation.
- **News** is headlines only, credited to the station. To suit a public lobby, it keeps local stories from the last 3 days and leaves out crime, politics and opinion (see `config.json`).

## Built to run unattended

| Situation | What the screen does |
|---|---|
| New data published | Picks it up within 5 minutes, at the end of the current cycle (never mid-slide) |
| New design deployed | Notices the code changed and reloads itself |
| Internet drops | Keeps showing the last content; a service worker serves the page even after a reboot |
| One source is down | That section keeps its last good copy; the others still update |
| Weather is over 6 hours old | Weather slides are hidden rather than shown out of date |
| Long notice | Text shrinks to fit; notices are trimmed to whole sentences or paragraphs |
| Nightly, 3:00 am | Full reload as a safety net (skipped if the page can't be reached) |
| Display would sleep | Asks the browser to keep the screen awake |

GitHub's built-in schedule is best-effort: it can start late, skip runs, or take hours to begin on a new repository. A second workflow, **Keep updates running**, is the backup. Each run waits 14 minutes, starts an update unless one ran in the last 10, then starts the next run. Its own schedule restarts the chain every 3 hours if it ever stops, and starting it by hand from the Actions tab works too.

GitHub also turns off scheduled workflows after 60 days without repository activity. The update workflow re-enables its own schedule on every scheduled run so it doesn't quietly stop.

## Setup

1. Create a **public** repository (here, `PDETV`) and push this folder to `main`. It holds no secrets. Public repos get unlimited free Actions minutes, and GitHub Pages on a private repo needs a paid plan.
2. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
3. **Actions → Update lobby display → Run workflow.** The site goes live at `https://ilanolivares.github.io/PDETV/`.
4. Optional: point a subdomain such as `lobby.pdemud1.gov` at it (Settings → Pages → Custom domain).

## Setting up the lobby PC (Windows)

1. **Chrome in kiosk mode at startup.** Press `Win + R`, type `shell:startup`, and add a shortcut with this target:

   ```
   "C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk --noerrdialogs --disable-session-crashed-bubble --disable-infobars https://ilanolivares.github.io/PDETV/
   ```

2. **Never sleep.** Settings → System → Power: screen and sleep set to *Never*. Turn off the screensaver.
3. **Sign in automatically after a restart or power cut**, if district IT policy allows it.
4. **Restart into the display after updates.** Set Windows Update active hours to cover office hours.
5. Set the TV's own sleep or eco timer to off, and its input to the PC.

To exit kiosk mode, press `Alt + F4`.

## Changing things

Everything editable lives in **`config.json`**:

- `news.sources`: which feeds, and which of their categories count as local
- `news.blockCategories` / `news.blockWords`: what to leave out
- `display.seconds`: how long each kind of slide stays up
- `display.info`: the office details slide, and `payUrl` for its pay-online QR code
- `display.office.hours`: opening hours by weekday (0 = Sunday), which drive the open/closed status in the header
- `display.office.closures`: closed days, e.g. `{ "date": "2026-11-26", "label": "Thanksgiving" }`. The header then says *Office closed · Thanksgiving* and gives the next opening. Add `"closes": "12:00"` for an early close: the office shows open until then, closed after.
- `display.tips`: the *Did you know?* tips, one shown per rotation, taken from pdemud1.gov/didyouknow
- `weather.latitude` / `longitude`: the forecast point

Push to `main` and the screen updates within a few minutes.

**Reviewing slides:** add `#notices`, `#weather`, `#forecast`, `#news` or `#info` to the URL to hold one slide type. Use the arrow keys to step through and Space to pause.

## Development

```bash
npm ci
npm run build:fixtures   # builds public/data.json from saved sample data, no network
npm run preview          # serves public/ at http://localhost:4173
npm test
npm run build            # live sources
```

`test/fixtures` holds real responses captured on November 13, 2026, so the parsers can be tested without hitting the live sources.
