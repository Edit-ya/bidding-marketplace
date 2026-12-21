import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type ProxyOptions } from 'vite';

const API_TARGET = process.env.API_URL ?? 'http://localhost:4000';

const apiProxy: ProxyOptions = {
  target: API_TARGET,
  changeOrigin: true,
  configure(proxy) {
    // Server-Sent Events must stream through untouched: no buffering, no compression.
    proxy.on('proxyReq', (proxyReq, req) => {
      if (req.url?.startsWith('/api/events')) proxyReq.setHeader('Accept-Encoding', 'identity');
    });
    proxy.on('proxyRes', (proxyRes, req) => {
      if (req.url?.startsWith('/api/events')) {
        proxyRes.headers['cache-control'] = 'no-cache, no-transform';
        proxyRes.headers['x-accel-buffering'] = 'no';
      }
    });
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': apiProxy,
      '/images': { target: API_TARGET, changeOrigin: true },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      '/api': apiProxy,
      '/images': { target: API_TARGET, changeOrigin: true },
    },
  },
  // The main chunk (React, Router, Query, Radix) is ~200 kB gzipped; admin is split out.
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 800 },
});
