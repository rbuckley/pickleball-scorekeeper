# Pickleball Scorekeeper

A doubles log for four regular players. **Start session** draws the teams.
**Start next game** runs the clock; **Stop game**, enter the score, save, and
repeat until **End session**. **Scramble teams**, offered after a game, redraws
them without ending the session. Static site, no build step,
works offline once loaded.

- **Players** are fixed in `js/roster.js`. Rename there; never change an id.
- **Locations** are fixed in `js/locations.js`, picked per session and saved on
  each game. The last one used is preselected.
- **Team draw**: four players split into teams three ways. The draw is random
  among the splits with the fewest games this calendar year, and never repeats
  the teams played last. A session left open ends after six quiet hours.
- **Stats**: for one year (this one by default) or all, and one location or all.
  Standings give each winner 1 point. Rally breaks ties: a game is worth 50 for
  a win plus 50 x your team's share of the points, averaged over your games.
  Equal results share a rank. Also averages, team records, sessions and team
  rotation. Each game stores its session's id; for games older than that, a new
  session starts when the teams change or after six hours.
- **Play**, during a session: standings for the session, and the year's
  standings with places and Rally gained or lost since the session began.
- **Games**: every game, with edit and delete, plus backup and restore.

## Where games are stored

- **Shared (Firebase):** everyone signs in with their own email and password and
  sees the same players, games and live game. Entries made with no signal are
  kept on the phone and sent when it returns.
- **This device only:** used while `js/firebase-config.js` is `null`. After
  switching to shared, the Games tab offers to add games already on the phone.

On iPhone, add the site to the Home Screen and sign in there: the Home Screen
app keeps separate storage from Safari.

### Firebase setup (one time, free Spark plan)

1. [console.firebase.google.com](https://console.firebase.google.com): create a
   project. Analytics isn't needed.
2. Authentication > Sign-in method: enable **Email/Password**. Then Users > Add
   user, once per player. They can change the password with "Forgot password".
3. Firestore Database > Create database, production mode. On the Rules tab,
   paste `firestore.rules`, replace the example addresses with the players'
   (lower case), and publish. Don't commit the real addresses.
4. Project settings > Your apps > Web: register an app and copy its
   `firebaseConfig` object into `js/firebase-config.js`.

To replace someone later, change their user, the list in the rules, and
`js/roster.js`.

## Development

```sh
python3 -m http.server 8000   # run from this folder
npm test                      # no dependencies
npm install && npm run vendor # rebuild js/vendor/firebase.js
```

`test/e2e/shared.cjs` checks login, access rules, live sync and offline entry
against the Firebase emulators. It needs Playwright and the site on port 8123:

```sh
python3 -m http.server 8123 &
npx firebase-tools emulators:exec --only auth,firestore --project demo-pb "node test/e2e/shared.cjs"
```

Everything is relative to this folder, so it can move to its own repository
unchanged. Bump `CACHE` in `sw.js` when adding or removing files.
