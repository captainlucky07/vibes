import base44 from "@base44/vite-plugin"
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
//
// The @base44/vite-plugin is retained ONLY for its SDK import-alias handling and
// dev proxy to the Base44 backend while the app still runs on Base44. Every
// user-facing / telemetry injection is disabled:
//   - analyticsTracker  → no Base44 analytics in the bundle
//   - navigationNotifier → no route postMessage to a parent frame
//   - hmrNotifier        → no HMR bridge to the Base44 builder
//   - visualEditAgent    → no click-to-edit agent / floating builder button
// The plugin is removed entirely in Phase 1 (backend independence).
export default defineConfig({
  plugins: [
    base44({
      legacySDKImports: process.env.BASE44_LEGACY_SDK_IMPORTS === 'true',
      hmrNotifier: false,
      navigationNotifier: false,
      analyticsTracker: false,
      visualEditAgent: false
    }),
    react(),
  ]
});
