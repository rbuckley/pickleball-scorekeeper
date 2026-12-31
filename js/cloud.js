// Shared storage: Firebase login plus Firestore, one document per player and
// game so phones don't overwrite each other. Firestore keeps a copy on the
// device, so entries made with no signal are sent when it returns.
import * as fb from './vendor/firebase.js';
import { emptyData, fromDocs, toDocs, changes } from './model.js';

const BATCH = 400;   // Firestore allows 500 writes per batch

// onChange({ gate, data, user, offline }): gate is 'loading', 'login',
// 'denied' or null when `data` is ready to use.
export function openCloud({ emulator, ...config }, onChange, onError) {
  const app = fb.initializeApp(config);
  // Email login only: getAuth() would also load Google's popup scripts.
  const auth = fb.initializeAuth(app, { persistence: [fb.indexedDBLocalPersistence, fb.browserLocalPersistence] });
  const db = fb.initializeFirestore(app, {
    localCache: fb.persistentLocalCache({ tabManager: fb.persistentMultipleTabManager() }),
  });
  if (emulator) {   // tests only
    fb.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    fb.connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }

  let stops = [];
  let docs = {};
  let known = toDocs(emptyData());   // what Firestore has, as of the last snapshot
  const stop = () => { stops.forEach(f => f()); stops = []; docs = {}; };

  fb.onAuthStateChanged(auth, user => {
    stop();
    if (!user) { onChange({ gate: 'login' }); return; }
    onChange({ gate: 'loading', user: user.email });
    const offline = {};
    for (const name of ['players', 'games', 'live']) {
      stops.push(fb.onSnapshot(fb.collection(db, name), { includeMetadataChanges: true }, snap => {
        docs[name] = Object.fromEntries(snap.docs.map(d => [d.id, d.data()]));
        offline[name] = snap.metadata.fromCache;
        if (!docs.players || !docs.games || !docs.live) return;
        const data = fromDocs(docs);
        known = { ...docs };
        onChange({ gate: null, data, user: user.email, offline: Object.values(offline).some(Boolean) });
      }, err => {
        stop();
        if (err.code === 'permission-denied') onChange({ gate: 'denied', user: user.email });
        else onError(`Lost the connection to shared games (${err.code}). Reload to try again.`);
      }));
    }
  });

  return {
    // Send only what differs from the last snapshot. Resolves false if refused;
    // with no signal it stays pending and is sent later.
    save(data) {
      const next = toDocs(data);
      const list = changes(known, next);
      known = next;
      const jobs = [];
      for (let i = 0; i < list.length; i += BATCH) {
        const batch = fb.writeBatch(db);
        for (const { name, id, value } of list.slice(i, i + BATCH)) {
          const ref = fb.doc(db, name, id);
          if (value) batch.set(ref, value); else batch.delete(ref);
        }
        jobs.push(batch.commit());
      }
      return Promise.all(jobs).then(() => true, () => false);
    },
    signIn: (email, password) => fb.signInWithEmailAndPassword(auth, email.trim(), password),
    resetPassword: email => fb.sendPasswordResetEmail(auth, email.trim()),
    signOut: () => fb.signOut(auth),
  };
}
