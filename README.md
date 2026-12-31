# Pickleball Scorekeeper

Log doubles games: **Start game** runs the clock, pick the four players while
it runs, **Stop game**, enter the score, save. Static site, no build step, works
offline once loaded.

- **Stats**: games played, average length, average winning and losing score, and
  win/loss, win % and average margin for each player and each pair.
- **Games**: every game, with edit and delete, plus backup and restore.
- **Players**: add and rename. A player with games can't be removed.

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

To add or remove someone later, add or delete their user and edit the list in
the rules.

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
