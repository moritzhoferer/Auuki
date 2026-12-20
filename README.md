# Auuki, home edition

A personal fork of **[Auuki](https://github.com/dvmarinoff/Auuki)** by Dimitar Marinov
([@dvmarinoff](https://github.com/dvmarinoff)), the browser app for structured indoor
cycling workouts on a smart trainer.

This fork is designed first for riding with another tab open alongside it. In a
side-by-side split, the ride view must work in a narrow pane. In a stacked split,
it must work in a shallow pane. In both, riders should be able to read their power
and target, see the interval countdown, and reach the workout controls without
scrolling. Full-window riding is also supported.

This fork runs Auuki on a small server at home: several riders share one setup, each
with their own Intervals.icu and Garmin Connect accounts, and rides are stored on that
server. The interface is redesigned around picking a rider, connecting sensors and
riding.

> [!NOTE]
> This is a modified version of Auuki and is **not** the official app, not affiliated with
> or endorsed by the Auuki project or [auuki.com](https://auuki.com). Please report
> problems with this fork here, not upstream. The name Auuki and its logo belong to the
> original project. For the official app, go to [auuki.com](https://auuki.com).

<img alt="Start screen: today's planned workout, sensors and recent rides" src="doc/images/home/desktop-start.png" />

## What this fork changes

Everything Auuki does stays: .zwo workouts, Bluetooth trainers and sensors, ERG,
resistance and slope modes, .FIT recording. On top of that:

- **Riders**: a "Who's riding?" screen, each rider with an optional PIN.
- **Accounts per rider**: Intervals.icu (planned workouts, upload) and Garmin Connect
  (upload). API keys and tokens stay on the server, the browser never sees them.
- **FTP and weight** from Intervals.icu, Garmin Connect or entered by hand, refreshed
  when the app opens.
- **Rides on the server** as .FIT files, uploaded to Intervals.icu or Garmin on demand.
- **Redesigned interface** for wide screens and phones: a start screen with today's
  workout, a ride screen that fits any window without scrolling (pacing gauge for the
  target range, fields for the connected sensors, controls over the power box), sensors
  and accounts in one consistent list, 44 px touch targets.
- **Workout intensity** in ERG: instead of a watt target, − and + (or the arrow keys)
  scale the whole workout in 1 % steps, e.g. 95 % on a tired day. The trainer target,
  the target range and the next interval follow; every workout starts at 100 %.
- **All eight sensor types** in one place: trainer, heart rate, power meter, speed and
  cadence, muscle oxygen, core temperature, controller and Di2 buttons (D-Fly).

<img alt="Riding a workout: interval countdown, 3 s power in the target range, sensor fields, ride totals and the workout profile" src="doc/images/home/desktop-ride.png" />

<img alt="Workouts: the plan from Intervals.icu and the built-in library" src="doc/images/home/desktop-workouts.png" />

<table>
  <tr>
    <td><img alt="Start screen on a phone" src="doc/images/home/phone-start.png" width="260"></td>
    <td><img alt="Ride screen on a phone" src="doc/images/home/phone-ride.png" width="260"></td>
    <td><img alt="Settings on a phone: FTP and weight source, accounts, sensors" src="doc/images/home/phone-settings.png" width="260"></td>
  </tr>
</table>

The screenshots show a demo rider with simulated sensor data.

## Run it on your laptop

The easiest way in: run Auuki on the laptop you use for indoor training and open it in Chrome or
Edge at http://localhost:8080. Browsers treat `localhost` as a secure context, so Web
Bluetooth works without certificates. The laptop's Bluetooth connects the trainer and
sensors.

With Docker, the app and its API run in one container:

```bash
docker compose up -d --build
```

Without Docker, you need Node.js 22 and [uv](https://docs.astral.sh/uv/):

```bash
npm install && npm run build
cd server && uv sync && uv run uvicorn app.main:create_app --factory --port 8080
```

Then open http://localhost:8080. On first start the app asks for a rider, accounts
(optional), FTP and weight, and your sensors. "Connect" opens Chrome's device list. Pick
your trainer there. On macOS, allow Bluetooth for Chrome if the system asks.

Rides and riders live in the `auuki-data` volume (Docker) or in `server/data/` (without
Docker). `docker compose down` stops the container and keeps the data.

The app on your laptop is only reachable from that laptop. To use it from phones and
tablets on your Wi-Fi, they need HTTPS. Run it on a home server with
[docs/self-hosting.md](docs/self-hosting.md).

## Development

```bash
npm install
cd server && uv sync && cd ..
(cd server && uv run uvicorn app.main:create_app --factory --port 8080) &
npm start            # http://localhost:1234, /api is proxied to :8080
npm test             # Jest
cd server && uv run pytest
```

The server's endpoints and settings are described in [server/README.md](server/README.md).

## Supported browsers and trainers

Auuki needs Web Bluetooth, so it runs only in Chromium-based browsers:

| Chrome | Edge | Opera | Chrome Android | Samsung Internet | Brave | Firefox | Safari | Safari iOS | Chrome iOS |
|--------|------|-------|----------------|------------------|-------|---------|--------|------------|------------|
| yes    | yes  | yes   | yes            | yes              | yes\* | no      | no     | no         | no         |

\* only after turning on a setting, see below.

### Browser settings

Most browsers need no change. A few settings are **required** for Bluetooth to work at
all in some browsers. The others are **optional** and only add a feature. Open the
address in the browser, set the entry to **Enabled** and restart the browser.

| Setting | Required or optional | Which browsers | What it does |
|---|---|---|---|
| `brave://flags/#brave-web-bluetooth-api` | **Required** in Brave | Brave (all platforms) | Turns Web Bluetooth on. Brave ships with it off. |
| `chrome://flags/#enable-experimental-web-platform-features` | **Required** on Linux | Chrome, Edge, Opera, Brave on Linux | Turns Web Bluetooth on. Not needed on Windows, macOS, ChromeOS or Android. |
| `chrome://flags/#enable-web-bluetooth-new-permissions-backend` | Optional | Chrome and Edge (`edge://flags/...`) on desktop | Saved sensors reconnect on their own after a reload, in a new tab or at the next login. See below. |
| `chrome://flags/#enable-experimental-web-platform-features` | Optional (on top of the one above) | Chrome and Edge on desktop | A saved or dropped sensor is noticed as soon as it advertises again. Without it Auuki retries the connection every few seconds, which also works. |

Firefox and Safari (macOS and iOS) have no Web Bluetooth and no setting turns it on.
Every browser on iPhone and iPad uses Safari's engine, so none of them work there.

### Reconnect sensors automatically (optional)

Sensors you connect while logged in are saved for your rider in this browser. With the
`enable-web-bluetooth-new-permissions-backend` setting on, they connect again on their
own when you reload, open a new tab or log in later, as soon as they are in range. You
don't have to pick them from the device list again.

1. Open `chrome://flags/#enable-web-bluetooth-new-permissions-backend`
   (`edge://flags/#enable-web-bluetooth-new-permissions-backend` in Edge) and set it to
   **Enabled**.
2. Restart the browser.
3. Log in and connect your sensors once. From then on they show "Reconnecting…" and
   come back on their own.

Tested in Chrome and Edge on desktop. Other Chromium browsers (Opera, Brave, Chrome
Android) may have the same setting but are untested. Without it, everything else works
the same and you connect sensors by hand after each reload. A sensor you disconnect by
hand is forgotten, and switching riders brings in the other rider's sensors. If the
setting is off, the browser console shows `getDevices not supported`.

Trainers work over Bluetooth FTMS, Tacx FE-C over BLE or Wahoo CPS, which covers most
smart trainers since 2020. See the
[original README](https://github.com/dvmarinoff/Auuki#supported-trainers) for details.

ANT+ is hidden in this version: the app connects over Bluetooth only. Upstream's ANT+
engine (`src/ant/`) is kept unchanged so the fork stays easy to sync with upstream, but
nothing in the app loads it or shows a control for it.

## Credits and license

Auuki is © Dimitar Marinov and its contributors, licensed under the
[GNU Affero General Public License v3.0](LICENSE.txt). This fork is a modified version,
changed from November 2026 on by Moritz Hoferer, and is released under the same license.
The changes are visible in this repository's history.

Under the AGPL, anyone you let use a hosted copy over a network must be able to get its
source. The app links to this repository under Settings. If you host a changed version
for others, point that link to your source.

If you like Auuki, support the original project on
[GitHub Sponsors](https://github.com/sponsors/dvmarinoff).
