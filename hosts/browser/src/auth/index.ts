import { initializeApp, getApps, type FirebaseApp } from '@firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  inMemoryPersistence,
  isSignInWithEmailLink,
  onIdTokenChanged,
  sendSignInLinkToEmail,
  setPersistence,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signInWithEmailLink,
  signInWithPopup,
  signOut,
  updateProfile,
  AuthErrorCodes,
  type Auth,
  type User,
} from '@firebase/auth';
import { z } from 'zod';
import { JsonValueSchema, toPayloadValue, type JsonObject } from '@almadar/core';
import { connectIssuerAuth, readAuthDeclaration } from './issuer.js';

export interface BrowserAuthConfig {
  /** A distinct name per signed-in surface, so two apps on one page never share a session. */
  appName: string;
  apiKey: string;
  projectId: string;
  authDomain?: string;
  /** Identity Platform tenant the app's users belong to. */
  tenantId?: string;
  /** `host:port` of the Auth emulator. */
  emulatorHost?: string;
  /** Where the session lives: `local` (survives reloads, the default) or `memory` (this page only). */
  persistence?: 'local' | 'memory';
}

export interface SignedInUser {
  uid: string;
  email?: string;
  name?: string;
  photoURL?: string;
  /** The ID token's claims (custom claims such as `role` included). */
  claims: JsonObject;
}

