import type { FirebaseApp } from 'firebase/app';
import type { Auth } from 'firebase/auth';

export interface FirebaseRuntimeWebConfig {
  configured: boolean;
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}

const PLACEHOLDER_CONFIG: FirebaseRuntimeWebConfig = {
  configured: false,
  projectId: 'bug-smasher-ce9fb',
};

let cachedRuntimeConfig: FirebaseRuntimeWebConfig | null = null;
let cachedAuthInstance: Auth | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
  const raw = record[key];
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : undefined;
}

export function parseFirebaseRuntimeConfig(raw: unknown): FirebaseRuntimeWebConfig {
  if (!isRecord(raw)) {
    return PLACEHOLDER_CONFIG;
  }
  const apiKey = readOptionalString(raw, 'apiKey');
  const authDomain = readOptionalString(raw, 'authDomain');
  const projectId = readOptionalString(raw, 'projectId') ?? PLACEHOLDER_CONFIG.projectId;
  const appId = readOptionalString(raw, 'appId');
  const storageBucket = readOptionalString(raw, 'storageBucket');
  const messagingSenderId = readOptionalString(raw, 'messagingSenderId');

  const hasValidWebSdkKeys = Boolean(apiKey && authDomain && projectId);
  return {
    configured: hasValidWebSdkKeys,
    apiKey,
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
  };
}

export async function loadFirebaseRuntimeConfig(): Promise<FirebaseRuntimeWebConfig> {
  if (cachedRuntimeConfig) {
    return cachedRuntimeConfig;
  }
  if (typeof fetch !== 'function') {
    cachedRuntimeConfig = PLACEHOLDER_CONFIG;
    return cachedRuntimeConfig;
  }
  try {
    const response = await fetch('/firebase-config.json', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
      },
    });
    if (!response.ok) {
      cachedRuntimeConfig = PLACEHOLDER_CONFIG;
      return cachedRuntimeConfig;
    }
    const payload: unknown = await response.json();
    cachedRuntimeConfig = parseFirebaseRuntimeConfig(payload);
    return cachedRuntimeConfig;
  } catch {
    cachedRuntimeConfig = PLACEHOLDER_CONFIG;
    return cachedRuntimeConfig;
  }
}

export async function getFirebaseAuthOrNull(): Promise<Auth | null> {
  if (cachedAuthInstance) {
    return cachedAuthInstance;
  }
  const cfg = await loadFirebaseRuntimeConfig();
  if (!cfg.configured || !cfg.apiKey || !cfg.authDomain) {
    return null;
  }
  const [{ getApps, initializeApp }, { getAuth }] = await Promise.all([
    import('firebase/app'),
    import('firebase/auth'),
  ]);
  const existingApps = getApps();
  const app: FirebaseApp =
    existingApps[0] ??
    initializeApp({
      apiKey: cfg.apiKey,
      authDomain: cfg.authDomain,
      projectId: cfg.projectId,
      storageBucket: cfg.storageBucket,
      messagingSenderId: cfg.messagingSenderId,
      appId: cfg.appId,
    });
  cachedAuthInstance = getAuth(app);
  return cachedAuthInstance;
}

export async function authenticateWithFirebaseGoogle(): Promise<string> {
  const auth = await getFirebaseAuthOrNull();
  if (!auth) {
    throw new Error(
      'Firebase Web SDK config (/firebase-config.json) is not provisioned yet. Use Local Dev Sign-In or deploy Phase 6 sdkconfig.',
    );
  }
  const { GoogleAuthProvider, signInWithPopup } = await import('firebase/auth');
  const provider = new GoogleAuthProvider();
  const credential = await signInWithPopup(auth, provider);
  return credential.user.getIdToken();
}

export async function authenticateWithFirebaseEmail(
  email: string,
  password: string,
): Promise<string> {
  const auth = await getFirebaseAuthOrNull();
  if (!auth) {
    throw new Error(
      'Firebase Web SDK config (/firebase-config.json) is not provisioned yet. Use Local Dev Sign-In or deploy Phase 6 sdkconfig.',
    );
  }
  const { signInWithEmailAndPassword } = await import('firebase/auth');
  const credential = await signInWithEmailAndPassword(auth, email, password);
  return credential.user.getIdToken();
}

export async function signOutFirebaseClient(): Promise<void> {
  if (cachedAuthInstance) {
    const { signOut } = await import('firebase/auth');
    await signOut(cachedAuthInstance);
  }
}
