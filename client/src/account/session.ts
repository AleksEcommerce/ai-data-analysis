// Sign-in session (Firebase Authentication) and the selected client/store.
// The server decides access; the browser only sends the Firebase ID token and the chosen store.
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { FirebaseApp } from 'firebase/app';
import type { Auth } from 'firebase/auth';

export type StoreRef = { id: string; name: string; shop_domain: string | null };
export type ClientRef = { id: string; name: string; stores: StoreRef[] };
export type Me = { email: string; role: 'admin' | 'client'; clients: ClientRef[] };
export type Selection = { clientId: string; storeId: string };

type State = {
  status: 'loading' | 'disabled' | 'signedOut' | 'signedIn' | 'noAccess' | 'error';
  me: Me | null;
  selection: Selection | null;
  error: string | null;
};

const SELECTION_KEY = 'puremetics.selection';
export const session = createStore<State>()(() => ({ status: 'loading', me: null, selection: null, error: null }));
export const useSession = <T,>(selector: (s: State) => T) => useStore(session, selector);

let auth: Auth | null = null;

function savedSelection(): Selection | null {
  try { const v = JSON.parse(globalThis.localStorage?.getItem(SELECTION_KEY) ?? 'null'); return v?.clientId && v?.storeId ? v : null; } catch { return null; }
}

/** Keeps the saved choice if it is still allowed, otherwise the first client with a store. */
export function pickSelection(me: Me, saved: Selection | null): Selection | null {
  const valid = (s: Selection | null) => s && me.clients.some(c => c.id === s.clientId && c.stores.some(st => st.id === s.storeId));
  if (valid(saved)) return saved;
  const client = me.clients.find(c => c.stores.length);
  return client ? { clientId: client.id, storeId: client.stores[0].id } : null;
}

export function select(selection: Selection) {
  session.setState({ selection });
  try { globalThis.localStorage?.setItem(SELECTION_KEY, JSON.stringify(selection)); } catch { /* memory only */ }
}

/** Token for API requests; Firebase refreshes it when it is close to expiry. */
export async function idToken(): Promise<string | null> {
  return auth?.currentUser ? auth.currentUser.getIdToken() : null;
}

/** Headers for data requests: sign-in token and the selected store. */
export async function authHeaders(): Promise<Record<string, string>> {
  const { status, selection } = session.getState();
  if (status === 'disabled') return {};
  const token = await idToken();
  return {
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(selection ? { 'x-store': `${selection.clientId}/${selection.storeId}` } : {}),
  };
}

async function loadMe(): Promise<void> {
  const token = await idToken();
  const response = await fetch('/api/me', { headers: token ? { authorization: `Bearer ${token}` } : {} });
  const body = await response.json().catch(() => ({}));
  if (response.status === 403 && body.code === 'no_access') { session.setState({ status: 'noAccess', me: null }); return; }
  if (!response.ok) { session.setState({ status: 'error', error: body.error ?? `HTTP ${response.status}` }); return; }
  const me = body as Me;
  session.setState({ status: 'signedIn', me, selection: pickSelection(me, savedSelection()), error: null });
}

/** Reads the server's auth settings and starts listening to Firebase sign-in state. */
export async function startSession(): Promise<void> {
  try {
    const config = await (await fetch('/api/auth/config')).json();
    if (!config.enabled) { session.setState({ status: 'disabled' }); return; }
    const [{ initializeApp, getApps }, { getAuth, onAuthStateChanged, browserLocalPersistence, setPersistence }] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
    const app: FirebaseApp = getApps()[0] ?? initializeApp(config.firebase);
    auth = getAuth(app);
    await setPersistence(auth, browserLocalPersistence);
    onAuthStateChanged(auth, user => {
      if (!user) session.setState({ status: 'signedOut', me: null });
      else void loadMe().catch(error => session.setState({ status: 'error', error: String(error) }));
    });
  } catch (error) {
    session.setState({ status: 'error', error: error instanceof Error ? error.message : String(error) });
  }
}

export type SignInError = 'credentials' | 'tooMany' | 'generic';

export async function signIn(email: string, password: string): Promise<SignInError | null> {
  if (!auth) return 'generic';
  const { signInWithEmailAndPassword } = await import('firebase/auth');
  try { await signInWithEmailAndPassword(auth, email.trim(), password); return null; }
  catch (error) {
    const code = (error as { code?: string }).code ?? '';
    if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email', 'auth/user-disabled'].includes(code)) return 'credentials';
    if (code === 'auth/too-many-requests') return 'tooMany';
    return 'generic';
  }
}

export async function signOut(): Promise<void> {
  if (!auth) return;
  const { signOut: firebaseSignOut } = await import('firebase/auth');
  await firebaseSignOut(auth);
}
