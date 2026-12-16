# TMTools

[![Tests](https://github.com/vmd1-robotics/tmtools/actions/workflows/tests.yml/badge.svg)](https://github.com/vmd1-robotics/tmtools/actions/workflows/tests.yml)
[![License: PolyForm Noncommercial + open forks](https://img.shields.io/badge/license-PolyForm%20NC%20%2B%20open%20forks-blue)](LICENSE)

TMTools runs the production side of a VEX robotics competition. It connects to
VEX Tournament Manager (TM) and turns match events into things that happen in
the venue: lights, camera switching, OBS scenes, music, instant replays, team
and audience displays, and phone notifications.

**[Try the live demo](https://tmtools-demo.vmd1.dev/)**. It runs
entirely in your browser against a made-up event with simulated devices.
Nothing is saved, and a reload resets it.

## What it does

- **Automations.** YAML/Jinja2 rules (the same model as Home Assistant) react
  to TM events such as a match being assigned, started or stopped, and call
  services on the integrations below.
- **Integrations.** VEX TM, Spotify, Blackmagic ATEM, ZerOS lighting
  (OSC), OBS, WLED, generic OSC and VISCA-over-IP PTZ cameras.
- **Timers and prompter.** Field timers, cue sheets and a stage prompter, all
  driven from the TM schedule.
- **Recording and instant replay.** A capture agent on the AV laptop records
  matches and cuts replay clips; OBS plays them from a browser source.
- **Public pages.** A public event site, per-room displays, OBS overlays and
  phone match alerts (Web Push).
- **Admin app.** A React single-page app with role-based access, API keys and
  an audit log. Sign in with any OIDC provider, or with a local emergency
  admin account.

The backend is FastAPI on Postgres and Redis, with S3-compatible object
storage for recordings. Several replicas can run side by side; one wins a
Redis leader lock and drives the integrations. For the architecture, schema,
API and RBAC model, see [`source-of-truth.md`](source-of-truth.md).

## Repository layout

| Path | What |
|---|---|
| `backend/` | FastAPI app: leader election, integrations, automation engine, REST routers, WebSocket fan-out |
| `frontend/` | React + Vite admin SPA, public pages and the GitHub Pages demo |
| `alembic/` | Postgres migrations (at the repo root, not under `backend/`) |
| `tools/` | Capture agent, VAPID key generator and other operational scripts |
| `Dockerfile` | Builds both published images (`backend` and `frontend` targets) |

## Quick start with Docker Compose

The images are published to GitHub Container Registry for amd64 and arm64:

| Image | Contents |
|---|---|
| `ghcr.io/vmd1-robotics/tmtools:backend` | The API with the built SPA bundled in, on port 8000. This is all most setups need. |
| `ghcr.io/vmd1-robotics/tmtools:frontend` | Just the SPA behind nginx, on port 8080, for setups that serve it separately |

### Single machine

Save this as `compose.yml`. It runs the app with Postgres, Redis and MinIO,
and handles migrations and bucket creation for you.

```yaml
services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: tmtools
      POSTGRES_PASSWORD: tmtools
      POSTGRES_DB: tmtools
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U tmtools"]
      interval: 5s
      retries: 10

  redis:
    image: redis:7-alpine
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 5s
      retries: 10

  minio:
    image: cgr.dev/chainguard/minio
    command: server /data --console-address ":9001"
    environment:
      MINIO_ROOT_USER: minioadmin
      MINIO_ROOT_PASSWORD: minioadmin
    ports:
      - "9000:9000"   # presigned URLs: browsers and the capture agent reach this
      - "9001:9001"   # MinIO console
    volumes:
      - miniodata:/data

  bucket-init:
    image: cgr.dev/chainguard/minio-client:latest-dev
    depends_on:
      - minio
    environment:
      MC_HOST_local: http://minioadmin:minioadmin@minio:9000
    entrypoint:
      - /bin/sh
      - -c
      - until mc mb --ignore-existing local/tmtools; do sleep 2; done

  migrate:
    image: ghcr.io/vmd1-robotics/tmtools:backend
    command: ["alembic", "upgrade", "head"]
    environment: &app-env
      POSTGRES_DSN: postgresql+asyncpg://tmtools:tmtools@postgres:5432/tmtools
      REDIS_URL: redis://redis:6379/0
      # Generate both once (see "Configuration") and keep them: they sign
      # sessions and encrypt integration secrets.
      SECRET_KEY: ${SECRET_KEY:?set SECRET_KEY}
      ENCRYPTION_KEY: ${ENCRYPTION_KEY:?set ENCRYPTION_KEY}
      ADMIN_LOCAL_PASSWORD: ${ADMIN_LOCAL_PASSWORD:?set ADMIN_LOCAL_PASSWORD}
      S3_ENDPOINT_URL: http://minio:9000
      S3_PUBLIC_ENDPOINT_URL: http://localhost:9000
      S3_BUCKET: tmtools
      S3_ACCESS_KEY: minioadmin
      S3_SECRET_KEY: minioadmin
    depends_on:
      postgres:
        condition: service_healthy

  app:
    image: ghcr.io/vmd1-robotics/tmtools:backend
    environment: *app-env
    ports:
      - "8000:8000"
    depends_on:
      migrate:
        condition: service_completed_successfully
      redis:
        condition: service_healthy
      bucket-init:
        condition: service_completed_successfully
    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request as u; u.urlopen('http://localhost:8000/healthz')"]
      interval: 10s
      retries: 6

volumes:
  pgdata:
  miniodata:
```

Create a `.env` next to it and start the stack:

```bash
cat > .env <<EOF
SECRET_KEY=$(python3 -c "import secrets; print(secrets.token_urlsafe(32))")
ENCRYPTION_KEY=$(python3 -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())")
ADMIN_LOCAL_PASSWORD=pick-a-password
EOF

docker compose up -d
```

Open <http://localhost:8000/admin_login> and sign in as `admin_local` with
`ADMIN_LOCAL_PASSWORD`. Then add your integrations (starting with VEX TM) on
the Integrations page. Run `docker compose logs -f app` to watch it start.

The session cookie is `Secure`. Browsers accept that on `http://localhost`,
but on any other hostname you need HTTPS, normally from a reverse proxy.

### Building the image yourself

To run your own checkout instead of the published image, add the build to the
`migrate` and `app` services. A second file keeps the example above untouched.
Save it as `compose.build.yml`:

```yaml
services:
  migrate:
    build:
      context: .
      target: backend
  app:
    build:
      context: .
      target: backend
```

```bash
docker compose -f compose.yml -f compose.build.yml up -d --build
```

### Extra replicas

Run more app containers for failover or for more WebSocket capacity. Every
replica must share the same Postgres, Redis and S3, and all of them may
contend for the leader lock. To add a worker that serves requests but never
drives the integrations, set `LEADER_ELIGIBLE=false`:

```yaml
  app-worker:
    image: ghcr.io/vmd1-robotics/tmtools:backend
    environment:
      <<: *app-env
      LEADER_ELIGIBLE: "false"
    depends_on:
      migrate:
        condition: service_completed_successfully
```

Put a reverse proxy in front of the replicas that supports WebSockets (the
`/ws` paths).

### Serving the frontend separately

The `frontend` image only serves the SPA. A reverse proxy must send `/api`,
`/auth`, `POST /admin_login`, `/ws`, `/healthz` and `/readyz` to the backend and
everything else to the frontend, so the browser sees a single origin.
[`frontend/nginx.conf`](frontend/nginx.conf) documents the routes.

## Image integrity

Both images check their own files before they start. At build time the Dockerfile records a SHA-256 of
every file the container runs (the app, Python and its packages, the served frontend). At start,
`/opt/tmtools-integrity/integrity.sh verify` compares them and refuses to start, naming the files, if any was
modified, deleted or added. The backend image does this in its default entrypoint. A Compose file that replaces
the entrypoint must run the check itself, for example:

```yaml
    entrypoint: ["sh", "-c", "/opt/tmtools-integrity/integrity.sh verify && exec uvicorn backend.main:app --host 0.0.0.0 --port 8000 --workers 1"]
```

The check takes a couple of seconds. `TMTOOLS_INTEGRITY=warn` logs a failure and starts anyway. The code in the
backend image is owned by root and not writable by the app user.

This catches changed files in an otherwise unchanged image. It cannot protect against an attacker who replaces
the whole image, so pin the image by digest (`image: ghcr.io/vmd1-robotics/tmtools:backend@sha256:...`) and
verify its cosign signature before running it.

## Building from source

### Docker images

```bash
docker build --target backend  -t tmtools:backend .    # API + bundled SPA (the default target)
docker build --target frontend -t tmtools:frontend .   # SPA behind nginx only
```

The first stage builds the SPA with Node 20 (`npm ci && npm run build`); the
backend stage copies the result into `backend/static/frontend/`, where the API
serves it. The backend image runs as a non-root user, with exactly one worker
per container.

### Without Docker

You need Python 3.12+, Node 20+, `ffmpeg`, and running Postgres, Redis and
S3-compatible storage (the compose file above works: `docker compose up -d
postgres redis minio bucket-init`; add `ports:` for Postgres and Redis if you
use the host ports below).

```bash
cp .env.example .env     # fill in SECRET_KEY, ENCRYPTION_KEY, ADMIN_LOCAL_PASSWORD, DSNs

python3 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
alembic upgrade head
uvicorn backend.main:app --port 8000
```

```bash
cd frontend
npm ci
npm run dev              # http://localhost:5173, proxies /api, /auth and /ws to :8000
```

To have the backend serve a production build of the SPA, run `npm run build`
in `frontend/` and copy `frontend/dist/` to `backend/static/frontend/`.

### The demo

```bash
cd frontend
npm run build:demo       # static site in frontend/dist, served from the root; set VITE_BASE=/tmtools/ for a project-page URL
```

This builds the same app with `VITE_DEMO=true`, which swaps the backend for a
fake in-browser API and a match simulator. It needs `ffmpeg` to generate the
sample replay clip. A push to `main` that touches `frontend/` redeploys it to
GitHub Pages.

## Configuration

Everything is configured with environment variables; `.env.example` lists them
all. The ones you need to know about:

| Variable | Notes |
|---|---|
| `POSTGRES_DSN` | asyncpg DSN, e.g. `postgresql+asyncpg://user:pass@host:5432/db` |
| `REDIS_URL` | e.g. `redis://host:6379/0` |
| `SECRET_KEY` | **Required.** Signs session cookies and prompter tokens. |
| `ENCRYPTION_KEY` | Fernet key. Needed to store integration credentials. Losing it makes stored credentials unreadable. |
| `ADMIN_LOCAL_PASSWORD` | Password for the `admin_local` emergency login. `/admin_login` is disabled while unset. |
| `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | Optional single sign-on with any OIDC provider. Group names come from `OIDC_GROUPS_CLAIM` (default `groups`) and map to roles: `tmtools-admin` has full access, `tmtools-staff` has read access and alerts. |
| `S3_ENDPOINT_URL`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_REGION` | S3-compatible storage for recordings and replay clips. Also editable on the Settings page. |
| `S3_PUBLIC_ENDPOINT_URL` | The S3 URL that browsers and the capture agent can reach. Set it whenever `S3_ENDPOINT_URL` is an internal name such as `http://minio:9000`. |
| `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT` | Enable Web Push. Generate keys once with `python tools/generate_vapid_keys.py`. Without them, room displays still work but phone push is off. |
| `LEADER_ELIGIBLE` | `false` stops a replica from contending for the leader lock. |
| `LOG_LEVEL` | Default `INFO`. |

## Capture agent

The AV laptop that receives the ATEM program feed runs a small agent to record
matches and cut replay clips. It talks only to the TMTools server. Copy
[`tools/capture_agent/capture-setup.sh`](tools/capture_agent/capture-setup.sh)
to the laptop and run `bash capture-setup.sh`. It installs the agent, asks for
the server URL and an API key, and starts it. A macOS menu-bar app build is
also available; see [`tools/capture_agent/README.md`](tools/capture_agent/README.md).

## Tests

```bash
# Backend: needs Postgres, Redis and MinIO, plus ffmpeg for the media tests
cd backend && pytest --cov=backend --cov-report=term-missing

# Frontend
cd frontend && npx tsc --noEmit && npm test
cd frontend && npm run e2e     # Playwright, needs a running stack seeded with tools/e2e_seed.py
```

The backend tests expect Postgres on port 5433 and Redis on port 6380 (the
defaults in `.env.example`). CI runs all of this on every pull request and
requires 80% backend coverage. [`docs/TESTING.md`](docs/TESTING.md) has more.

## Contributing

Open a pull request rather than committing to `main`. Update
[`source-of-truth.md`](source-of-truth.md) in the same change when you alter
routes, permissions, models, settings, integrations or deployment.

## License

Source-available and **noncommercial**: [PolyForm Noncommercial 1.0.0](LICENSE)
plus Additional Terms. You may run, study and modify it for noncommercial
purposes (schools, clubs, charities and personal use are fine). Forks and
modified versions must keep the attribution ("based on TMTools by Vivaan"),
publish their full source under the same license, and may not be sold or
offered as a paid product or service. Copyright 2025-2026 Vivaan.
