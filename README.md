# Pickleball Scorekeeper

Log doubles games: **Start game** runs the clock, pick the four players while
it runs, **Stop game**, enter the score, save. Static site, no build step, works
offline once loaded.

- **Stats**: games played, average length, average winning and losing score, and
  win/loss, win % and average margin for each player and each pair.
- **Games**: every game, with edit and delete, plus backup and restore.
- **Players**: add and rename. A player with games can't be removed.

Data lives in that browser's `localStorage`. It doesn't sync between devices and
doesn't follow the site to a new address; use backup and restore for that.
On iPhone, add it to the Home Screen before logging games: the Home Screen app
keeps separate storage from Safari.

```sh
python3 -m http.server 8000   # run from this folder
npm test                      # no dependencies
```

Everything is relative to this folder, so it can move to its own repository
unchanged. Bump `CACHE` in `sw.js` when adding or removing files.
