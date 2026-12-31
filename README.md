# Pickleball Scorekeeper

A doubles log for four regular players. **Start session** draws the teams and
starts the first game. **Stop game**, enter the score, save, then **Start next
game** with the same teams until **End session**. Static site, no build step,
works offline once loaded.

- **Players** are fixed in `js/roster.js`. Rename there; never change an id.
- **Locations** are fixed in `js/locations.js`, picked per session and saved on
  each game. The last one used is preselected.
- **Team draw**: four players split into teams three ways. The draw is random
  among the splits with the fewest games this calendar year, and never repeats
  the teams played last. A session left open ends after six quiet hours.
- **Stats**: for all locations or one: averages, this year's team rotation, and win/loss, win % and
  average margin for each player and pair.
- **Player rankings**: an Elo rating replayed from all games. Everyone starts at
  1500 and a team is rated at its average. Partners gain or lose the same:
  32 x sqrt(margin / 5) x (1 - the winners' expected chance of winning).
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
