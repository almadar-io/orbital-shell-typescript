/**
 * The app's sign-in surface (`@almadar/shell-web/auth/browser`) and the bearer headers every server call carries.
 *
 * The publisher's `/__/auth.json` names the issuer; with none served the app runs signed-out and every request is anonymous.
 */
import { connectDeclaredAuth, type BrowserAuth } from '@almadar/shell-web/auth/browser';

let connected: Promise<BrowserAuth | null> | null = null;

/** The app's one sign-in surface on the declared issuer, or null when the app declares none. */
export function connectAppAuth(): Promise<BrowserAuth | null> {
  connected ??= connectDeclaredAuth();
  return connected;
}

/** JSON headers plus `Authorization: Bearer <ID token>` while someone is signed in. */
export async function authHeaders(): Promise<Record<string, string>> {
  const auth = await connectAppAuth();
  const token = auth ? await auth.idToken() : undefined;
  return token ? { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } : { 'Content-Type': 'application/json' };
}
