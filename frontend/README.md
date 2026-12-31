# TMTools frontend

React 18 + Vite 5 + TypeScript (strict) admin SPA for TMTools, per
`source-of-truth.md` (project wiki) §15/§17/§21.
Talks to the FastAPI backend in [`../backend/`](../backend/).

## Development

```bash
npm install
npm run dev
```

The dev server proxies `/api`, `/auth`, `/admin_login` (POST only), `/ws`,
`/prompter`, and `/overlay` to the backend (default
`http://localhost:8000`, override with `VITE_API_BASE_URL`) — see
`vite.config.ts`. Everything else is this SPA, matching the single-origin
design the production deployment uses (an ingress splitting by path
instead of Vite's dev proxy).

To exercise the app behind a reverse proxy at a real-looking hostname
(`https://vex.localhost`) with real OIDC login instead of the emergency
admin form, see `../local-testing/README.md`.

## Building

```bash
npm run build   # tsc -b && vite build
```
