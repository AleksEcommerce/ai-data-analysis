// Shows the sign-in form until the user is signed in and has access; then the app.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useT } from '../i18n';
import { select, signIn, signOut, startSession, useSession, type SignInError } from './session';
import './account.css';

let started = false;

export function AccountGate({ children }: { children: ReactNode }) {
  const t = useT();
  const status = useSession(s => s.status);
  const error = useSession(s => s.error);
  const me = useSession(s => s.me);
  useEffect(() => { if (!started) { started = true; void startSession(); } }, []);

  if (status === 'disabled') return <>{children}</>;
  if (status === 'loading') return <div className="acc-center" aria-busy="true"><p className="acc-muted">{t.account.loading}…</p></div>;
  if (status === 'signedOut') return <SignIn/>;
  if (status === 'noAccess' || status === 'error') return <div className="acc-center"><div className="acc-card" role="alert">
    <p>{status === 'noAccess' ? t.account.noAccess : error}</p>
    <button type="button" className="acc-button acc-button--ghost" onClick={() => void signOut()}>{t.account.signOut}</button>
  </div></div>;
  if (me && !me.clients.some(c => c.stores.length)) return <div className="acc-center"><div className="acc-card" role="status"><p>{t.account.noStores}</p>
    <button type="button" className="acc-button acc-button--ghost" onClick={() => void signOut()}>{t.account.signOut}</button></div></div>;
  return <>{children}</>;
}

function SignIn() {
  const t = useT();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SignInError | 'empty' | null>(null);
  useEffect(() => { document.title = t.account.signInTitle; }, [t]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim() || !password) { setFailure('empty'); return; }
    setBusy(true); setFailure(null);
    const result = await signIn(email, password);
    setBusy(false);
    if (result) setFailure(result);
  }
  const message = failure === 'credentials' || failure === 'empty' ? t.account.errorCredentials : failure === 'tooMany' ? t.account.errorTooMany : failure ? t.account.errorGeneric : null;
  return <div className="acc-center">
    <form className="acc-card acc-form" onSubmit={submit} noValidate>
      <h1>{t.account.signInTitle}</h1>
      <p className="acc-muted">{t.account.signInLead}</p>
      <label>{t.account.email}<input type="email" autoComplete="username" value={email} onChange={e => { setEmail(e.target.value); setFailure(null); }} aria-invalid={!!failure}/></label>
      <label>{t.account.password}<input type="password" autoComplete="current-password" value={password} onChange={e => { setPassword(e.target.value); setFailure(null); }} aria-invalid={!!failure}/></label>
      {message && <p className="acc-error" role="alert">{message}</p>}
      <button type="submit" className="acc-button" disabled={busy}>{busy ? t.account.signingIn : t.account.signIn}</button>
    </form>
  </div>;
}

/** Client and store switch, email and sign-out for the header. */
export function AccountBar() {
  const t = useT();
  const status = useSession(s => s.status);
  const me = useSession(s => s.me);
  const selection = useSession(s => s.selection);
  if (status !== 'signedIn' || !me || !selection) return null;
  const client = me.clients.find(c => c.id === selection.clientId);
  const choose = (clientId: string, storeId?: string) => {
    const store = storeId ?? me.clients.find(c => c.id === clientId)?.stores[0]?.id;
    if (store) select({ clientId, storeId: store });
  };
  return <div className="acc-bar">
    {(me.role === 'admin' || me.clients.length > 1) && <label className="acc-select">{t.account.client}
      <select value={selection.clientId} onChange={e => choose(e.target.value)}>
        {me.clients.map(c => <option key={c.id} value={c.id} disabled={!c.stores.length}>{c.name}</option>)}
      </select></label>}
    {client && client.stores.length > 1 && <label className="acc-select">{t.account.store}
      <select value={selection.storeId} onChange={e => choose(selection.clientId, e.target.value)}>
        {client.stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>}
    <span className="acc-muted acc-email">{me.email}{me.role === 'admin' && <span className="acc-role">{t.account.roleAdmin}</span>}</span>
    <button type="button" className="acc-button acc-button--ghost" onClick={() => void signOut()}>{t.account.signOut}</button>
  </div>;
}
