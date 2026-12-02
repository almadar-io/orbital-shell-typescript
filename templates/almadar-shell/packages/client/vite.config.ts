import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

const CHUNKS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ['kernel', ['/node_modules/@almadar/kernel/']],
  ['react', ['/node_modules/react/', '/node_modules/react-dom/', '/node_modules/scheduler/']],
  ['firebase', ['/node_modules/firebase/', '/node_modules/@firebase/']],
];

function manualChunk(id: string): string | undefined {
  for (const [name, markers] of CHUNKS) {
    if (markers.some((marker) => id.includes(marker))) return name;
  }
  return undefined;
}

export default defineConfig(({ mode }) => {
  // `orb compile` writes the project's .env at its root (VITE_API_URL, or VITE_SERVER=none).
  const envDir = path.resolve(__dirname, '../..');
  const env = loadEnv(mode, envDir, '');
  const backendUrl = env.VITE_API_URL || 'http://localhost:3030';
  const wsUrl = backendUrl.replace('http://', 'ws://').replace('https://', 'wss://');

  // The shell's asset base: "/" by default; a relative base ("./") lets one build be served from any prefix (a shared shell origin).
  const base = process.env.ALMADAR_SHELL_BASE ?? '/';

  return {
    envDir,
    base,
    plugins: [react()],

    resolve: {
      alias: {
        '@design-system': path.resolve(__dirname, '../../../design-system'),
        '@': path.resolve(__dirname, './src'),
        '@generated': path.resolve(__dirname, './src/generated'),
        '@pages': path.resolve(__dirname, './src/pages'),
        '@app/shared': path.resolve(__dirname, '../shared/src'),
        '@shared': path.resolve(__dirname, '../shared/src'),
      },
      // One copy of each package that carries React context or a global registry, also when @almadar/* are linked
      // from a workspace (scripts/build-web-client.mjs --workspace) and resolve their own.
      dedupe: ['react', 'react-dom', 'react-router-dom', '@tanstack/react-query', 'zustand', '@almadar/shell-web'],
    },

    server: {
      host: true,
      port: 5173,
      proxy: {
        '/api': {
          target: backendUrl,
          changeOrigin: true,
        },
        '/ws': {
          target: wsUrl,
          ws: true,
        },
      },
    },

    build: {
      outDir: 'dist',
      sourcemap: mode === 'development',
      rollupOptions: {
        // The desktop host's loopback sign-in page ships beside the app (src/native-sign-in.ts).
        input: {
          main: path.resolve(__dirname, 'index.html'),
          nativeSignIn: path.resolve(__dirname, 'native-sign-in.html'),
          // The push service worker keeps a fixed name at the site root, so it can take the whole site as scope.
          pushWorker: path.resolve(__dirname, 'push-worker/orbital-push-sw.ts'),
        },
        output: {
          manualChunks: manualChunk,
          entryFileNames: (chunk) => (chunk.name === 'pushWorker' ? 'orbital-push-sw.js' : 'assets/[name]-[hash].js'),
        },
      },
    },

    test: {
      environment: 'jsdom',
      globals: true,
    },
  };
});
