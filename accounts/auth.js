// Verifies Firebase ID tokens sent by the browser (Authorization: Bearer <token>).
// Only the project id is needed: Google's public keys check the signature.

export function authSettings(env = process.env) {
  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  const disabled = env.AUTH_DISABLED === 'true';
  return {
    enabled: Boolean(projectId) && !disabled,
    projectId,
    web: projectId ? { apiKey: env.FIREBASE_API_KEY?.trim(), authDomain: env.FIREBASE_AUTH_DOMAIN?.trim(), projectId, appId: env.FIREBASE_APP_ID?.trim() } : null,
  };
}

export function createFirebaseVerifier({ projectId }) {
  let auth;
  return async token => {
    if (!auth) {
      const { initializeApp, getApps } = await import('firebase-admin/app');
      const { getAuth } = await import('firebase-admin/auth');
      const app = getApps().find(a => a.name === 'verifier') ?? initializeApp({ projectId }, 'verifier');
      auth = getAuth(app);
    }
    // Signature and expiry only (tokens live 1 hour); no Admin API call, so no extra credentials are needed.
    const decoded = await auth.verifyIdToken(token);
    if (!decoded.email) throw new Error('Token has no email');
    return { uid: decoded.uid, email: decoded.email };
  };
}
