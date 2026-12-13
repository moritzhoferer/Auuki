# AGENTS.md

Personal fork of [Auuki](https://github.com/dvmarinoff/Auuki): a browser PWA for
structured indoor cycling workouts (Web Bluetooth, vanilla JS Web Components, no
framework, Parcel, Jest). `home` adds a self-hosted Python server in `server/`.

Design first for riding with another app open in a side-by-side or stacked split.
Full-window riding is also supported.

## Commands

```bash
npm start            # dev server, http://localhost:1234
npm test             # full suite
cd server && uv sync && uv run pytest   # Python env via uv only, never pip
```

Baseline on `home` (2026-11-30): 632 pass, 20 fail, 11 skipped; server 40 pass. The 20
failures are old upstream tests (moved modules, jsdom gaps). Don't fix them unless
asked; compare against the baseline. Bluetooth and trainer behaviour can't be tested
here: give the user exact on-bike steps instead.

Deployment: [docs/self-hosting.md](docs/self-hosting.md) ("Updating").

## Code map

- `src/functions.js`: `xf` events. `xf.dispatch(name, v)`, `xf.reg(name, (v, db) => …)`
  mutates db, `xf.sub(name, fn, {signal})`. Every `db.x = v` fires `db:x`; reassign to
  force an update. Names: `ui:*` user intents, `watch:*` timer, `ble:*`/`ant:*` devices.
- `src/db.js`: state and reducers. `src/app.js`: controller (riders, rides, screens).
- `src/models/`: domain logic; `server.js` is the client for `server/` (API in
  `server/README.md`).
- `src/views/`: Custom Elements subclassing `UIView` (`ui.js`). Markup in
  `src/index.html`, styles in `src/css/app.css`, icons from the sprite in index.html.
- `src/watch.js`: workout timer, sets targets per step. `src/workouts/zwo.js`: .zwo I/O.
- `src/ble/`, `src/fit/`: device protocols and FIT encode/decode.
- `src/ant/`: upstream's ANT+ engine, kept unchanged for upstream syncs but not loaded:
  ANT+ is hidden from the UI here. Don't wire it back up or surface `ant:` sources.

Gotchas:
- `power3s` is a 3 s block mean emitted every 3 s, not rolling. `lapTime` and
  `stepTime` are the time remaining.
- Step `power` is a fraction of FTP; `models.ftp.toAbsolute(p, ftp)` gives watts.
- `mode` (erg/resistance/sim) is the user's choice; workouts never change it.
- In `UIView`, `config()` runs before `props()`.

UI conventions: real `<button>`s with `data-action`/`data-param` and an `aria-label`
or `data-tip`. Buttons are 44 px high. Check layouts at 400, 800 and 1440 px wide
for horizontal scroll. Screenshots use a demo rider, never real rider data.

Check the ride view at these Auuki pane viewport sizes (width × height in CSS pixels).

| Layout | Viewports |
| --- | --- |
| Side by side | 400 × 800 and 800 × 800 |
| Stacked | 1440 × 260, 1440 × 360 and 1440 × 430 |
| Full window | 1440 × 900 |

At each size, check that current power, target and interval countdown are readable
without scrolling. Reveal the playback controls and check that they fit inside the
power control card (the pacing box) and that the trainer adjustment buttons remain
reachable while the overlay is open.

## Branches

- `origin` = moritzhoferer/Auuki, `upstream` = dvmarinoff/Auuki.
- `master` and `develop` mirror upstream. Never commit there.
- `home` is the integration branch and what gets deployed. Work branches start from
  `home`; a change meant for upstream starts from `upstream/develop` as
  `feat/<name>` (frontend only, no server code).
- Keep the repo tidy: once a branch is merged, delete it locally and on `origin`, and
  remove its worktree.

## Rules

- Ask before product/design decisions and before adding or upgrading dependencies.
- Never commit, push or touch GitHub without asking. Conventional Commits
  (`feat(zwo): …`, `fix(ui): …`, `chore(home): …`).
- Small, upstream-style diffs; no drive-by refactors.
- Secrets live only in `.env` files (gitignored). Never log or commit keys or tokens.
- Public repo: no personal details (hosts, IPs, names) in committed files.
