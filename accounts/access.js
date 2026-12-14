// Who may see what. Pure functions: the server checks every request with them.
// Roles: admin (sees every client) and client member (sees only its own clients).

export const normalizeEmail = email => String(email ?? '').trim().toLowerCase();

/** Admin emails from ADMIN_EMAILS (comma-separated). */
export function adminEmails(env = process.env) {
  return new Set(String(env.ADMIN_EMAILS ?? '').split(',').map(normalizeEmail).filter(Boolean));
}

/**
 * @param {{ uid: string, email: string }} identity verified by Firebase
 * @param {{ client_ids?: string[] } | null} member record from the repository
 */
export function resolveUser(identity, member, admins) {
  const email = normalizeEmail(identity.email);
  const isAdmin = admins.has(email);
  return { uid: identity.uid, email, isAdmin, clientIds: isAdmin ? [] : [...new Set(member?.client_ids ?? [])] };
}

export const canAccessClient = (user, clientId) => Boolean(user) && (user.isAdmin || user.clientIds.includes(clientId));

/** Board identifiers become Firestore document ids: keep them short and plain. */
export const isValidId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,62}$/.test(id);
