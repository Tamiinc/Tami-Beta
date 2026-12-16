import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  const appVersion = (process.env.TAMI_APP_VERSION || '27.0').trim() || '27.0';
  const rawGen = (process.env.TAMI_BUILD_GENERATION || '').trim();
  const buildGen = /^[A-Za-z0-9]{2,8}$/.test(rawGen) ? rawGen : 'C26';
  const rawCountry = (
    process.env.VITE_TAMI_COUNTRY_CODE ||
    process.env.TAMI_REGION_CODE ||
    'vn'
  )
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .slice(0, 2);
  const defaultCountry = rawCountry.length === 2 ? rawCountry : 'vn';

  return {
    define: {
      __TAMI_APP_VERSION__: JSON.stringify(appVersion),
      __TAMI_BUILD_GENERATION__: JSON.stringify(buildGen),
      __TAMI_DEFAULT_COUNTRY__: JSON.stringify(defaultCountry),
      __TAMI_CLIENT_ENV__: JSON.stringify((process.env.VERCEL_ENV || 'local').trim().toLowerCase()),
      __TAMI_CLIENT_COMMIT__: JSON.stringify((process.env.VERCEL_GIT_COMMIT_SHA || '').trim()),
      __TAMI_CLIENT_DEPLOYMENT_ID__: JSON.stringify((process.env.VERCEL_DEPLOYMENT_ID || '').trim()),
      __TAMI_BUILD_TIMESTAMP__: JSON.stringify(new Date().toISOString()),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'apple-touch-icon.png',
          'assets/tami-logo.png',
          'assets/aistudio/5630_f5f60a2a.png',
        ],
        manifest: {
          id: '/',
          name: 'Tami Chat',
          short_name: 'Tami Chat',
          description:
            'Tami Chat — Mạng xã hội và nhắn tin cộng đồng với giao diện Liquid Glass quang học.',
          theme_color: '#14161D',
          background_color: '#14161D',
          display: 'standalone',
          orientation: 'portrait-primary',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallback: null,
          importScripts: ['/push-sw.js'],
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,jpg,webp,woff,woff2}'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const baseDir = typeof import.meta.dirname === 'string' ? import.meta.dirname : process.cwd();
          const distDir = path.resolve(baseDir, 'dist');
          const srcAssets = path.resolve(baseDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(typeof import.meta.dirname === 'string' ? import.meta.dirname : process.cwd(), '.'),
      },
    },
    build: {
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('firebase')) return 'vendor-firebase';
            if (id.includes('livekit-client')) return 'vendor-livekit';
            if (id.includes('pdfjs-dist')) return 'vendor-pdf';
            if (id.includes('xlsx')) return 'vendor-xlsx';
            if (id.includes('mammoth') || id.includes('jszip')) return 'vendor-docs';
            if (id.includes('lucide-react') || id.includes('motion')) return 'vendor-ui';
            return undefined;
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
