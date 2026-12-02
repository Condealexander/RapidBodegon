import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
const useEmulators = import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true';

const recaptchaSiteKey = (import.meta.env.VITE_RECAPTCHA_SITE_KEY as string | undefined) ?? '';

// IMPORTANTE: el SDK carga el script de reCAPTCHA sin timeout ni onerror. Si
// ese script no carga, getToken() nunca termina y Firestore se queda esperando
// el token ("client is offline"). Por eso, antes de inicializar App Check
// comprobamos que el script sea alcanzable; si no lo es, la app sigue sin App
// Check en esa sesión en vez de quedarse colgada.

const APP_CHECK_ENABLED = import.meta.env.VITE_APP_CHECK_ENABLED === 'true';
const RECAPTCHA_SCRIPT_URL = 'https://www.google.com/recaptcha/enterprise.js';

const recaptchaReachable = async (timeoutMs = 4000): Promise<boolean> => {
  try {
    await fetch(RECAPTCHA_SCRIPT_URL, {
      mode: 'no-cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return true;
  } catch {
    return false;
  }
};

if (APP_CHECK_ENABLED && recaptchaSiteKey && !useEmulators) {
  // Sin await: no bloquea el arranque. Firestore y Auth toleran que App Check
  // se inicialice un instante después de crearse.
  void recaptchaReachable().then((reachable) => {
    if (!reachable) {
      console.warn('[AppCheck] reCAPTCHA no es alcanzable; esta sesión continúa sin App Check.');
      return;
    }
    try {
      initializeAppCheck(app, {
        provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey),
        isTokenAutoRefreshEnabled: true,
      });
    } catch (error) {
      console.warn('Firebase App Check init skipped:', error);
    }
  });
}

// firestoreDatabaseId is optional — only present if you created a
// non-default named Firestore database. Cast to allow reading it safely
// whether or not the JSON includes that field.
const firestoreDatabaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;

export const db = firestoreDatabaseId && firestoreDatabaseId !== '(default)'
  ? getFirestore(app, firestoreDatabaseId)
  : getFirestore(app);

export const auth = getAuth(app);
export const functions = getFunctions(app, 'us-central1');

if (useEmulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099');
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}
