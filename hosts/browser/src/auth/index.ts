import type { JsonObject } from '@almadar/core';
import { connectIssuerAuth, readAuthDeclaration } from './issuer.js';

export interface SignedInUser {
  uid: string;
  email?: string;
  name?: string;
  photoURL?: string;
  /** The ID token's claims (custom claims such as `role` included). */
  claims: JsonObject;
}

/** One sign-in surface on our issuer: who is signed in, the ways to sign in, and the ID token every request carries. */
export interface BrowserAuth {
  /** Whether the declaration names a Google client: the sign-in screen offers Google only then. */
  readonly offersGoogle: boolean;
  /** Who is signed in, read once a saved session is restored; null when nobody is. */
  currentUser(): Promise<SignedInUser | null>;
  signInWithEmail(email: string, password: string): Promise<SignedInUser>;
  signUpWithEmail(email: string, password: string, displayName?: string): Promise<SignedInUser>;
  signInWithGoogle(): Promise<SignedInUser>;
  /** Signs in as a development persona; an issuer with personas off refuses. */
  signInAsPersona(id: string): Promise<SignedInUser>;
  /** A Google sign-in on a separate session, read once for its ID token: the page's own viewer never changes. */
  googleCredential(): Promise<{ user: SignedInUser; idToken: string }>;
  /**
   * `googleCredential` plus the session's refresh token, for a native host that signs its viewer in through this page
   * (the desktop hand-off page): the host keeps the refresh token and renews the ID token itself.
   */
  googleDeviceCredential(): Promise<{ user: SignedInUser; idToken: string; refreshToken: string }>;
  sendSignInLinkToEmail(email: string, returnUrl: string): Promise<void>;
  isSignInWithEmailLink(link: string): boolean;
  signInWithEmailLink(email: string, link: string): Promise<SignedInUser>;
  /** The email a set-password link (`authCode`, `email`, `set=1`) names, or null for any other link: our issuer mails one to an account that must choose a new password. */
  setPasswordLinkEmail(link: string): string | null;
  /** Sets the account's new password from a set-password link and signs it in, keeping its uid. */
  completePasswordSet(email: string, link: string, password: string): Promise<SignedInUser>;
  /** The current user's ID token (refreshed when near expiry), or undefined when signed out. */
  idToken(): Promise<string | undefined>;
  /** Each change of the signed-in user. `onError` receives a failure to resolve a user's claims. */
  onUserChanged(listener: (user: SignedInUser | null) => void, onError?: (error: Error) => void): () => void;
  signOut(): Promise<void>;
}

export {
  IssuerAuthError,
  IssuerDeclarationSchema,
  connectIssuerAuth,
  gisIdToken,
  readAuthDeclaration,
  type DeclaredAuthMode,
  type GoogleIdTokenSource,
  type IssuerAuth,
  type IssuerAuthConfig,
  type IssuerAuthDeps,
  type IssuerDeclaration,
} from './issuer.js';

/** The sign-in surface the publisher declared at `/__/auth.json`, or null when the app declares none (404); any other answer is an error. */
export async function connectDeclaredAuth(persistence?: 'local' | 'memory'): Promise<BrowserAuth | null> {
  const declared = await readAuthDeclaration();
  if (declared.mode === 'none') return null;
  return connectIssuerAuth({ ...declared.declaration, ...(persistence !== undefined ? { persistence } : {}) });
}
