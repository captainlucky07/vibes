// Minimal `window` shim for node-env vitest suites that transitively import
// `src/api/base44Client.js` → `src/lib/app-params.js` (reads `window.location`
// at module load). Referenced from vitest configs via `test.setupFiles`.
if (typeof globalThis.window === 'undefined') {
  const ORIGIN = 'http://localhost:5173';
  globalThis.window = {
    location: { origin: ORIGIN, href: `${ORIGIN}/`, hash: '', search: '', pathname: '/' },
    history: { replaceState() {} },
    localStorage: {
      _s: new Map(),
      getItem(k) { return this._s.has(k) ? this._s.get(k) : null; },
      setItem(k, v) { this._s.set(k, String(v)); },
      removeItem(k) { this._s.delete(k); },
    },
  };
}
if (typeof globalThis.document === 'undefined') {
  globalThis.document = { title: '' };
}
