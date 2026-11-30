# AGENTS.md

Personal fork of [Auuki](https://github.com/dvmarinoff/Auuki): a browser PWA for
structured indoor cycling workouts (Web Bluetooth/ANT+, vanilla JS Web Components, no
framework, Parcel, Jest). `home` adds a self-hosted Python server in `server/`.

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
- `src/ble/`, `src/ant/`, `src/fit/`: device protocols and FIT encode/decode.

Gotchas:
- `power3s` is a 3 s block mean emitted every 3 s, not rolling. `lapTime` and
  `stepTime` are the time remaining.
- Step `power` is a fraction of FTP; `models.ftp.toAbsolute(p, ftp)` gives watts.
- `mode` (erg/resistance/sim) is the user's choice; workouts never change it.
- In `UIView`, `config()` runs before `props()`.

UI conventions: real `<button>`s with `data-action`/`data-param` and an `aria-label`
or `data-tip`; buttons are 44 px high; check layouts at 400, 800 and 1440 px without
horizontal scroll. Screenshots use a demo rider, never real rider data.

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