/** One sign-in surface: who is signed in, the ways to sign in, and the ID token every request carries. */
export interface BrowserAuth {
  /** The Firebase auth object, or null when the surface signs in on our issuer. */
  readonly auth: Auth | null;
  /** Who is signed in, read once a saved session is restored; null when nobody is. */
  currentUser(): Promise<SignedInUser | null>;
  signInWithCustomToken(customToken: string): Promise<SignedInUser>;
  signInWithEmail(email: string, password: string): Promise<SignedInUser>;
  signUpWithEmail(email: string, password: string, displayName?: string): Promise<SignedInUser>;
  signInWithGoogle(): Promise<SignedInUser>;
  /** A Google sign-in on a separate in-memory session, signed out once its ID token is read: the page's own viewer never changes. */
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

const ClaimsSchema = z.record(z.string(), JsonValueSchema);

async function signedIn(user: User): Promise<SignedInUser> {
  const { claims } = await user.getIdTokenResult();
  return {
    uid: user.uid,
    ...(user.email !== null ? { email: user.email } : {}),
    ...(user.displayName !== null ? { name: user.displayName } : {}),
    ...(user.photoURL !== null ? { photoURL: user.photoURL } : {}),
    claims: ClaimsSchema.parse(toPayloadValue(claims)),
  };
}

function appFor(config: BrowserAuthConfig): FirebaseApp {
  const existing = getApps().find((app) => app.name === config.appName);
  return existing ?? initializeApp(
    { apiKey: config.apiKey, projectId: config.projectId, ...(config.authDomain !== undefined ? { authDomain: config.authDomain } : {}) },
    config.appName,
  );
}

/** A credential sign-in picks whose identity a guest gets, so Google always asks which account. */
export function googleProvider(purpose: 'viewer' | 'credential'): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  if (purpose === 'credential') provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

/** The bearer of the signed-in viewer, read once Firebase has restored a saved session: before that, `currentUser` is null for a viewer who is signed in. */
export async function idTokenOf(auth: { authStateReady(): Promise<void>; readonly currentUser: { getIdToken(): Promise<string> } | null }): Promise<string | undefined> {
  await auth.authStateReady();
  return auth.currentUser ? auth.currentUser.getIdToken() : undefined;
}

/** A separate in-memory auth session beside the page's own, so a sign-in there never changes the page's viewer. */
async function sideSession(config: BrowserAuthConfig, purpose: 'credential' | 'device'): Promise<Auth> {
  const side = getAuth(appFor({ ...config, appName: `${config.appName}/${purpose}` }));
  if (config.tenantId !== undefined) side.tenantId = config.tenantId;
  if (config.emulatorHost !== undefined && side.emulatorConfig === null) {
    connectAuthEmulator(side, `http://${config.emulatorHost}`, { disableWarnings: true });
  }
  await setPersistence(side, inMemoryPersistence);
  return side;
}

export async function connectAuth(config: BrowserAuthConfig): Promise<BrowserAuth> {
  const auth = getAuth(appFor(config));
  if (config.tenantId !== undefined) auth.tenantId = config.tenantId;
  if (config.emulatorHost !== undefined && auth.emulatorConfig === null) {
    connectAuthEmulator(auth, `http://${config.emulatorHost}`, { disableWarnings: true });
  }
  await setPersistence(auth, config.persistence === 'memory' ? inMemoryPersistence : browserLocalPersistence);
  return {
    auth,
    async currentUser() {
      await auth.authStateReady();
      return auth.currentUser ? signedIn(auth.currentUser) : null;
    },
    async signInWithCustomToken(customToken) {
      return signedIn((await signInWithCustomToken(auth, customToken)).user);
    },
    async signInWithEmail(email, password) {
      return signedIn((await signInWithEmailAndPassword(auth, email, password)).user);
    },
    async signUpWithEmail(email, password, displayName) {
      const { user } = await createUserWithEmailAndPassword(auth, email, password);
      if (displayName !== undefined) await updateProfile(user, { displayName });
      return signedIn(user);
    },
    async signInWithGoogle() {
      return signedIn((await signInWithPopup(auth, googleProvider('viewer'))).user);
    },
    async googleCredential() {
      const side = await sideSession(config, 'credential');
      const { user } = await signInWithPopup(side, googleProvider('credential'));
      const answer = { user: await signedIn(user), idToken: await user.getIdToken() };
      await signOut(side);
      return answer;
    },
    async googleDeviceCredential() {
      const side = await sideSession(config, 'device');
      const { user } = await signInWithPopup(side, googleProvider('viewer'));
      const answer = { user: await signedIn(user), idToken: await user.getIdToken(), refreshToken: user.refreshToken };
      await signOut(side);
      return answer;
    },
    async sendSignInLinkToEmail(email, returnUrl) {
      await sendSignInLinkToEmail(auth, email, { url: returnUrl, handleCodeInApp: true });
    },
    isSignInWithEmailLink(link) {
      return isSignInWithEmailLink(auth, link);
    },
    async signInWithEmailLink(email, link) {
      return signedIn((await signInWithEmailLink(auth, email, link)).user);
    },
    setPasswordLinkEmail() {
      return null;
    },
    async completePasswordSet() {
      throw Object.assign(new Error('Firebase mails no set-password links'), { code: AuthErrorCodes.OPERATION_NOT_ALLOWED });
    },
    idToken: () => idTokenOf(auth),
    onUserChanged(listener, onError) {
      // Each change supersedes every earlier one: a claims result that resolves
      // after a newer change (or after unsubscribing) is dropped.
      let generation = 0;
      const stop = onIdTokenChanged(auth, (user) => {
        const current = ++generation;
        if (user === null) listener(null);
        else
          void signedIn(user).then(
            (resolved) => {
              if (current === generation) listener(resolved);
            },
            (err: unknown) => {
              if (current === generation) onError?.(err instanceof Error ? err : new Error(String(err)));
            },
          );
      });
      return () => {
        generation++;
        stop();
      };
    },
    async signOut() {
      await signOut(auth);
    },
  };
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

/**
 * The sign-in surface the publisher declared: `/__/auth.json` selects our issuer, a 404 selects Firebase (whose
 * config `firebase` supplies, or null when the app has none), any other answer is an error.
 */
export async function connectDeclaredAuth(
  firebase: () => Promise<BrowserAuthConfig | null>,
  persistence?: 'local' | 'memory',
): Promise<BrowserAuth | null> {
  const declared = await readAuthDeclaration();
  if (declared.mode === 'issuer') return connectIssuerAuth({ ...declared.declaration, ...(persistence !== undefined ? { persistence } : {}) });
  const config = await firebase();
  return config === null ? null : connectAuth(config);
}
