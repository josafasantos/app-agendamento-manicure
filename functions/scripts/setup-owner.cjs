// Trusted bootstrap only. Requires Application Default Credentials with project access.
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const [projectId, uid] = process.argv.slice(2);
if (!projectId || !uid) throw new Error('Usage: npm run setup-owner -- PROJECT_ID EXISTING_AUTH_UID');
initializeApp({ credential: applicationDefault(), projectId });
(async () => {
  const user = await getAuth().getUser(uid);
  if (user.disabled) throw new Error('User is disabled');
  await getFirestore().doc(`staff/${uid}`).set({ role: 'owner', active: true });
  const { DEFAULT_SETTINGS, INITIAL_SERVICES } = require('../lib/src/lib/defaults.js');
  const db = getFirestore();
  if (!(await db.doc('settings/business').get()).exists) await db.doc('settings/business').create(DEFAULT_SETTINGS);
  if ((await db.collection('services').limit(1).get()).empty) {
    const batch = db.batch();
    INITIAL_SERVICES.forEach((service, index) => batch.create(db.doc(`services/serv-${index + 1}`), service));
    await batch.commit();
  }
  console.log('Owner access configured for UID:', uid);
})().catch(error => { console.error(error.message); process.exitCode = 1; });
