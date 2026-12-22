/**
 * App (kernel host)
 *
 * The resolved program renders through `@almadar/shell-web`'s renderer on the WebAssembly kernel;
 * events travel to the server's kernel over `/api/orbitals`. Nothing here is the program's own:
 * its locale, direction, themes and language data come from the `ClientManifest` and locale
 * messages `main.tsx` reads at startup, so one build of this client serves every program.
 *
 * @packageDocumentation
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { isHostSignInRoute, type OrbitalSchema } from '@almadar/core';
import { createHttpTransport, FetchSchemaLoader, registeredInProcess } from '@almadar/shell-runtime';
import { KernelEngineProvider, type KernelEngineHost } from '@almadar/shell-web/providers';
import { kernelRefusalOf } from '@almadar/shell-web';
import { OrbPreview } from '@almadar/shell-web/runtime';
import type { ClientManifest } from '@almadar/core';
import { hostSignIn } from '@almadar/shell-web/auth/react';
import { registerHostPushSubscribe, webPushSubscribe } from '@almadar/shell-web/lib';
import { loadProgram, serverBase } from './client-program';
import { AuthProvider, useAuthContext } from './features/auth';
import Login from './features/auth/components/Login';
import { loadKernel } from './kernel-host';
import { Canvas3D, SceneCanvas } from '@almadar/kernel/client';
import { APP_ROOT } from './app-root';
import { LocaleRoot } from './locale';
import { ThemeProvider } from '@almadar/shell-web/core';

/** The browser's GPU answerer, made once the kernel module has loaded: a program's `gpu/` asks run on WebGPU in the page. */
const makeGpu: NonNullable<KernelEngineHost['gpu']> = (module) => new module.GpuHost();
const makeCanvas3D = (canvas: HTMLCanvasElement): Promise<Canvas3D> => Canvas3D.create(canvas);
const makeSceneCanvas = (canvas: HTMLCanvasElement): Promise<SceneCanvas> => SceneCanvas.create(canvas);
// The lazy pages' programs sit under the app root, at each page's orbRef.
const lazyLoader = new FetchSchemaLoader(APP_ROOT);

// `server: false` in client.json (`orb compile --backend-url none`): a static site whose program runs wholly in the browser.
function KernelApp({ programPath, server, signUp }: { programPath: string; server: boolean; signUp: boolean }): React.ReactElement {
  const [program, setProgram] = useState<OrbitalSchema | undefined>(undefined);
  const [failure, setFailure] = useState<Error | undefined>(undefined);
  useEffect(() => {
    loadProgram(programPath).then(setProgram, setFailure);
  }, [programPath]);
  const { auth, authority, user, signOut } = useAuthContext();
  const signInAsk = useMemo(() => (auth === null ? undefined : hostSignIn(auth)), [auth]);
  const location = useLocation();
  const navigate = useNavigate();
  const authRef = useRef(auth);
  authRef.current = auth;
  // Read through a ref so the transport stays one object while the saved session is restored beside the booting program.
  const accessToken = useCallback(async (): Promise<string | undefined> => (authRef.current ? authRef.current.idToken() : undefined), []);
  // The kernel says when the settled viewer changed; the program then starts afresh.
  const [epoch, setEpoch] = useState(0);
  const apiBase = program === undefined ? undefined : serverBase(program);
  useEffect(() => (apiBase === undefined ? undefined : registerHostPushSubscribe(webPushSubscribe(apiBase))), [apiBase]);
  const http = useMemo(() => createHttpTransport({ serverUrl: `${apiBase ?? ''}/api/orbitals`, refusalOf: kernelRefusalOf, getAccessToken: accessToken }), [apiBase, accessToken]);
  // The server booted with this program and serves no `/register`: a route that replaced the app's program would be a hole, so the client reports it registered.
  const transport = useMemo(
    () => ({ ...http, register: async () => ({ success: true, answer: registeredInProcess(true) }), unregister: async () => undefined }),
    [http],
  );
  if (failure) throw failure;
  const signingIn = isHostSignInRoute(location.pathname);
  // The program mounts while the saved session is restored: the kernel holds every page that is not public until the credential is told (EXEC-ENDPOINT-3).
  // It stays mounted, hidden, behind the sign-in form, so its kernel keeps the page the viewer asked for.
  return (
    <>
      {signingIn && <Login signUp={signUp} />}
      {program && (
        <div hidden={signingIn}>
          <OrbPreview
            key={epoch}
            schema={program}
            {...(server ? { transport } : {})}
            lazyLoader={lazyLoader}
            schemaPath={APP_ROOT}
            height="100dvh"
            frame="page"
            initialPagePath={`${location.pathname}${location.search}`}
            onPageChange={(path: string, replace?: boolean) => navigate(path, { replace })}
            authority={authority}
            {...(user !== null ? { viewerId: user.uid } : {})}
            onViewerChanged={(path) => {
              if (path) navigate(path, { replace: true });
              setEpoch((current) => current + 1);
            }}
            onSignIn={(_returnTo, path) => navigate(path ?? '/login')}
            onSignOut={() => void signOut()}
            onSignInAsk={signInAsk}
          />
        </div>
      )}
    </>
  );
}

export interface AppProps {
  manifest: ClientManifest;
}

export function App({ manifest }: AppProps): React.ReactElement {
  const loader = useCallback(() => loadKernel(manifest.language, manifest.islands), [manifest.language, manifest.islands]);
  const themeProps =
    manifest.themes.length > 0
      ? { themes: manifest.themes, defaultTheme: manifest.defaultTheme ?? undefined, defaultMode: manifest.defaultMode }
      : {};
  return (
    <ThemeProvider {...themeProps}>
      <KernelEngineProvider loader={loader} gpu={makeGpu} canvas3d={makeCanvas3D} sceneCanvas={makeSceneCanvas}>
        <AuthProvider>
          <BrowserRouter>
            <LocaleRoot manifest={manifest}>
              <Routes>
                <Route path="*" element={<KernelApp programPath={manifest.program} server={manifest.server} signUp={manifest.signUp} />} />
              </Routes>
            </LocaleRoot>
          </BrowserRouter>
        </AuthProvider>
      </KernelEngineProvider>
    </ThemeProvider>
  );
}

export default App;
