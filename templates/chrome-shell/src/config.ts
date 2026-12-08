/** Build-time configuration of the knowledge service the extension signs in against (VITE_ env at build). Absent, the host supplies no provisioned id or sign-in. */
export interface KnowledgeConfig {
  baseUrl: string;
  googleClientId: string;
}

const env = import.meta.env;

export const knowledgeConfig: KnowledgeConfig | null =
  env.VITE_KNOWLEDGE_BASE_URL && env.VITE_KNOWLEDGE_GOOGLE_CLIENT_ID
    ? { baseUrl: env.VITE_KNOWLEDGE_BASE_URL, googleClientId: env.VITE_KNOWLEDGE_GOOGLE_CLIENT_ID }
    : null;

/**
 * What the extension host supplies to a program that names credentials: the OAuth client id the build provisions (the
 * program names it as a `secret` knob, the kernel resolves it here), and the host's own Google sign-in for a real
 * `oauth-authorize`: Chrome's web-auth window with Google's secret-less implicit flow, exchanged at the issuer for a
 * session whose refresh token is kept as the credential `KNOWLEDGE_REFRESH_TOKEN` with the account's email as its label.
 * The program receives neither. No client secret exists anywhere in this extension.
 */
export interface ExtensionHostConfig {
  provisioned: Record<string, string>;
  fetch: typeof fetch;
}

export const extensionHost: ExtensionHostConfig = {
  fetch: (input, init) => fetch(input, init),
  provisioned: knowledgeConfig ? { KNOWLEDGE_GOOGLE_CLIENT_ID: knowledgeConfig.googleClientId } : {},
};
