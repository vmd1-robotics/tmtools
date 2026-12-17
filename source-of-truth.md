# TMTools — Source of Truth

**Last verified against the codebase:** 2026-12-17 (images check their own files before starting, `tools/image-integrity/`; demo served at tmtools-demo.vmd1.dev, Vite base `/`; README rewritten: what it does, tested single-machine Compose example using the published ghcr images and Chainguard MinIO, build-from-source override, extra-replica snippet, build/test/config sections; a GitHub Pages demo runs the SPA on a fake in-browser API, `frontend/src/demo/`; capture agent has a Mac menu-bar app, `tools/capture_agent/mac_app/`; the big-screen `/site/leaderboard` page was removed and `/notify` uses the site theme; the backend serves no HTML pages: site, notify, room, prompter, overlay and replay are SPA routes, `GET /api/v1/public/prompter[-index]` added, site export ships the SPA in static mode; `/admin_login` page is the SPA's, the backend only owns the POST; deleting an integration clears its cached `tm:<entity_id>:*` Redis keys; admin UI has a dark mode (sun/moon button in the account row; `lib/theme.ts`, `dark` class on `<html>`, palette as CSS variables in `index.css` consumed by `tailwind.config.js`); admin UI is permission-aware: nav, Ctrl K and phone tabs hide pages the principal cannot read, `AccessGuard` shows a no-access notice instead of mounting them, dashboard/settings/analysis only query what the principal may read; admin UI redesigned: flat neutral theme on Tailwind + Preline plugin, sidebar/bottom-tab app shell, redesigned Analysis desk; a connecting capture agent auto-creates the `capture` integration; permission catalogue + API key presets in the UI; `docs/AUTHENTIK_SETUP.md` removed; planning docs and QA report removed; image mirror host is the `MIRROR_REGISTRY` repo variable; capture-setup.sh tries several frame rates on macOS (a wrong one gives "Could not lock device for configuration"); capture agent has a self-contained `capture-setup.sh` (setup + start, reuses saved setup); Settings can download the public site as a static zip for Cloudflare Pages; event Pi runs the pre-rename compat build with #108-#111; chroma-keyed bot and team photos replace the 360/team videos; automation events always resolve their fieldID (skip instead of fail on empty values); Match Control falls back to the TM match tuple when the schedule has no entry; PTZ integration no longer uses `loop.sock_sendto` (uvloop); optional Let's Encrypt wildcard via Cloudflare DNS-01 in `stack/edge.yml`; `tools/media-ssd/` LUKS helper for the recording SSD; Authelia `tmtools` OIDC client uses implicit consent; project renamed to tmtools across code and history; team-site colours configurable via the `site` setting `theme`, neutral defaults; licence changed to PolyForm Noncommercial + Additional Terms; vex_tm `current_field` state; vex_tm status follows the TM WebSocket; issues #29, #21, #46 closed as verified/done, PR #73 closed unmerged; overlay state persisted across reloads, station timer screen now shows real timer instances, Timer-Teleprompter merged into Comms, field state snapshot for Match Control, legacy `modules/`/`storage/`/old tools removed, leader command bus + non-leader replicas + scale profile, public-site response cache + compression after a k6 load test, lighting behind oauth2-proxy (OIDC, swappable provider) + capture agent deletes uploaded files + sites theme env passthrough + `main` + VEX Events rate-limit fix + #29 mock shapes + team-site feedback pass + open team notifications / QR removal + example.com stack: split compose, host-based Traefik, self-signed wildcard, LLDAP, lighting, Mumble, tunnel and dns profiles, Alembic head `d1e2f3a4b5c6`)

This is the single authoritative description of what is in this repository: architecture, decisions, data model, API surface, RBAC, frontend, deployment and tests. It replaces `tm_update_plan.md` (the original v3.0 rewrite plan). Where the old plan and the code disagreed, **the code wins** and this document records the code.

> **Keeping this file correct:** any change to behaviour, routes, schema, permissions, settings, env vars, integrations, UI pages, deployment or tests must update this file in the same change (also required by `CLAUDE.md`). If you find a mismatch, fix this file.

> **Branding constants:** `backend/core/brand.py` holds `PRODUCT_NAME`, `SLUG`, `REDIS_PREFIX` (all `tmtools:` Redis keys/channels/streams are built from it), `API_KEY_PREFIX` and `SESSION_COOKIE_NAME`. Remaining literals are data-level (DB/user/bucket, role and Authelia group names, OIDC client id, the `TMToolsError` class name, frontend strings) and need a migration to change.
>
> **Naming:** the product and every internal identifier are **TMTools** (`tmtools:*` Redis keys, `tmtools-*` roles and Authelia groups, `tmtools` DB/user/bucket and k8s names, `tmt_` API key prefix, error class `TMToolsError`). A legacy internal codename was renamed away on 2026-11-19 (see the change history). **The live event server was built before that and still uses the legacy names** (Redis keys, roles, Authelia group, DB/user/bucket, OIDC client, legacy-prefix API keys) until it is migrated; do not deploy a build from `main` to it without that migration.

---

## Table of contents

1. [What this is](#1-what-this-is)
2. [Principles and hard rules](#2-principles-and-hard-rules)
3. [Repository layout](#3-repository-layout)
4. [Runtime architecture](#4-runtime-architecture)
5. [Configuration (env vars and system settings)](#5-configuration)
6. [Data model (Postgres)](#6-data-model-postgres)
7. [Redis keyspace and event bus](#7-redis-keyspace-and-event-bus)
8. [Integrations](#8-integrations)
9. [Automation and scripting engine](#9-automation-and-scripting-engine)
10. [Feature modules](#10-feature-modules)
11. [HTTP API](#11-http-api)
12. [WebSockets](#12-websockets)
13. [Public and OBS pages (SPA routes)](#13-public-and-obs-pages-spa-routes)
14. [Auth, sessions and RBAC](#14-auth-sessions-and-rbac)
15. [Frontend (admin SPA)](#15-frontend-admin-spa)
16. [Backend module boundaries](#16-backend-module-boundaries)
17. [Frontend rules](#17-frontend-rules)
18. [Testing](#18-testing)
19. [Build, CI and deployment](#19-build-ci-and-deployment)
20. [Local development and tooling](#20-local-development-and-tooling)
21. [Design system](#21-design-system)
22. [Known gaps, legacy leftovers and discrepancies](#22-known-gaps-legacy-leftovers-and-discrepancies)
23. [Change history](#23-change-history)

---

## 1. What this is

A VEX competition-control system. It connects to one or more VEX Tournament Manager (TM) field-set servers and, driven by match events, controls Spotify, ATEM, ZerOS, OBS, WLED, generic OSC and PTZ cameras through a YAML/Jinja2 automation engine. It also provides:

- an EMCEE **teleprompter** (server-synced timer, cues, match preview);
- **OBS overlays** with chroma-keyed bot and team photos and team spotlight;
- **team profiles** (TM + VEX Events scraper, AI "high potential" flag, chroma-keyed photo pipeline);
- **rooms** with public displays and **Web Push** team/staff notifications;
- **event agenda** (day / finals agendas on the public site and announced to the rooms);
- **button pages** (Stream-Deck-style action buttons);
- a **public team-facing website** (`/site`) with leaderboards and match recordings;
- an in-browser **photo booth** (`/record`).

Everything operational is managed from the admin UI. Only initial deployment (the stack's env file and secrets) is outside the UI. The only exception credential is the break-glass `admin_local` account (password from env).

It is a full rewrite of the original single-instance Flask/JSON-file tool into a clustered **FastAPI + Postgres + Redis** backend with a **React + Vite** admin SPA. Licence: **PolyForm Noncommercial 1.0.0 + Additional Terms** (attribution, forks must publish their source under the same terms, no selling; copyright Vivaan; changed from AGPL-3.0 on 2026-11-19, see the change history).

## 2. Principles and hard rules

1. **UI-only management.** No operator should edit files or run commands to configure the system.
2. **Postgres is the source of truth.** Redis holds cache, sessions, leader lock, pub/sub and timer runtime state. The app degrades (does not halt) if Redis is down: no leader election (the node runs everything as leader), no WS fan-out, no schedule/team caching; the Dashboard shows a "Redis unavailable" banner.
3. **Single-leader execution.** Only the elected leader runs integration clients, the automation engine, timers, scraper, predictor and notification service. Passive nodes serve the API/SPA and proxy leader-only calls.
4. **Exactly one uvicorn worker per pod** (`--workers 1`); multiple workers would each contend for the leader lock.
5. **No blocking calls in the event loop.** See [§16.3](#163-async-discipline).
6. **The predicted score is never exposed** to any user-facing surface; only the boolean `high_potential` flag is.
7. **No secrets in the audit log.** Settings values whose keys contain `secret`, `token`, `password` or `access_key` are redacted before auditing.
8. **Credentials at rest:** every `secret: true` integration config field is Fernet-encrypted (`ENCRYPTION_KEY`) before storage in Postgres JSONB.
9. **Cross-module communication goes through the event bus** (`tmtools:events`) or the Loader public API — never direct imports across boundaries ([§16](#16-backend-module-boundaries)).
10. **WebSocket reconnect:** all WS clients show "Reconnecting…" and back off exponentially (1s → 30s cap).
11. **Admin UI** targets desktop and iPad landscape (≥768px); the teleprompter pages are iPad-optimised. Phones are only required for the public/notify/site pages.

## 3. Repository layout

```
.
├── backend/                     FastAPI app (package `backend`, run as backend.main:app)
│   ├── main.py                  App factory + lifespan; ONLY place that wires leader/managers
│   ├── loader.py                Integration registry, live instances, hot-reload, debug log
│   ├── core/                    db, redis, settings, security, sessions, dependencies (RBAC),
│   │                            audit, ntfy, request_context, service_validation, exceptions
│   ├── models/                  SQLAlchemy ORM (one file per area)
│   ├── schemas/                 Pydantic v2 request/response + frozen EventBusMessage
│   ├── routers/                 One APIRouter per resource group (+ ws.py)
│   ├── modules/
│   │   ├── leader.py            Redis lock leader election
│   │   ├── automation/engine.py YAML + Jinja2 engine
│   │   ├── timer/manager.py     Timer-Teleprompter manager
│   │   ├── scraper/scraper.py   TM + VEX Events API scraper
│   │   ├── predictor/           OPR regression + high-potential flag
│   │   ├── media/               ffmpeg processor, S3 helpers, image helpers
│   │   ├── notifications/       logic (pure), service (leader loop), delivery (Web Push)
│   │   ├── (comms/ was removed 2026-11-26)
│   │   ├── site/leaderboards.py Public-site leaderboards/highlights (pure)
│   │   └── integrations/        base.py + one folder per domain (see §8)
│   ├── static/                  only the built SPA, baked in at static/frontend/ by the Dockerfile
│   │                            (no hand-written HTML: every page is a SPA route)
│   ├── tests/                   pytest suite (see §18)
│   ├── requirements.txt, pytest.ini
├── frontend/                    React + Vite admin SPA, vitest unit tests, Playwright e2e
├── alembic/ + alembic.ini       Migrations (repo root, NOT under backend/)
├── docs/                        API.md (generated), TESTING.md,
│                                modules/ (vendor API doc: VEX TM API)
├── tools/                       Operational scripts (see §20)
├── .github/workflows/           tests.yml, docker-publish.yml
├── Dockerfile, .env.example, LICENSE, README.md
├── source-of-truth.md           THIS FILE
└── CLAUDE.md                    Instructions for Claude Code (requires keeping this file updated)
```

## 4. Runtime architecture

### 4.1 Process and lifespan (`backend/main.py`)

- `create_app()` refuses to start if `SECRET_KEY` is unset. App title `TMTools`, version `1.0.0`. Middleware: `RequestContextMiddleware` and `PublicCacheMiddleware` (`backend/core/public_cache.py`: single-flight cache of 200 responses for `GET /api/v1/public/site/*` except `/image/*`, TTL `PUBLIC_CACHE_TTL_SECONDS`; two layers: in-process (at most 512 entries) and Redis `tmtools:pubcache:<path>?<query>` shared by every app container (best effort: errors or >250 ms just compute locally); any successful POST/PUT/PATCH/DELETE on the app clears both layers (read-your-writes for admins; another container's in-process copy still lives out its TTL); `X-Cache: HIT|HIT-REDIS|MISS` and `Cache-Control: public, max-age=<ttl>` on cached routes). `/site` is served with `Cache-Control: public, max-age=60`. Logging is configured from `LOG_LEVEL` (default `INFO`).
- `lifespan` checks Postgres/Redis (warns, never crashes), starts the WS `ConnectionManager` Redis fan-out on **every** node, builds `TimerManager`, `Loader`, `AutomationEngine`, `Scraper`, `Predictor`, `NotificationService`, then starts `LeaderElection`.
- `on_promoted`: `loader.load_all()` → `timer_manager.start()` → `automation_engine.start()` → `scraper.start()` → `predictor.start()` → `notification_service.start()`; then publish them on `app.state`. `on_demoted` reverses this and clears `app.state`.
- Shutdown tears down all leader-only services **before** releasing the lock (split-brain protection).
- Probes: `GET /healthz` (liveness, no dependency checks), `GET /readyz` (200 if Postgres is up even when Redis is down — status `degraded`; 503 only when Postgres is down).
- The SPA is served by a catch-all registered **last** (`/{full_path:path}` with path-traversal containment), only if `backend/static/frontend/` exists. `/assets` is mounted statically. It serves files from the build as they are, except `sw.js` (`Cache-Control: no-cache`, `Service-Worker-Allowed: /`) and `notify.webmanifest` (`application/manifest+json`). The backend serves no UI pages of its own: API, WebSocket, auth, probes and this catch-all.

### 4.2 High availability

- **Leader lock:** Redis key `tmtools:leader:lock`, TTL 30s, renewed every 10s by a dedicated task using atomic Lua check-and-renew/check-and-release scripts. Value is `<pod_ip>:<port>` so passive nodes can reach the leader. Backoff on Redis failure caps at 5 minutes. If renewal fails, the node tears down leader services first (split-brain protection) and fires ntfy. Followers never contend with a healthy leader: they only read the key and race (`SET NX`, after a 0-0.5 s jitter) once it is free, so leadership changes only when the leader fails, shuts down or loses Redis, and a restarted former leader rejoins as a follower. `LEADER_ELIGIBLE=false` (`settings.LEADER_ELIGIBLE`) makes a container a pure worker that never contends; at least one container must stay eligible. `/ws/*` (the prompter and the other leader-only sockets) only works on the leader (close code 4013 elsewhere); in the stack HAProxy routes it to whichever node answers 200 on `/leaderz`.
- **Leader commands (Redis command bus, `backend/core/command_bus.py`, handlers in `backend/modules/leader_commands.py`):** a passive node never HTTP-forwards to the leader. After its own permission checks it XADDs a command to the stream `tmtools:cmd:stream` and BLPOPs a reply on `tmtools:cmd:reply:<id>`; the leader (consumer group `leader`, started on promotion, stopped on demotion) runs it and replies `{status, result|detail}`. Kinds: `integration.service`, `integration.state`, `integration.oauth_token`, `integration.test`, `integration.spotify_library`, `timer.action` (start/stop/reset) and `automation.trigger`; errors map to HTTP (400/404/503 from the handler, 504 if nobody answered within the 10 s command lifetime, 503 if Redis is down). Guarantees: every command carries `expires_at` and the leader drops (504) one that is already expired, so a command sent during a failover is run by the new leader only if it still lives and never late; at most once (acked before running, so a crash loses it rather than replaying); commands for the same `target` (entity id) run in stream order, different targets in parallel; the stream is trimmed (~1000). The route code lives in `routers/_leader.py` (`is_passive`, `run_on_leader`). Reads: the leader's `StateMirror` copies each running integration's `get_state()` to `tmtools:integration:state:<id>` (TTL 10 s, every 2 s) and a passive `GET /integrations/{id}/state` answers from there, falling back to a `integration.state` command. `/oauth_token`, `/test` and `/spotify/library` now work on passive nodes too.
- **Config changes** are persisted to Postgres then published on `tmtools:config_change`; the leader hot-reloads the affected component (integrations by the Loader, automations/scripts/timers by their managers). No restarts.
- **Replicas:** the app runs as multiple single-worker containers contending for one Redis leader lock (see the `scale` profile in `stack/core.yml`).
- **Redis:** the app uses a single `REDIS_URL`; Sentinel/HAProxy failover is infrastructure's job (no Sentinel client in the app).

### 4.3 Data flow

```
TM server ──WS/REST──▶ vex_tm integration ──▶ tmtools:events (Redis pub/sub)
                                             │
      ┌───────────────┬────────────┬─────────┼───────────┬────────────────┐
  Automation      TimerManager  Scraper   Predictor  NotificationService  ws.ConnectionManager
  engine          (matchStopped) (fieldMatch-  (fieldMatch-  (schedule ticks,    (fan-out to
  (triggers →      → state       Assigned →    Assigned →    fieldMatchAssigned)  browsers/iPads/
  call_service)                  profiles)     flag)                              OBS)
```

## 5. Configuration

### 5.1 Environment variables (`backend/core/settings.py`, `.env.example`)

| Variable | Default | Notes |
|---|---|---|
| `POSTGRES_DSN` | `postgresql+asyncpg://tmtools:tmtools@localhost:5433/tmtools` | asyncpg DSN |
| `POD_IP` | none | optional node address override; falls back to local IP detection |
| `REDIS_URL` | `redis://localhost:6380/0` | single endpoint |
| `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | empty | Authentik (or any OIDC; Authelia locally) |
| `OIDC_GROUPS_CLAIM` | `groups` | claim carrying group names |
| `ADMIN_LOCAL_PASSWORD` | empty | `/admin_login` disabled while unset |
| `SECRET_KEY` | empty | **required**; signs session cookies and prompter HMAC tokens |
| `ENCRYPTION_KEY` | empty | Fernet key; required to store/read integration secrets |
| `S3_ENDPOINT_URL`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | none | bootstrap fallback; Settings page overrides |
| `S3_REGION` | `us-east-1` | |
| `S3_PUBLIC_ENDPOINT_URL` | none | browser-reachable endpoint used only to sign presigned URLs (needed when `S3_ENDPOINT_URL` is internal, e.g. `http://minio:9000`) |
| `APP_PORT` | `8000` | |
| `LEADER_ELIGIBLE` | `true` | `false` = this container never contends for the leader lock (scale-out worker; see §4.2 and the `scale` profile in §19) |
| `PUBLIC_CACHE_TTL_SECONDS` | `3` | seconds a successful `/api/v1/public/site/*` response is served from the in-process + Redis cache (`backend/core/public_cache.py`); `0` disables it |
| `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY` | empty | Web Push off while either is unset; room displays still work |
| `VAPID_SUBJECT` | `mailto:admin@example.com` | VAPID `sub` |
| `LOG_LEVEL` | `INFO` | |
| `CLOUDFLARE_TUNNEL_TOKEN` | — | used only by `compose.yml`'s `cloudflared` service; never commit a real value |

`.env.example` header and one comment still say "TMTools"/"later wave" — cosmetic, see §22.

### 5.2 System settings (`system_settings` table, edited on the Settings page)

| Key | Contents |
|---|---|
| `s3` | endpoint, public endpoint, bucket, access key, secret key, region |
| `competition` | `{program}`: `V5RC` (default) or `VIQRC`; the explicit VEX program of the event. `PUT /api/v1/settings` rejects other values with 422 (`CompetitionSettingValue`). Seeded by migration `d1e2f3a4b5c6`. Edited under "Competition" on the Settings page. Consumed by the scraper's VEX Events team lookup (§ scraper): of the teams returned for a number, the one whose `program.code` (else name) matches is used, registered (current-season) teams are preferred, and none matching falls back to the first result with a warning log. Layouts and leaderboards still auto-detect from TM match data (§8.1) |
| `robot_events_api` | `{token}` for the **VEX Events API** (events.vex.com, the successor to the RobotEvents API; base `https://events.vex.com/api/v2`). The key keeps its old name |
| `predictor` | `{high_potential_threshold_pct}` (default 15) |
| `chroma_key_defaults` | `{colour:"#00B140", similarity:0.1, blend:0.05}` |
| `notifications` | ntfy (`server_url`, `topic`, `enabled`) **and** team-alert settings: `team_alerts_enabled`, `lead_matches_x` (3), `lead_minutes_y` (15), `scores_enabled`, `scores_excluded_rounds` (`["F"]`), `late_minutes` (5, 0=off), `agenda_announcements_enabled`, `agenda_lead_minutes` (10), `timezone` (IANA, default UTC) |
| `prompter_index_token` | static token guarding `/prompter` (seeded randomly by migration) |
| `site` | public-site config: next competition, sponsors, map, title, etc. (structured config edited via the Settings page `SiteConfigEditor`) |

Defaults for the first four are seeded by the initial migration; `notifications` and `prompter_index_token` by later migrations.

## 6. Data model (Postgres)

All tables are defined in `backend/models/` and created by Alembic (`alembic/versions/`). **29 tables.**

| Area | Table | Key columns |
|---|---|---|
| Integrations | `integration_instances` | `id` UUID, `entity_id` UNIQUE (`<domain>.<name>`), `domain`, `display_name`, `config` JSONB (secrets Fernet-encrypted), `enabled`, `status`, `tags` TEXT[] (GIN) |
| | `zeros_presets` | `integration_id` FK, `preset_number`, `preset_name`, `description`; UNIQUE (integration, number) and (integration, name) |
| Timers | `timer_instances` | `entity_id`, `display_name`, `field_set_id`, `field_id`, `tags`, `enabled`, `duration_s`, `token_nonce` |
| | `prompter_cues` | `timer_entity_id`, `content` (Markdown), `type` (`script`/`note`/`runsheet`), `sort_order`, `is_active`, `created_by` |
| Overlays | `overlay_instances` | `entity_id`, `display_name`, `field_set_id`, `tags`, `enabled` |
| Automation | `automation_folders` | `name`, `parent_id` (arbitrary nesting) |
| | `automations` | `folder_id`, `alias`, `enabled`, `trigger_yaml`, `condition_yaml`, `action_yaml`, `last_triggered_at` |
| | `scripts` | `name` UNIQUE, `description`, `action_yaml` |
| | `automation_runs` | `automation_id`, `triggered_at`, `trigger_event` JSONB, `status`, `failed_action_index`, `error`, `action_results` JSONB |
| Teams | `team_profiles` | `team_number` PK, `pit_location`, `bio`, `robot_name`, `raw_video_s3_key`, `video_360_s3_key`, `video_processing_status` (`NONE/PROCESSING/DONE/FAILED`), `video_processing_error`, `cached_stats` JSONB, `extra_notes`, `website_url`, `logo_s3_key`, `inspection_status` (`NOT_STARTED/IN_PROGRESS/PASSED`, checklist #43) |
| | `team_clips` | PK (`team_number`,`kind`), `raw_s3_key`, `processed_s3_key`, `status`, `error`. Holds the team **photos**: kinds `bot_photo` / `team_photo` (table name kept from the video version, no migration). Old rows with kind `bot`/`team` and the `team_profiles.video_*` columns are legacy: kept, never read, never counted |
| Rooms/notifications | `rooms` | `slug` PK, `name`, `stream_url` |
| | `room_teams` | (`room_slug`,`team_number`) |
| | `push_subscriptions` | `endpoint` UNIQUE, `p256dh`, `auth`, `kind` (team/staff), `room_slug`, `user_subject`, `categories` JSONB, `user_agent`, `failure_count`, `last_success_at` |
| | `push_subscription_teams` | (`subscription_id`,`team_number`) |
| | `notification_log` | `key` PK — dedupe claims so failover can't resend an alert |
| Agenda | `agenda_items` | `scope` (`day`/`finals`), `start_time`/`end_time` ("HH:MM"), `title`, `details`, `position`, `announce_lead_minutes` |
| Buttons | `button_pages` | `name` UNIQUE, `position`, `columns` |
| | `buttons` | `page_id`, `label`, `color`, `position`, `action_yaml`, `icon`, `confirm` |
| Capture | `capture_recordings` | `id` UUID, `match_key` UNIQUE, `match_type`, `match_number`, `teams` TEXT[] (GIN), `alliances` JSONB, `status` (`RECORDING/STOPPED/READY/ERROR`), `object_key`, `started_at`, `stopped_at`, `duration_s`, `size_bytes`, `error`. Starting a match whose key already exists resets that row (drops the earlier take and its moments) |
| | `capture_moments` | `recording_id` FK (cascade), `number` (UNIQUE per recording, mark order), `length_s`, `status` (`REQUESTED/CUT/READY/ERROR`), `end_offset_ms` (agent recording clock), `ready_ms` (mark → playable, measured by the agent), `object_key`, `error` |
| Site | `match_recordings` | `match_key` PK, `url`, `title` |
| Access | `role_permissions` | PK (`authentik_group`,`permission`) |
| | `api_keys` | `name`, `key_hash` (SHA-256), `permissions` TEXT[], `created_by`, `last_used_at`, `revoked` |
| System | `system_settings` | `key` PK, `value` JSONB, `updated_by` |
| | `audit_log` | `user_id`, `action`, `resource_type`, `resource_id`, `changes` JSONB, `ip_address` INET; retained forever, no UI deletion |

Migrations: single linear head `e2f3a4b5c6d7` (CI fails on multiple heads). Seed migrations: default role permissions, notifications settings, prompter index token, plus permission additions per feature (rooms, buttons, agenda). The k8s `migrate` init container and compose `migrate` service run `alembic upgrade head`.

## 7. Redis keyspace and event bus

| Key / channel | Type | TTL | Purpose |
|---|---|---|---|
| `tmtools:leader:lock` | string | 30s | leader address `<ip>:<port>` |
| `tmtools:cmd:stream` | stream | trimmed to ~1000 | leader commands from passive nodes (consumer group `leader`) |
| `tmtools:cmd:reply:<id>` | list | 30s | the leader's reply to one command (BLPOP by the sender) |
| `tmtools:integration:state:<entity_id>` | string (JSON) | 10s | leader-mirrored `get_state()` so passive nodes can answer state reads |
| `tmtools:pubcache:<path>?<query>` | string (JSON) | `PUBLIC_CACHE_TTL_SECONDS` | shared copy of a public-site API response |
| `tmtools:field:state` | hash | 24h since last update | latest `fieldMatchAssigned` per `fieldID` / `upcoming_match` per entity (JSON `{type, entity_id, timestamp, payload}`), written by the leader's event listener (`backend/core/field_state.py`) |
| `tmtools:field:events:<fieldID>` | list | 24h since last update | last 5 events of any type for that field, newest first |
| `tmtools:overlay:state:<entity_id>` | hash | 24h since last write | what an overlay last showed: fields `match` (last `upcoming_match` message) and `team` (last `show_team` message; null team = spotlight cleared), each the exact broadcast JSON; written by every node's WS fan-out only when not older than what is stored, replayed on `/ws/overlay` connect (`backend/core/overlay_state.py`) |
| `tmtools:session:<id>` | hash | 24h | OIDC/admin session (user, groups, permissions) |
| `tmtools:integration:<entity_id>:status` | string | none | CONNECTED / DEGRADED / DISCONNECTED |
| `tmtools:integration:<entity_id>:state` | hash | none | integration state for telemetry |
| `tmtools:integration:<entity_id>:debug_log` | list | 7d (refreshed on append) | last events per instance (debug view) |
| `tmtools:tm:<entity_id>:token` | string | token expiry | TM OAuth bearer token (deleted with the integration) |
| `tmtools:tm:<entity_id>:schedule` (pattern scanned by notifications) | string | configurable | cached division schedule (deleted with the integration) |
| `tmtools:timer:<entity_id>:state` | hash | none | `start_ts`, `duration_s`, `running` — timer ticks recompute from this, so a new leader resumes mid-countdown |
| `tmtools:team:<number>:profile` | string | 24h | cached team profile |
| `tmtools:capture:agent` | string (JSON) | 45s (agent heartbeat refreshes) | capture agent presence: `agent_id`, `version`, `state`, `detail`, `settings`, `last_seen`. Absent = agent not connected |
| `tmtools:events` | pub/sub | — | **all** internal events |
| `tmtools:config_change` | pub/sub | — | reload notifications |

### 7.1 Canonical event message (`backend/schemas/events.py`, frozen)

```json
{ "entity_id": "vex_tm.division_1", "entity_tags": ["fs1"], "type": "matchStarted",
  "timestamp": 1730000000.0, "payload": { } }
```

`extra="forbid"`; every publisher must use `EventBusMessage`.

### 7.2 Event types

| `type` | Source | Notable payload |
|---|---|---|
| `fieldMatchAssigned` | vex_tm (payload enriched from cached schedule) | `fieldID`, `matchNum`, `round`, `redTeams[]`, `blueTeams[]`, `divisionId` (+ raw `match` tuple). With no schedule entry, only `matchNum`/`round` (upper-cased) from the tuple, so Match Control shows `Match 0 · PRACTICE` |
| `fieldActivated`, `matchStarted`, `matchStopped`, `audienceDisplayChanged` | vex_tm (TM WS passthrough; `matchStarted` is enriched like `fieldMatchAssigned` with `matchNum`, `round`, `redTeams`, `blueTeams` so recordings can be tagged) | `fieldID`, `matchNum`, `round`, …; `audienceDisplayChanged` carries `display` (e.g. `IN_MATCH`, `RANKINGS`; the TM docs show no `fieldID` for it) |
| `timer_started`, `timer_milestone`, `timer_finished`, `timer_stopped` | TimerManager | `field_set_id`, `field_id`, `remaining`, `elapsed`, `duration_s` |
| `team_profile_updated` | Scraper | `team_number` |
| `match_prediction` | Predictor | `high_potential` (+ internal predicted scores — never forwarded to UIs) |
| `config_change` | routers | `resource_type`, `entity_id`, `action` |
| `integration_status` | Loader/integrations | `status` |
| `overlay_show_team` | engine `spotlight` action / overlays router | team to spotlight |
| `capture_command` | `capture` service / routes | payload is the command forwarded verbatim to the agent's `/ws/agent` socket (`start_recording`, `stop_recording`, `mark`); never sent to other sockets |
| `replay_command` | `modules/capture/replay.py` | `entity_id` = replay player id; payload (`play`/`pause`/`resume`/`restart`/`rate`/`seek`/`stop`) forwarded verbatim to that player's `/ws/replay/{id}` sockets only |
| `replay_status` | `/ws/replay/{id}` (from the player page's `status` frames, `replay.publish_status`) | `entity_id` = replay player id; payload `player` (a page is connected; sent on connect/disconnect), `position`, `duration`, `rate`, `paused`, `ended` (seconds). Not stored; the debug-log listener skips it, and the admin store keeps it in `replayStatus` (not `recentEvents`). Drives the analysis desk's live "On program" card |
| `capture_recording`, `capture_moment`, `capture_status` | capture service / `/ws/agent` | recording/moment summaries (id, status, match key…) and agent connected state, for the analysis deck |

`manual_trigger` is the synthetic event the engine builds for manual/test runs.

## 8. Integrations

One folder per domain under `backend/modules/integrations/<domain>/` with `manifest.yaml` (config schema), `services.yaml` (service schema, used for save/call-time validation and audit redaction), `integration.py`. The Loader scans the directory at startup; adding a folder adds a domain with no engine change. Instances (credentials, IPs, tags) live in Postgres only.

**`Integration` interface (frozen, `base.py`):** `entity_id`, `config` (decrypted), `tags`; `async setup()` (raise on fatal), `async teardown()` (never raises, ≤5s), `async call_service(service, data) -> dict` (`ValueError` for unknown), `async get_state() -> dict` (never raises, returns cached state). A failing `setup()` marks the instance `DEGRADED` and retries with backoff; the loader never crashes. Integrations publish only to `tmtools:events` and never import each other.

| Domain | Name | Config fields | Services | Service permission |
|---|---|---|---|---|
| `vex_tm` | VEX Tournament Manager | `base_url`, `client_id`, `client_secret`*, `api_key`*, `field_set_id`, `poll_interval_seconds` (60), `auth_url` (override) | `start_match`, `end_early`, `abort`, `reset`, `queue_next_match`, `queue_prev_match`, `set_audience_display(display)`, `queue_skills(skills_id)` | `tm:control` |
| `spotify` | Spotify (PKCE browser auth; `requires_oauth`) | `client_id`, `client_secret`*, `device_name` | `play(context_uri?)`, `play_playlist_track(playlist_uri, track_number?)`, `play_track(track_uri, start_time_s?)`, `pause`, `next`, `previous`, `set_volume(volume)` | `audio:control` |
| `atem` | Blackmagic ATEM | `ip`, `field_to_input` (map) | `switch_input(input_index)`, `set_preview(input_index)` | `video:control` |
| `obs` | OBS Studio (obs-websocket v5, OBS 28+) | `host`, `port`, `password`* | `switch_scene(scene_name)`, `trigger_hotkey(hotkey_name)` | `video:control` |
| `zeros` | ZerOS lighting (OSC/UDP) | `ip`, `port` | `set_preset(preset_id \| preset_name)` | `vfx:control` |
| `osc` | Generic OSC sender | `ip`, `port` | `send(address, args?)`, `send_bundle(messages)` | `vfx:control` |
| `wled` | WLED LED strips (JSON API) | `host`, `port` | `set_power(on)`, `set_brightness`, `set_color`, `set_preset`, `set_effect(effect, speed?, intensity?)`, `flash(color?, count?, interval_ms?)` | `vfx:control` |
| `ptz` | PTZ camera (VISCA over IP, UDP 52381) | `host`, `port`, `camera_address` (1–7) | `recall_preset`, `store_preset`, `move(direction, speed?)`, `stop`, `home`, `zoom(direction, speed?)` | `video:control` |
| `artnet` | Art-Net (DMX over IP) for MagicQ virtual sliders via a Node 1 Universe | `ip` (or broadcast), `port` (6454), `universe` (0–32767), `refresh_hz` (4) | `set_channels(start, values)`, `set_slider(channel, level \| percent)`, `fade(channel, level \| percent, duration_ms)`, `blackout` | `vfx:control` |
| `capture` | Capture agent control (no config; DEGRADED while no agent is connected) | none | `start_recording(match \| round, instance, match_num, red_teams, blue_teams)`, `stop_recording` (no-op when idle), `mark_moment(seconds)` | `capture:control` |

`*` = `secret: true`, Fernet-encrypted at rest. Service calls fail closed (403) for a domain with no entry in `_DOMAIN_PERMISSIONS` (`routers/integrations.py`) — add one when adding a domain. BirdDog X1 compatibility for `ptz` is unverified; WLED/OSC/PTZ were added in issue #7.

### 8.1 VEX TM (`vex_tm`)

- One instance = one TM **field set**; it manages all fields in the set (events carry `fieldID`). Create several instances for several field sets/servers.
- `setup()`: fetch an OAuth2 token from `auth_url` (default `https://auth.vextm.dwabtech.com/oauth2/token`), cache in Redis; open a WebSocket to the field-set endpoint with HMAC-signed headers; start the receive loop (events → `tmtools:events`) and the schedule poller (`/api/divisions`, `/api/matches/<div>`, `/api/rankings/<div>/QUAL`, `/api/skills`) into Redis.
- `fieldMatchAssigned` from TM carries only a match tuple; the integration joins it against the cached schedule to add team numbers. After each `matchStopped` it re-fetches the schedule a few times so scores appear within seconds. If the schedule has no entry (empty, not yet fetched, or missing that match), `_enrich_field_match_assigned` falls back to the tuple (`_tuple_fallback`): `matchNum` (0 is valid) and `round` (upper-cased; numeric codes 1-5 mapped to PRACTICE/QUAL/QF/SF/F, unverified), never teams; malformed tuples add nothing.
- Fixes carried forward from the legacy client: token in Redis (not a file); `await asyncio.sleep`; HMAC signature includes query string; `Host` header includes port only if non-standard; API key whitespace stripped; capped exponential backoff on auth failure; `websockets` ≥11 handshake exception handling.
- **Status vs `connected`:** the loader marks the instance `CONNECTED` once `setup()` returns, which only proves the OAuth token. From then on the receive loop reports `DEGRADED` while the TM WebSocket is down (first failed connect, or the socket closing) and `CONNECTED` when it is open, once per change (via `report_status`; silent during shutdown, when the loader writes `DISCONNECTED`). A transition into `DEGRADED` raises the usual ntfy alert and `integration_status` event. `get_state()["connected"]` is the live socket (`_ws is not None`), `["status"]` the Redis value. `get_state()["current_field"]` is the `fieldID` of the latest `fieldMatchAssigned`/`fieldActivated`/`matchStarted` (null until one arrives), so automations can handle field-less events like `audienceDisplayChanged`: `{{ states('vex_tm.<name>', 'current_field') }}`. **Field resolution:** `fieldMatchAssigned` is the only TM event that ties a match to a field, so the integration remembers `matchID` / `match` tuple -> `fieldID` (and the round/matchNum per field; `get_state()["current_match"]`). Every later event whose `fieldID` is missing or `null` (live: `matchStopped` with `fieldID: null`, `audienceDisplayChanged`, `matchStarted`) is republished with `fieldID` filled from, in order: its `matchID`/match tuple, its round+matchNum, then the current field, plus `fieldIDSource` (`event`/`match`/`current`); `round`/`matchNum` are filled from the assignment when absent. A queue-clearing `fieldMatchAssigned` (`fieldID: null`, `match: {}`) is republished unchanged and forgets nothing, so the `matchStopped` that follows still resolves to the field that just ran. Only match-derived/own fields move `current_field`; with no field ever seen it stays null and `fieldID` stays null.
- Skills matches publish bus events but do not drive overlay/prompter; elimination matches behave like quals (automations can branch on `payload.round`).
- Programme (V5 4-team / IQ 2-team) is auto-detected from match data. VEX U is not supported.

### 8.2 Spotify

PKCE flow runs in the browser (frontend `SpotifyAuthButton`, callback at `/integrations/spotify/callback`); the frontend POSTs tokens to `POST /api/v1/integrations/<entity_id>/oauth_token`; backend encrypts them, loads them into the client and refreshes ahead of expiry in a background task. A live library browser (`GET …/spotify/library`) powers playlist/track pickers in the automation builder. 429s honour `Retry-After` once. Playback telemetry is polled in the background (≤ every 5s), never inside `get_state()`.

### 8.3 ATEM, ZerOS, OBS, WLED, OSC, PTZ

- **ATEM:** `PyATEMMax` is synchronous — all calls via `asyncio.to_thread`; its receive loop runs in a thread started in `setup()` and joined in `teardown()`; cross-thread signalling uses `loop.call_soon_threadsafe`. Its connect/disconnect events report `CONNECTED`/`DEGRADED` (via `report_status`, from the library thread with `run_coroutine_threadsafe`).
- **Connection status, what it can and cannot tell:** the loader marks an instance `CONNECTED` once `setup()` returns, unless the instance reported a status of its own during `setup()` (`Integration.reported_status`; capture reports `DEGRADED` while no agent is connected). Truthful liveness: `vex_tm` (TM WebSocket), `obs` (liveness loop), `atem` (switcher link events), `wled` (a `/json/info` poll every 10 s), `capture` (agent presence key). **`osc`, `zeros`, `ptz` and `artnet` are one-way UDP: `CONNECTED` only means the socket was created, not that the device is there.**
- **ZerOS:** `python-osc`; fire-and-forget sends via `asyncio.to_thread`. Presets (name ↔ number) are managed in the UI (`/api/v1/zeros/presets`) and offered as a dropdown in the builder; the Integrations page also has a fire-preset button.
- **Capture (#42/#45):** thin front for `modules/capture/service.py`; unlike the other integrations it imports that module because it needs the recording tables. A watcher compares the agent presence key every 5 s and reports CONNECTED/DEGRADED. Services fail with `IntegrationError` (503 over REST) when no agent is connected. Intended automation: `matchStarted` → `capture.start_recording` with `match: "{{ trigger.payload.match }}"`, `red_teams`/`blue_teams` from the enriched payload; `matchStopped` → `capture.stop_recording`.
- **Art-Net (#39):** non-blocking asyncio UDP (no thread). Holds one 512-channel universe buffer; services mutate it and a keep-alive loop re-sends it `refresh_hz` times a second (nodes drop output when frames stop). Fades run as per-channel tasks at ~30 Hz; a manual set on a channel cancels its fade; `blackout` zeroes everything. Sequence runs 1–255. Tests: `tests/test_integrations/test_artnet_unit.py` (real UDP listener).
- **OBS:** `obs-websocket-py` 1.x (async-native). Scene list is fetched on `setup()`, cached in Redis, refreshable from the UI. Disconnects set `DEGRADED` and trigger reconnect.

## 9. Automation and scripting engine

`backend/modules/automation/engine.py` — frozen API: `start()`, `stop()`, `reload()`, `trigger(automation_id, context={})`.

- **Storage:** automations (grouped in nested folders) and scripts are rows in Postgres; YAML is the storage/evaluation format. A git-backed copy is kept outside this repo: `tools/automation-sync/sync.py` in the private `vmd1-robotics/deployment` repo exports automations, scripts and button pages to one YAML file each (folders by name path, no ids, no `last_triggered_at`) and imports them back through this REST API with an API key; manual `export`/`import [--dry-run] [--prune]` only, no automatic sync. The UI offers a form builder (trigger picker, condition builder, drag-and-drop action chain) and a raw YAML editor with a **Validate** button (YAML + Jinja2 syntax, executes nothing — `POST /api/v1/automations/validate`).
- **Reload:** on `config_change` for `automation`, `automation_folder`, `script`, `timer_instance`.
- **Triggers** (`platform`): `state` (optional `entity_id`, `event_type`, `tag`, `match_name` fnmatch against `payload.matchName`) and `timer_milestone` (`entity_id` or `tag`, `remaining: "HH:MM:SS"`). Manual runs use `manual`. `POST …/trigger` runs regardless of trigger conditions.
- **Conditions:** Jinja2 boolean templates.
- **Actions:** `service` (target by `target: <entity_id>` or `target_tag` with optional `target_filter`), `script` (named reusable script), `delay` (hands the rest of the chain to a background task — never blocks the engine), `condition` (inline; false halts the chain), `repeat` (N times or `while`, hard cap 1000 iterations), `spotlight` (publishes `overlay_show_team` to an overlay), `http` (outbound http/https request; scheme checked, private-address guard via `ipaddress`).
- **Tag targeting:** `target_tag` fires on **all** matching entities concurrently (`asyncio.gather`); `target_filter` is a per-candidate Jinja boolean with `trigger` and `target` in scope, e.g. `{{ trigger.entity.tags | intersect(target.tags) | length > 0 }}` — this is how one automation serves every field via convention-named entities (`timer.<fs>_<field>` tagged `fieldCountdown`+`fs<id>`, `spotify.<fs>_<field>` tagged `fieldAudio`+`fs<id>`).
- **Missing values / skipped actions:** `service` actions render `service`, `target` and `data` strictly: a mixed-text template that would print `None`/an undefined value (e.g. `"Field {{ states('vex_tm.main','current_field') }} Countdown"` with no known field, or `"Field {{ trigger.payload.fieldID }} Stop"` with `fieldID: null`) or that reads a missing key is **skipped**, not sent: a warning is logged (`Skipping action N ...`) and the action is recorded in `action_results` with status `skipped` (the run stays `success`). Whole-expression values (`'{{ trigger.payload.match }}'`) keep their native type, `None` when absent (a jinja `Undefined` no longer leaks into service data). An inline `condition` action that raises counts as false and halts the chain.
- **Stale entity ids:** `states()`/`is_state()` and a `state` trigger's `entity_id` that name an entity that does not exist (renamed/deleted integration, or just the domain `vex_tm`) fall back to the only loaded instance of that domain (read-only, warning logged); with zero or several candidates `states()` returns empty state (warning lists known entities). `target:` never guesses a device: a missing target logs the known entities of that domain and the action fails with `No targets resolved ...`.
- **Error handling:** a failing action is retried once, then the chain continues; every attempted action's outcome is recorded in `automation_runs.action_results` (first failure also in `failed_action_index`/`error`). A failure after retry fires ntfy.
- **Jinja2 context:** `trigger` (`.entity_id`, `.payload`, `.entity.tags`, `.entity.field`), `states(entity_id, attr?)`, `is_state(entity_id, value)`, `entities_with_tag(tag)`, `now()` (UTC). Filter `intersect`. Environment is a `SandboxedEnvironment`.
- **Execution history:** per-automation (`GET /api/v1/automations/{id}/runs`, needs `settings:edit`).
- **Boundaries:** resolves instances only via `loader.get_instance()` / `get_instances_by_tag()`; never imports integration classes.

Example:

```yaml
alias: "Field Countdown — Spotify at T-10s"
folder: "Timers"
trigger:
  - platform: timer_milestone
    tag: fieldCountdown
    remaining: "00:00:10"
action:
  - service: spotify.play_playlist_track
    target_tag: fieldAudio
    target_filter: "{{ trigger.entity.tags | intersect(target.tags) | length > 0 }}"
    data:
      playlist_uri: "{{ states(trigger.entity_id, 'match_playlist') }}"
```

Pre-results graphic (#40) — TM event types are passed through unchanged, so no code is needed; create this in the Automations page:

```yaml
alias: "Results graphic"
trigger:
  - platform: state
    event_type: audienceDisplayChanged
condition:
  - "{{ trigger.payload.display == 'RESULTS' }}"
action:
  - service: obs.switch_scene
    target: obs.main
    data:
      scene_name: "Results graphic"
```

A second automation on the next display change switches back. The exact `display` value (`RESULTS`) has **not** been confirmed against a live TM (the TM API docs only show `IN_MATCH`/`RANKINGS`); check the live event in Debug → Live Event Bus and adjust the condition if needed.

### 9.1 Entity IDs and tags

Every integration, timer and overlay instance has a system-wide unique `entity_id` of the form `<domain>.<name>` (`vex_tm.division_1`, `atem.main_switcher`, `timer.fs1_field1`, `overlay.main_stream`) and zero or more ad-hoc string tags (edited inline on each entity form; no tag management page). Tags are `TEXT[]` with GIN indexes.

## 10. Feature modules

### 10.1 Timer-Teleprompter (`modules/timer/manager.py`)

*(UI: the Timers page, `/timers`.)*

- Each timer instance binds a TM `field_set_id` + `field_id` and a `duration_s`. API: `start_countdown`, `stop_timer`, `reset_timer`, `get_state`.
- States: countdown to zero → **Match Running** (count-up elapsed) → ends on `matchStopped` from a `vex_tm` instance of the timer's **field set** (every enabled timer of that set in Match Running completes, whatever its own `field_id`; if the field set can't be resolved it falls back to matching the event's `fieldID` against `field_id`; with several fields running at once in one set, any field's stop completes all of them) → "Match Complete". State lives in Redis; ticks recompute from `start_ts` (1s tick). Emits `timer_started`, `timer_milestone`, `timer_finished`, `timer_stopped`.
- Only the EMCEE starts the countdown (`prompter:control`, via the prompter page or API); field operators cannot from Match Control.
- **Cues:** Markdown cues (script/note/runsheet) stored in Postgres, streamed over WS; reconnecting iPads receive active cues (current + next). Pre-built runsheet and live cue push are both managed on the Timers page (`CuesPanel`).
- **Access:** `/prompter/<entity_id>?token=…` — token is `HMAC-SHA256(entity_id, SECRET_KEY-derived secret + per-instance nonce)`; no OIDC. `PUT /api/v1/timers/<id>` with `regenerate_token: true` rotates the nonce and invalidates old links. Validated at page load and again at WS upgrade (403 on failure). `/prompter` (index of timers) is guarded by the `prompter_index_token` setting.
- Teleprompter shows: server-synced countdown (identical across iPads), cue, next cue, upcoming-match card (teams, robot names, rank, awards) and the ⚡ high-potential flag.

### 10.2 Scraper and predictor

- **Scraper** (`fieldMatchAssigned` → ensure profiles exist): pulls TM data (teams, QUAL rankings, skills, matches, event) using its own `httpx` client with the bearer token from `tmtools:tm:<entity_id>:token`, and VEX Events API data (events.vex.com; bio, robot name, previous seasons, world/UK skills) using the token from Settings. Writes `team_profiles` (`cached_stats` JSONB), caches 24h, emits `team_profile_updated`. Teams are also created from the schedule (Match Control).
- **VEX Events team lookup** (`_fetch_from_robot_events`): `GET /teams?number[]=<n>` can return several teams, because a number is reused across programs (V5RC/VIQRC/TVRC/TVIQRC) and seasons (e.g. 10173Y = "HBS Killerbyte" V5RC unregistered and "HBS Nebula" VIQRC registered; 1095A = TVRC, TVIQRC and VIQRC teams). `_pick_team` chooses the record whose `program.code` matches the `competition` setting (`_team_in_program`), preferring `registered: true`; if none is in the program it falls back to the first result and logs a warning. The season lookup follows the chosen team's program id. Cached profiles (Redis `tmtools:team:*`, 24 h; `team_profiles` rows) built by the old first-result lookup must be deleted to be rebuilt.
- **VEX Events rate limiting** (the API allows 100 requests per window, `x-ratelimit-limit`): every VEX Events call goes through `Scraper._re_get`, a shared limiter (one slot every `VE_MIN_INTERVAL_SECONDS` = 0.7 s, about 85/min) that retries 429/503 with backoff (`Retry-After` honoured, up to `VE_MAX_ATTEMPTS`) and pushes the shared slot back so all concurrent callers pause. The schedule backfill first looks up all missing team numbers in batches (`_prefetch_re_teams`, `GET /teams?number[]=…` up to `VE_LOOKUP_BATCH` = 25 numbers, paginated), so a team costs 3 calls (rankings, awards, skills; the season id is cached 24 h) instead of 4; the per-team rankings/awards/skills endpoints have no multi-team form (404). If any VEX Events call still fails, the profile is saved with `cached_stats.re_incomplete = true` and cached only `RE_INCOMPLETE_CACHE_TTL` (5 min, not 24 h); each schedule poll's backfill retries incomplete profiles (max `VE_INCOMPLETE_MAX_RETRIES` = 3, at least `VE_INCOMPLETE_RETRY_GAP_SECONDS` apart). About 200 requests for 64 teams therefore take around 3 minutes; prefill a day or two ahead.
- **Predictor** (`fieldMatchAssigned` → `match_prediction`): local OPR least-squares (numpy) over scored matches; flags "high potential" if predicted combined alliance score is above the configured top-X% threshold; falls back to Robot Events data before in-event scores exist. Only the flag is user-visible.

### 10.3 Media pipeline

- Operator adds a **photo** (`.jpg/.jpeg/.png/.webp`, 15 MB max, magic bytes checked) per team and kind (`bot_photo`, `team_photo`) either on the Teams detail page (`PhotoUploader`: file picker, a phone-camera `capture` input, colour picker / similarity / blend and a live WebGL chroma-key preview of the still, `ChromaKeyPreview`) or in the in-browser Photo booth (`/record`).
- Backend stores the raw upload in S3 (multipart) and runs ffmpeg once on the still (`modules/media/processor.py` `process_image`): fit inside 2000×2000 (never upscaled, aspect kept), `colorkey=<hex>:<sim>:<blend>`, `format=rgba`, `-map_metadata -1`, PNG with alpha. Same key colour / similarity / blend semantics as the old video path. Statuses `PROCESSING/DONE/FAILED` per kind in `team_clips`. Raw is kept so a photo can be re-keyed by uploading again.
- S3 keys: `teams/{team}/photos/{kind}/raw.{ext}`, `teams/{team}/photos/{kind}/processed.png`. Objects from the video version (`teams/{team}/video/*`, `teams/{team}/clips/*`) stay in the bucket untouched and unreferenced. Presigned URLs via `S3_PUBLIC_ENDPOINT_URL`/settings public endpoint. Failures set `FAILED` + a sanitised `error` and fire ntfy.
- `routers/team_photos.py` owns the photo endpoints and the public overlay feed; `images.py` handles logo/site images. The legacy single-video endpoints (`POST /teams/{n}/video`, `GET /teams/{n}/video/status`, `GET /teams/batch/videos`) and the `video_url` field of the overlay preview were removed.

### 10.4 Overlays

- Overlay instance = `entity_id` + `field_set_id`; URL `/overlay/<entity_id>` (public, no auth, designed for 1920×1080 OBS browser sources, transparent background).
- On `fieldMatchAssigned` the WS pushes `upcoming_match` (`round`, `matchNum`, `redTeams`, `blueTeams`); the page fetches presigned photo URLs (`/api/v1/public/overlay/teams`) and renders (issue #13, 1920×1080, fully transparent, dark-gold `#b8860b` text): **VRC** 2×2 square bot-photo cells on angled panels (red left, blue right) with a match-number banner (`Q 191`) on top, a large VS low in the frame and a country-flag badge in each cell's outer top corner; **IQ** 2 teams, same panel size, light blue panels, no VS, no alliance colours. Flags map the team's country (from cached TM/VEX Events stats) to an ISO code and load from flagcdn.com, falling back to a white code badge. 500ms fade in/out; empty/transparent when nothing queued. Robot name display is opt-in. Layout is verified by `frontend/src/lib/overlayPage.test.ts` (loads the page script into jsdom).
- **Spotlight:** a single team renders as the bot photo above a red label bar (number, name, flag at the right end) with the keyed team photo on the right. Operators (and `spotlight` automation/button actions) can force a single team onto an overlay (`POST /api/v1/overlays/<id>/show-team`, event `overlay_show_team`).
- **State survives reloads:** each overlay's last `upcoming_match` and `show_team` message is saved in Redis (`tmtools:overlay:state:<entity_id>`, 24 h) and replayed when the page (re)connects, match first then spotlight, so a reloaded OBS browser source keeps showing the spotlighted team / current match instead of going blank. Messages carry the event's own timestamp; a save never replaces a newer message, and `overlay.html` drops any message not newer than the last one of its type it applied (so a replay cannot overwrite a live event, and a reconnect does not re-render what is already on screen). Deleting an overlay clears its state.
- The Overlays admin page has a preview of the next queued match without touching live OBS.

### 10.5 Rooms and notifications (`modules/notifications/`)

- **Rooms** group teams; each has a public display `/room/<slug>` (optional livestream embed and team list, live alerts) used for team allocation, broadcasts and per-team alerts. **There is no QR code / room-scan / token mechanism any more**: the public `/notify` page lists every team (from `GET /api/v1/public/site/teams`) and any visitor can follow any team(s) with `POST /api/v1/public/push/subscribe` (`endpoint`, `keys`, `teams[]`, optional `categories[]`; team numbers validated by format only, rate-limited per IP, no room/login). New team subscriptions have `room_slug = NULL` (column kept for legacy rows; schema/migrations unchanged). Room-scoped broadcasts push to subscribers following a team in the chosen rooms (plus legacy subscriptions made from them); push click target is `/site` (legacy: their room page). `segno` and `PUBLIC_BASE_URL` were removed.
- A **leader-only** service reads cached TM schedules and sends: arrival alerts (x matches **and**/or y minutes away), late warnings (`late_minutes`), score alerts (skipping excluded rounds, e.g. finals), and agenda announcements (`announce_lead_minutes`/`agenda_lead_minutes`), de-duplicated via `notification_log`.
- **Delivery:** Web Push (VAPID, `pywebpush`) to phones and staff; room displays via WS. Per-subscriber categories; failing subscriptions are pruned via `failure_count`.
- **Broadcasts:** `notifications:broadcast` can message chosen rooms and/or phones. **Staff alerts:** anyone with `notifications:receive` (bell in the navbar, `StaffPushToggle`) gets operator alerts (integration degraded, failover, etc.) and broadcasts.
- iOS requires the page be added to the Home Screen for push. These are SPA routes (§13): the reverse proxy sends them, with `/assets/`, to whatever serves the SPA (`frontend/nginx.conf`).
- **ntfy** (self-hosted) is a separate operator channel (settings key `notifications`): integration DEGRADED, leader failover, automation action failure after retry, video processing failure.

### 10.6 Event agenda (`routers/agenda.py`, `models/agenda.py`)

- **Agenda items** (`day` / `finals` scope, `HH:MM` times, optional `announce_lead_minutes`) are edited on the admin Agenda page (`/agenda`, `pages/Agenda.tsx`: day/finals tabs, add/edit, drag to reorder, paste-import with a dry-run check) or through the API; they feed the public site's Agenda tab (`GET /public/site/event`) and the room announcements in `modules/notifications`. The old desk ↔ iPad comms (stations, presets, messages, screens, `/station/<slug>`, `/ws/station`) was removed on 2026-11-26; the `stations`, `comms_presets` and `station_messages` tables are dropped by migration `e2f3a4b5c6d7`.
- Voice is plain **Mumble** (64738 tcp+udp, not behind HTTP ingress; the `mumble` profile in `stack/extras.yml`); TMTools does not proxy voice.

### 10.7 Button pages

Stream-Deck-style pages of buttons (Button Pages admin page, `buttons:*`). Each button has label, colour, icon, optional **confirm**, and an `action_yaml` built with the visual `ActionBuilder` (same action vocabulary as automations incl. `spotlight`/`http`). Pages and buttons are drag-and-drop orderable. Pressing is `POST …/buttons/{id}/press` (needs `buttons:press`) and works with API keys, so a real Stream Deck can use the HTTP webhook plugin (`Authorization: Bearer tmt_…`).

### 10.8 Public site (`/site`)

Unauthenticated, display-safe team-facing website: overview, event/schedule, teams and team pages, leaderboards and season highlights (`GET /public/site/leaderboards`, `modules/site/leaderboards.py`: UK/world skills, programme labels VIQRC/V5RC), match recordings, livestreams. Configured via the `site` setting (Settings → Public website form) and the match-recordings admin (`MatchRecordingsCard`). Data comes from the schedule cache and `team_profiles.cached_stats`. `backend/static/site.html` is a single-file vanilla-JS SPA (hash routes `#home #event #teams #team/<n> #live #map`).

- **Look:** neutral default palette (pure greys with a neutral accent, `--primary`/`--accent` and the other tokens in `frontend/src/public/site.css`), Space Grotesk headings (latin variable font bundled as `src/assets/space-grotesk.woff2`, so it works offline on the venue LAN) over a system-font body, dark by default and light under `prefers-color-scheme: light` (header and hero keep the primary colour). No organisation's colours are built in: a deployment sets the `theme` object of the `site` setting (`{dark: {token: "#hex"}, light: {...}}`, tokens `primary accent accent-t accent-ink bg bg-2 card raise line ink muted link red blue iq v5 ok hero-glow`), `/api/v1/public/site/overview` returns it after validating every key and value (known tokens, plain hex only) and the page applies it as CSS variables. All selectors, ids and visible labels the e2e tests use are unchanged.
- **Home:** full-viewport hero (the `hero.image_url` photo, or a plain gradient when none) with "Welcome to <title>" over it (plus `presented_by` as a kicker), then a live strip of teams / matches played / matches to go; scrolling reveals tabs with the top 50 qualification rankings and top 50 skills (from `/event`, linking to team pages), then the next-competition card, links and sponsors. No stat cards or highlight facts. (`/overview` still returns `stats` and `highlights` for other consumers.)
- **IQ vs VRC:** each match carries `programme` (`iq` when the biggest match has two teams, `vrc` at four or more). IQ shows one "Teams" column ("A & B") and a single score (`score[0]`), no red/blue and no W-L-T anywhere (matches, rankings, team page, season history); VRC keeps red/blue and W-L-T.
- **Scores:** `score` is `null` until a match is scored (TM reports 0-0 for unplayed matches). Rankings only list teams that have played (`numMatches == 0` is dropped; absent `numMatches` is kept) and carry `played`. Skills rows with no score and no attempts are dropped and carry `tie`. Rankings/skills are sorted by division (numeric order) then rank; the home page's top 50 sorts by rank then division. The team page's average and high score come from TM's ranking row (`avgPoints` / `highScore`), falling back to the match-derived `qual_avg` / `qual_high`.
- **Team page:** no checklist card (the `checklist` field was removed from the public payload; `modules/site/checklist.py` and `GET /api/v1/teams/checklist` remain for the admin UI). "Photos" section with a preview and a download button per photo (`photos.bot` / `photos.team` URLs of the keyed PNGs; `downloads.bot` / `downloads.team`, `{url, name}`: the original upload when it exists, else the processed PNG, presigned with `ResponseContentDisposition: attachment; filename=...` so browsers save it instead of playing it; `s3.generate_presigned_url(..., download_name=)`). Season history is one card per event (qualification rank, average/high score, awards grouped by event; no W-L-T for IQ).
- **Hero image:** site setting keys `hero_image_key` (uploaded via the Settings "Homepage image" control, `POST /api/v1/site/images`, 32-hex `.png/.jpg/.gif/.webp` name) or `hero_image_url` (plain http(s)); `/overview` returns `hero: {image_url}`.
- **Removed:** the bus tracker (`bus_tracker` setting, `/overview.bus_tracker`, the `#bus` page/nav item and its Settings section) was dropped at the user's request. A `bus_tracker` key left in a stored `site` setting is ignored (and preserved on save).

### 10.9 Stream Deck / API keys

API keys (`Settings → API Keys`): 32-byte `secrets.token_urlsafe`, prefixed `tmt_`, SHA-256 hashed in `api_keys.key_hash`, shown once at creation, scoped to a permission set, revocable. Sent as `Authorization: Bearer tmt_…`; usable on any `require_permission` route, e.g. `POST /api/v1/automations/<id>/trigger` or `POST /api/v1/integrations/<entity_id>/service/<service>`.

## 11. HTTP API

Generated reference: [`docs/API.md`](docs/API.md) and the live `/docs` (Swagger) / `/redoc` / `/openapi.json`. All `/api/v1/*` routes need a session cookie or API key plus the permission shown unless marked **public**. This table is derived from the router decorators.

**Health/status/auth**

| Method | Path | Permission |
|---|---|---|
| GET | `/healthz`, `/readyz` | none |
| GET | `/api/v1/status` | session (cluster, leader, integration health) |
| GET | `/auth/login`, `/auth/callback` | none (OIDC) |
| POST | `/auth/logout` | session |
| POST | `/admin_login` | none (local break-glass; the page is the SPA route `/admin_login`) |
| GET | `/api/v1/auth/whoami` | none (returns `authenticated`, `subject`, `is_admin_local`, `permissions`) |

**Integrations / Spotify / ZerOS**

| Method | Path | Permission |
|---|---|---|
| GET | `/api/v1/integrations/schemas` | session |
| GET | `/api/v1/integrations` | `integrations:read` |
| POST | `/api/v1/integrations` | `integrations:edit` |
| PUT/DELETE | `/api/v1/integrations/{entity_id}` | `integrations:edit` |
| POST | `/api/v1/integrations/{entity_id}/service/{service}` | per-domain (`tm:control`, `audio:control`, `video:control`, `vfx:control`); leader-proxied |
| POST | `/api/v1/integrations/{entity_id}/oauth_token` | `integrations:edit` |
| GET | `/api/v1/integrations/{entity_id}/state` | `integrations:read` |
| POST | `/api/v1/integrations/{entity_id}/test` | `integrations:read` |
| GET | `/api/v1/integrations/{entity_id}/spotify/library` | `integrations:read` |
| GET | `/api/v1/zeros/presets` | `integrations:read` |
| POST/PUT/DELETE | `/api/v1/zeros/presets[/{preset_id}]` | `integrations:edit` |
| GET | `/api/v1/debug/integrations/{entity_id}/log` | `settings:edit` (per-instance raw event log, last 100) |
| GET | `/api/v1/fields/state` | `integrations:read` (Match Control's field snapshot from Redis: `{matches, events}`; any node answers) |

**Automations / scripts**

| Method | Path | Permission |
|---|---|---|
| GET | `/api/v1/automations`, `/api/v1/automations/folders` | `automations:read` |
| POST | `/api/v1/automations`, `/api/v1/automations/folders`, `/api/v1/automations/validate` | `automations:edit` |
| PUT/DELETE | `/api/v1/automations/{automation_id}`, `/api/v1/automations/folders/{folder_id}` | `automations:edit` |
| POST | `/api/v1/automations/{automation_id}/trigger` | `automations:trigger` |
| GET | `/api/v1/automations/{automation_id}/runs` | `settings:edit` |
| GET | `/api/v1/scripts` | `automations:read` |
| POST/PUT/DELETE | `/api/v1/scripts[/{script_id}]` | `automations:edit` |

**Timers / prompter**

| Method | Path | Permission |
|---|---|---|
| GET | `/api/v1/timers` | `timers:read` |
| POST/PUT/DELETE | `/api/v1/timers[/{entity_id}]` | `timers:edit` |
| POST | `/api/v1/timers/{entity_id}/start`, `/stop`, `/reset` | `prompter:control` |
| GET | `/api/v1/timers/{entity_id}/cues` | `prompter:view` |
| POST/PUT/DELETE | `/api/v1/timers/{entity_id}/cues[/{cue_id}]` | `prompter:edit` |

**Overlays**

| Method | Path | Permission |
|---|---|---|
| GET | `/api/v1/overlays`, `/api/v1/overlays/{entity_id}/preview` | `overlays:read` |
| POST/PUT/DELETE | `/api/v1/overlays[/{entity_id}]` | `overlays:edit` |
| POST | `/api/v1/overlays/{entity_id}/show-team` | `overlays:edit` |
| GET | `/api/v1/public/overlay/teams` | **public** (presigned team videos for overlay pages) |

**Teams / clips / site admin**

| Method | Path | Permission |
|---|---|---|
| GET | `/api/v1/teams`, `/api/v1/teams/checklist` (per-team inspection / bot photo / team photo, #43), `/api/v1/teams/{number}`, `/api/v1/teams/batch/photos?teams=` (presigned PNG URLs, max 12), `/api/v1/teams/{number}/photos` | `teams:read` |
| PUT | `/api/v1/teams/{number}` (pit location, notes, website, `inspection_status`) | `teams:edit` |
| POST/DELETE | `/api/v1/teams/{number}/logo` | `teams:edit` |
| POST | `/api/v1/teams/{number}/photos/{kind}` (`kind` = `bot_photo`/`team_photo`; multipart `file`, `key_colour`, `similarity`, `blend`; 202, 400 bad extension/content, 413 over 15 MB) | `video:upload` |
| POST | `/api/v1/site/images` | `settings:edit` (returns `{key, url}`; `url` is the same-origin `/api/v1/public/site/image/{key}`) |
| GET | `/api/v1/site/export.zip` | `settings:edit` — static copy of the public site (`backend/modules/site_export.py`): `index.html` + `assets/` of the built SPA in static mode (reads `data/<path>.json`), `data/*.json` snapshots of every public endpoint incl. one file per team, `images/` (uploaded site images), `files/` (team logos/photos fetched from their presigned URLs), `_headers`, `README.txt`; links to match videos served by this app (`/api/...`) are nulled; built by calling the public endpoints in-process; Settings → "Download public site" |
| GET | `/api/v1/public/site/image/{name}` | **public** — streams an uploaded site image (hero/map/sponsor) from S3 through the app (32-hex `.png/.jpg/.gif/.webp` names only, `nosniff`, 1 h cache); replaces presigned URLs so images load without the browser reaching/trusting the S3 host |
| GET | `/api/v1/match-recordings` | `settings:read` |
| PUT/DELETE, POST `/import` | `/api/v1/match-recordings[/…]` | `settings:edit` |

**Settings / access**

| Method | Path | Permission |
|---|---|---|
| GET | `/api/v1/settings` | `settings:read` |
| PUT | `/api/v1/settings` | `settings:edit` |
| GET | `/api/v1/permissions` | `settings:read` | every permission string with group + description, and the API key presets (`backend/core/permissions.py`); a test fails if a permission the routers check is missing from it |
| GET/POST/DELETE | `/api/v1/api-keys[/{key_id}]` | `settings:edit` |
| GET/PUT | `/api/v1/users/roles` | `settings:edit` |
| POST | `/api/v1/users/{user_id}/invalidate-session` | `settings:edit` (force logout) |
| GET | `/api/v1/audit` | `settings:read` |

**Rooms / notifications**

| Method | Path | Permission |
|---|---|---|
| GET | `/api/v1/rooms`, `/api/v1/rooms/{slug}` | `rooms:read` |
| POST/PUT/DELETE | `/api/v1/rooms[/{slug}]` | `rooms:manage` |
| GET | `/api/v1/public/rooms/{slug}`, `/api/v1/public/push/vapid-key` | **public** |
| POST | `/api/v1/public/push/subscribe`, `/status`, `/unsubscribe` | **public** |
| POST | `/api/v1/notifications/staff/subscribe`, `/unsubscribe` | `notifications:receive` |
| POST | `/api/v1/notifications/broadcast` | `notifications:broadcast` |
| GET | `/api/v1/capture/status` | `analysis:view` — agent presence + the recording in progress |
| GET | `/api/v1/capture/recordings[/{id}]` | `analysis:view` — filters `team`, `match_type`, `match_key`, `limit`; includes moments |
| POST | `/api/v1/capture/recordings/start`, `/recordings/stop` | `capture:control` — same as the service calls (503 if no agent) |
| POST | `/api/v1/capture/moments` | `capture:control` — mark the last `length_s` (0–30) seconds; 409 if nothing is recording |
| DELETE | `/api/v1/capture/recordings?match_type=` | `capture:control` — wipe recordings and their stored files (between events) |
| GET | `/api/v1/capture/replay/{id}` | `analysis:view` — current replay player state (`playing`, `paused`, `rate`, `url`, `label`) |
| POST | `/api/v1/capture/replay/{id}/play` | `capture:control` — "send to program": body `{kind: recording\|moment, id, rate (default 0.5), loop}`; stores state in `tmtools:replay:{id}:state` and publishes `replay_command`; 409 if the video is not uploaded. The deck then calls `obs.switch_scene` separately |
| POST | `/api/v1/capture/replay/{id}/control` | `capture:control` — `pause`/`resume`/`restart`/`rate`/`seek`/`stop`; 409 when nothing is playing, 422 on bad values |
| GET | `/api/v1/capture/{recordings\|moments}/{id}/url` | `analysis:view` — presigned GET URL (409 until uploaded) |
| POST | `/api/v1/capture/uploads` | `capture:upload` (agent key) — presigned single-PUT URL for `match` or `moment`, signed against the public endpoint |
| POST | `/api/v1/capture/uploads/{id}/complete` | `capture:upload` — verifies the object exists, marks READY, publishes the event |
| GET | `/api/v1/public/recordings/{id}/video` | **public** — 302 to a presigned GET of a READY match video (linked from the public site's match list; an imported link wins) |
| POST | `/api/v1/notifications/team-alert` | `notifications:broadcast` — alert specific teams (`pit_admin`/`lost_and_found`/`custom`); modal notice in each room containing them + push to subscribers following them (ignores category opt-outs); returns `{rooms, pushed, unreached_teams}`; audited as `team_alert` |
| POST | `/api/v1/notifications/test`; GET `/api/v1/notifications/stats` | `notifications:manage` |

**Agenda** (`comms:read` = list; `comms:manage` = create/update/reorder/import/delete; the permission keys keep their old `comms:` names)

| Path | Notes |
|---|---|
| `/api/v1/comms/agenda` (+ `/order`, `/import`, `/{id}`) | agenda CRUD, drag-and-drop order, bulk text import |

**Button pages** (`buttons:read` list; `buttons:manage` create/update/delete/reorder; `buttons:press` press)

`/api/v1/button-pages` (+ `/order`, `/{page_id}`, `/{page_id}/buttons`, `/{page_id}/buttons/order`, `/buttons/{button_id}`, `/buttons/{button_id}/press`).

**Public site (no auth)**

`GET /api/v1/public/site/overview | leaderboards | event | teams | teams/{number} | livestreams`. Team payloads include `programme` and `downloads`; matches include `programme`; `/overview` includes `hero`.

## 12. WebSockets

| Path | Auth | Purpose |
|---|---|---|
| `/ws/events` | session cookie (any authenticated user; page-level permission gating is in the SPA) | live event stream for Dashboard, Match Control, Audit, debug |
| `/ws/prompter/{entity_id}` | HMAC token (`?token=`) | `timer_state`, `cues`, upcoming match + ⚡ flag; accepts `start_countdown` only from principals with `prompter:control` |
| `/ws/overlay/{entity_id}` | none | on connect replays the stored state (`upcoming_match`, then `show_team`), then live `upcoming_match`, `show_team`, transitions |
| `/ws/replay/{id}` | none (like the overlay; id must match `[A-Za-z0-9._-]{1,100}`) | replay player page: server sends the stored state on connect, then `replay_command` payloads; the page sends `status` frames (position, duration, rate, paused, ended; about twice a second while playing, and on play/pause/seek/rate/end), which become `replay_status` events |
| `/ws/agent` | scoped `tmt_` key holding `capture:upload` (`Authorization: Bearer` or `?key=`) | capture agent link (on its first `hello` the server creates a `capture.<agent_id>` integration if no `capture` integration exists, so `capture.*` automations work without manual setup): server sends `start_recording`/`stop_recording`/`mark`; agent sends `hello`/`status` (heartbeat, refreshes presence), `recording_stopped`, `moment_cut`, `error` |
| `/ws/room/{slug}` | none (slug) | alerts/notices for the room display |

`ConnectionManager` (in `routers/ws.py`): `connect`, `disconnect`, `broadcast(entity_id, msg)`, `broadcast_all(msg)`. **Only `/ws/events` (authenticated) connects with `receive_all=True` and joins the `broadcast_all` firehose** (every bus event, predictions redacted); `receive_all` defaults to `False`, so the public room/overlay/prompter pages, the replay player and the agent socket only receive messages addressed to their own bucket via the dedicated `_dispatch_*` handlers (`timer_*` state, `upcoming_match` + ⚡ flag, `show_team`, `notice`, `replay_command`, `capture_command`). One Redis pub/sub subscriber per node fans `tmtools:events` out to local sockets. Tests: `tests/test_ws_scope.py`.

## 13. Public and OBS pages (SPA routes)

All of these are React routes in `frontend/src/public/` (lazy-loaded in `router.tsx`, **outside** `ProtectedLayout`, so they never ask for a login and never render the admin sidebar). They keep their old URLs. The backend only supplies data (`/api/v1/public/*`) and sockets (`/ws/*`); the page-level checks the old HTML routes made are API calls now (a missing room shows "not found" from the data call's 404; `GET /api/v1/public/prompter/{entity_id}?token=` gives 404/403; `GET /api/v1/public/prompter-index?token=` lists the index, in `routers/public_prompter.py`).

| URL | Page component | Auth | Notes |
|---|---|---|---|
| `/overlay/{entity_id}` | `OverlayPage` | none | OBS source, fixed 1920x1080, transparent body; `?mode=iq\|vrc`, `?team=`, `?robot_name=1`; logic in `lib/overlayEngine.ts`; ignores a replayed message that is not newer than the last one of its type |
| `/replay/{entity_id}` | `ReplayPage` | none | OBS replay player, `?label=1` caption |
| `/prompter` | `PrompterIndexPage` | `?token=<prompter_index_token>` | |
| `/prompter/{entity_id}` | `PrompterPage` | `?token=<HMAC>` | cues rendered with `lib/miniMarkdown.ts` (input HTML-escaped first) |
| `/room/{slug}` | `RoomPage` | none | stream + live notices |
| `/notify` | `NotifyPage` | none | Web Push subscription; looks like `/site` (`.pubsite`, the `site` setting's theme applied via `themeCss`); sets the `notify.webmanifest` link and theme colour while mounted |
| `/site` | `SitePage` | none | hash-routed (`#event`, `#teams`, `#team/<n>`, `#live`, `#map`); styles in `public/site.css` scoped under `.pubsite`, neutral grey default tokens, Space Grotesk from `src/assets/`; the `site.theme` overrides are injected as `.pubsite{--token:value}` (light ones under `prefers-color-scheme: light`) |
| `/sw.js`, `/notify.webmanifest` | files in `frontend/public/` | none | copied to the build root; the backend (or `nginx.conf`) adds the service-worker headers |

The static copy of the site (`GET /api/v1/site/export.zip`) is the same SPA: its `index.html` gets `<base href="/">` and `window.__SITE_STATIC__=true` (`public/siteUrl.ts`), so `siteDataUrl()` reads `data/<path>.json` and the alerts links are hidden; `router.tsx` then registers only `/` and `/site`. A reverse proxy in front must send everything that is not `/api`, `/auth`, POST `/admin_login`, `/ws`, `/healthz`, `/readyz` to the SPA; for an edge that allowlists paths (public hosts) that means `/site`, `/notify`, `/notify.webmanifest`, `/sw.js`, `/room/`, `/prompter`, `/overlay/`, `/replay/`, plus the build's `/assets/` and `/favicon.svg`, and `/api/v1/public/*` and `/ws/*` for their data.

**GitHub Pages demo.** `npm run build:demo` (`VITE_DEMO=true`, Vite `base` `/` (override with `VITE_BASE`), served at the custom domain `tmtools-demo.vmd1.dev` (Pages custom domain, DNS CNAME in the homelab repo, still `aroboticsteam.github.io`; it should move to `vmd1-robotics.github.io`), router `basename` = `import.meta.env.BASE_URL`, `index.html` copied to `404.html` for deep links) builds the same SPA against no backend. `lib/demo.ts` holds the flag; `main.tsx` loads `demo/boot.ts` only when it is set, which registers a runtime that `apiFetch`, `useWebSocket` and `usePublicSocket` use instead of `fetch`/`WebSocket` (a normal build contains none of it). `demo/server.ts` is a route table over the in-memory `demo/state.ts` db (24 made-up teams, 36 quals, 11 fake integrations, 9 automations, 14 recordings; `demo/data.ts`, schemas/permissions in `demo/catalog.ts`, generated from the backend). `demo/sim.ts` runs a match cycle on each of 3 fields (assign, IN_MATCH, 3 s countdown, 60 s match, results, score), emits the same bus events, runs enabled automations (state triggers, `{{ }}` conditions/templates, `service:`/`script:`/`delay:` steps) against fake integrations (OBS scene, WLED, ZerOS, capture recording start/stop and moments, vex_tm services), and answers the prompter/overlay/room/replay sockets (`demo/bus.ts`; replay frames and status relay across tabs via BroadcastChannel). Edits live in memory and reset on reload. The sample replay clip is generated at build time by `frontend/scripts/make-demo-clip.sh` (ffmpeg) into `dist/demo/clip.mp4`. `.github/workflows/pages.yml` deploys it to GitHub Pages on pushes to `main` that touch `frontend/` (repo Pages source = GitHub Actions). New endpoints the UI calls need a route in `demo/server.ts` or the demo logs `[demo] no fake endpoint` and returns 404.

## 14. Auth, sessions and RBAC

- **OIDC login** (`/auth/login` → `/auth/callback`): validates the ID token (python-jose + discovery), reads groups from `OIDC_GROUPS_CLAIM`, resolves permissions via `role_permissions`, stores a Redis session (24h) and sets a signed (`itsdangerous`) session cookie. Groups are evaluated **at login only**; changes apply on next login. Admins can force logout (`invalidate-session`).
- **`admin_local`:** break-glass account at `/admin_login`, password = `ADMIN_LOCAL_PASSWORD`, always all permissions, not configurable in the UI.
- **Principal resolution** (`core/dependencies.py`): `Authorization: Bearer tmt_…` → API key (hash lookup, scoped permissions) else session cookie. The sentinel permission `"*"` grants everything (used for `admin_local` and `tmtools-admin`'s single seeded row). `require_permission(p)` is the FastAPI dependency; integration service calls check a per-domain permission inline.
- **Unauthenticated browsers** are redirected to OIDC by the SPA.

### 14.1 Permissions

| Permission | Grants |
|---|---|
| `integrations:read` / `:edit` | view / create-update-delete integration instances, ZerOS presets, state, test |
| `automations:read` / `:edit` / `:trigger` | view / modify automations+scripts / manual trigger |
| `timers:read` / `:edit` | view / modify timer instances |
| `prompter:view` / `:control` / `:edit` | view cues / start-stop-reset countdown / edit cues and runsheet |
| `overlays:read` / `:edit` | view / modify overlays and spotlight |
| `teams:read` / `:edit` | view / edit profiles, logo |
| `video:upload` | upload team photos (name kept from the video version) |
| `tm:control`, `audio:control`, `video:control`, `vfx:control` | call services on `vex_tm`; `spotify`; `atem`/`obs`/`ptz`; `zeros`/`osc`/`wled`/`artnet` |
| `rooms:read` / `:manage` | view / modify rooms |
| `notifications:receive` / `:broadcast` / `:manage` | staff push / broadcast / test + stats |
| `buttons:read` / `:press` / `:manage` | view / press / modify button pages |
| `comms:read` / `:manage` | view / edit the event agenda (`comms:send` was removed 2026-11-26) |
| `capture:control` / `capture:upload` / `analysis:view` | start-stop-mark recordings, wipe, call `capture.*` services / the agent's upload key (+ `/ws/agent`) / view recordings, moments and agent status (analysis deck) |
| `settings:read` / `:edit` | view settings, audit, recordings / edit settings, API keys, roles, site images, debug views, automation run history |

### 14.2 Seeded Authentik group mappings (editable in Users & Roles)

| Group | Permissions (cumulative across migrations) |
|---|---|
| `tmtools-admin` | `*` |
| `tmtools-operator` | `integrations:read`, `automations:read`, `automations:trigger`, `timers:read`, `teams:read`, `teams:edit`, `video:upload`, `vfx:control`, `video:control`, `audio:control`, `tm:control`, `overlays:read`, `prompter:edit`, `rooms:read`, `rooms:manage`, `notifications:receive`, `notifications:broadcast`, `buttons:read`, `buttons:press`, `buttons:manage`, `comms:read`, `comms:send`, `comms:manage`, `capture:control`, `analysis:view` |
| `tmtools-lighting` | `vfx:control`, `integrations:read` |
| `tmtools-video` | `video:control`, `video:upload`, `overlays:read`, `overlays:edit`, `buttons:read`, `buttons:press`, `capture:control`, `analysis:view` |
| `tmtools-emcee` | `prompter:view`, `prompter:control` |
| `tmtools-staff` | `rooms:read`, `teams:read`, `notifications:receive`, `comms:read`, `analysis:view` |
| `tmtools-viewer` | `teams:read`, `integrations:read`, `automations:read`, `rooms:read`, `buttons:read`, `comms:read` |

OIDC provider setup (any OAuth2/OIDC provider, e.g. Authentik; the dedicated setup doc was removed 2026-11-22; scopes `openid profile email` plus a group-exposing scope; redirect URI `<app_url>/auth/callback`; set `OIDC_GROUPS_CLAIM` to match). Local real-OIDC testing uses Authelia via `local-testing/`.

## 15. Frontend (admin SPA)

**Stack:** React 18, Vite 5, TypeScript (strict), React Router v6 (`createBrowserRouter`), Zustand (stores), TanStack Query v5 (all REST), TailwindCSS v3 with glassmorphism design tokens, `lucide-react` icons, `react-markdown`, `js-yaml`. No component library, no Axios (native `fetch` via `lib/http.ts`). Lint: oxlint. Unit tests: vitest + Testing Library (Node 22 needed). E2E: Playwright.

**Layout:** `src/api/` (one TanStack-Query module per backend resource, plus `spotifyOAuth.ts`), `src/stores/` (`auth`, `ui`, `ws`), `src/hooks/` (`useWebSocket`, `usePermission`, `useDebounce`, `useCacheSync`), `src/components/{ui,layout,integrations,automations,buttons,comms,overlays,teams,timers,site,ws}`, `src/pages/`, `src/lib/` (`actionBuilder`, `siteConfig`, `recorder`, `push`, `http`), `src/types/api.ts`, `src/router.tsx`.

**Routes** (`src/router.tsx`; navigation in `components/layout/Navbar.tsx` (`AppNav`, items from `lib/nav.ts`): fixed 240px sidebar with groups Event (Dashboard, Match control with a red dot while a match runs, Analysis desk, Teams, Rooms, Timers), Production (Overlays, Button pages, Photo booth), Automation (Integrations, Automations, Scripts) and System (Users and roles, Audit log, Settings, debug views for `settings:edit`), plus a user card with log out; on phones a top bar (menu, title, Staff alerts bell with unread count) and bottom tabs Home / Match / Analysis / Timers / More. Every page starts with `ui/PageHeader` (breadcrumb, title, description, search box with Ctrl K to jump to a page, Staff alerts button with unread count, page actions). `components/layout/StaffAlerts.tsx` is the Staff alerts panel: push on/off switch (`StaffPushToggle`, `notifications:receive`), alerts derived from the live event stream (`lib/alerts.ts`: integrations going down, failed automations; unread count since the panel was last marked read), and Send broadcast / Alert teams links (`notifications:broadcast`). `components/layout/RouteError.tsx` is the router `errorElement` (page-level crash keeps the shell; unknown paths show Page not found). The shell shows no Tournament Manager status line and has no event selector):

| Path | Page | Notes |
|---|---|---|
| `/admin_login` | AdminLogin | public |
| `/integrations/spotify/callback` | SpotifyCallback | PKCE return |
| `/` | Dashboard | integration health + telemetry (Spotify now playing, ATEM input, ZerOS last preset, TM fields), last 50 events, cluster/leader status, Redis-unavailable banner |
| `/match-control` | MatchControl | per-TM-instance live field cards (state, match, teams, recent events; seeded from `GET /api/v1/fields/state` on load and replaced from it after each WebSocket reconnect, so a page opened mid-match is not blank) and manual controls: Queue Next/Prev/Skills, Start, End Early, Abort, Reset, audience display. **Field Monitor was merged into this page**; `/fields` redirects here |
| `/integrations` | Integrations | CRUD from manifest schemas, status chips, tags, test connection, Spotify auth button, ZerOS presets + fire, telemetry cards |
| `/automations` | Automations | folder tree (create/rename/delete), enable toggle, form builder + YAML editor, validate, test run, run history |
| `/scripts` | Scripts | same editors |
| `/timers` | Timers | timer instances with Start/Stop/Reset, copyable prompter link, regenerate token and cues; header button New timer (`timers:edit`); needs `timers:read` |
| `/overlays` | Overlays | CRUD, copyable URL, next-match preview, spotlight |
| `/teams`, `/teams/:number` | Teams, TeamDetail | search/filter; stats, notes, pit location, match recordings card (`TeamRecordingsCard`, `GET /capture/recordings?team=`), inspection checklist (status select, bot/team photo marks; list page shows progress + incomplete-only filter), logo, photo upload (`PhotoUploader`: file or phone camera) + WebGL keying preview, bio |
| `/analysis` | Analysis | Analysis desk (#38/#41), gated on `analysis:view` (navbar entry too); controls need `capture:control`. Match navigation (arrows, go-to-number) over `GET /capture/recordings`, follows the live recording. **Match tab:** agent/recording state, Mark last 3/5/10 s (buttons + number-key bindings, stored per browser), moment list with upload state, per-moment and full-match "Send to program" (`/capture/replay/{id}/play`, then `obs.switch_scene` on the chosen OBS instance), pause/resume/restart, speed 0.25/0.5/0.75/1×, Back to program (stop + switch scene), Flash LED (`wled.flash`). **Stats tab:** each team's cached stats for the selected match; never shows predictions. Setup (replay id, OBS/WLED instance, scenes, keys) lives in `localStorage` (`lib/analysis.ts`). Polls every 2–3 s (`api/capture.ts`) |
| `/record` | PhotoBooth | in-browser photo booth ("Photo Booth" in the navbar): team + kind + camera/capture-card picker, live square preview, 3 s countdown, snap at the camera's resolution (≤2000 px) to JPEG, review with keyed preview and Retake, upload to `/teams/{n}/photos/{kind}` |
| `/rooms` | Rooms | rooms, team allocation, broadcast, team alerts |
| `/agenda` | Agenda | day / finals run of show: add, edit, delete, drag to reorder, paste-import; needs `comms:read`, editing needs `comms:manage` |
| `/comms` | (redirect) | redirects to `/agenda`; the Comms desk page was removed from the admin UI on 2026-11-25 |
| `/buttons` | ButtonPages | visual action builder, drag-and-drop, icons, confirm, press |
| `/audit` | AuditLog | filters (user, action, resource, date), live append via WS |
| `/settings` | Settings | S3, VEX Events API token, predictor threshold, chroma defaults, notifications/ntfy + team alerts, prompter index token, API keys, site config + images, match recordings |
| `/users` | Users | group → permission mapping, force logout |
| `/debug/integration-log`, `/debug/event-bus` | Debug views | `settings:edit`; visible in the navbar to those users |

(Automation execution history lives inside the Automations page, not a separate route.)

## 16. Backend module boundaries

Dependencies flow **downward**: `core` → `models` → `schemas` → `loader`/`modules` → `routers` → `main.py`.

| Module | May import | Must not import |
|---|---|---|
| `core/` | stdlib/3rd-party only (documented exception: `dependencies.py` imports `models.settings` for RBAC) | `models` (else), `schemas`, `routers`, `loader`, `modules` |
| `models/` | `core` (Base) | `schemas`, `routers`, `loader`, `modules` |
| `schemas/` | stdlib + pydantic only | anything in `backend/` |
| `loader.py` | `core`, `models`; integrations loaded via `importlib` | `routers`, automation, timer, scraper, media, predictor |
| `modules/integrations/<d>/` | `core`, 3rd-party libs | `loader`, `routers`, `models`, `schemas`, other domains, other modules |
| `modules/leader.py` | `core` (Redis; also `core.ntfy`) | everything else |
| `modules/automation/` | `core`, `models`, `loader`, `schemas.events` | `routers`, integration modules, timer, scraper, media |
| `modules/timer/` | `core`, `models`, `loader` (lazy, best-effort) | `routers`, automation, scraper, media, integrations |
| `modules/scraper/` | `core`, `models`, `schemas.events` | `routers`, automation, timer, media, predictor |
| `modules/predictor/` | `core`, `models`, `schemas.events` | `routers`, loader, scraper, automation, timer, media |
| `modules/media/*` | `core`, stdlib (+ aioboto3 for s3) | loader, routers, models, other modules |
| `routers/` | `core`, `models`, `schemas`, `loader`, module public APIs | other routers (share via `core/dependencies.py`), business logic (routers are thin) |
| `routers/public_prompter.py` | `core`, `models`, `routers.timers.get_timer_or_404` (token checks for the prompter pages) | — |
| `routers/ws.py` | `core`, `loader`, `models` | integrations, automation, timer, scraper (reach TimerManager via `app.state`) |
| `main.py` | everything — **only** file that instantiates `LeaderElection`, `AutomationEngine`, `TimerManager`, `Scraper`, `Predictor`, `Loader`, `NotificationService` | business logic |

Cross-cutting: no circular imports; no in-process singleton state (state lives in Redis/Postgres); integrations never call each other (coordination is the engine's job); the engine never imports integration classes; the event bus is the only broadcast mechanism; routers are stateless and never spawn background tasks.

### 16.3 Async discipline

Everything runs in one asyncio loop; a blocking call stalls the whole server.

| Banned | Use instead |
|---|---|
| `time.sleep` | `await asyncio.sleep` |
| `requests.*` | one shared `httpx.AsyncClient` per integration (created in `setup`, closed in `teardown`) |
| blocking socket I/O | async sockets or `asyncio.to_thread` |
| `open().read()` | `aiofiles` |
| `subprocess.run` | `asyncio.create_subprocess_exec` |
| sync ORM calls | `await session.execute(...)` (SQLAlchemy async) |
| `while True` without an await | always await something |
| `threading.Event.wait()` | `asyncio.Event` |

`teardown()` must set a shutdown flag, cancel and gather its tasks, close connections, never raise, and finish within 5s.

## 17. Frontend rules

- **Two data channels, never entangled.** REST data → TanStack Query (`useQuery`); push data → Zustand `ws` store via the single `dispatch(event)` entry point. Never write WS data into the Query cache (`setQueryData`), never write Query results into the WS store, never merge both sources into one object in a component. The **only** allowed interaction is cache invalidation, implemented once in `hooks/useCacheSync.ts` (mounted at the app root).
- Ownership: integration config / automation YAML / team profile / timer config / audit history / user roles → Query; integration status, automation last-run, live matches, timer ticks, event feed, live audit entries → `ws` store; current user and permissions → `auth` store (set at login).
- `useWebSocket(url)` is side-effect-only (returns nothing): opens the socket, dispatches parsed JSON to the store, sets/clears the "Reconnecting…" banner via the `ui` store, backs off 1s→30s, closes on unmount.
- No raw `fetch` in admin pages — all API access via hooks in `src/api/`. The public/OBS pages in `src/public/` use `lib/http.ts`/`useQuery` for REST where they can; the push subscription uses raw `fetch` because they send custom auth headers or run outside the admin cache, and their sockets go through `usePublicSocket` (reconnecting, never touches the admin stores). They never import admin stores or layout. Components fetch their own data (props are IDs/primitives); pages compose layout and must not import other pages. `stores/` imports nothing from the app; `api/` knows nothing about UI.
- TypeScript `strict: true`; `any` only with a justifying comment.

## 18. Testing

- **Backend:** `cd backend && pytest --cov=backend --cov-report=term-missing`; CI enforces `--cov-fail-under=80`. Stack: pytest, pytest-asyncio (`asyncio_mode=auto`), httpx `AsyncClient`, pytest-mock, fakeredis, factory_boy, pytest-cov, moto[s3]. Needs real Postgres (5433) and Redis (6380); media tests need MinIO and a local `ffmpeg`. Layout under `backend/tests/`: `test_automation/`, `test_comms/`, `test_core/` (auth, events schema, health, leader, rbac, security, settings), `test_integrations/` (unit per domain + vex_tm e2e with `mock_tm_server.py`), `test_media/`, `test_notifications/`, `test_predictor/`, `test_public_site/`, `test_routers/`, `test_scraper/`, plus loader, lifespan, prompter page, timer and WS tests.
- **Frontend:** `npm run lint`, `npx tsc --noEmit`, `npm test` (vitest), `npm run build`; Playwright e2e under `frontend/e2e/` (`auth`, `buttons`, `overlay`, `public-pages`, `recorder`, `site` specs; seeded by `tools/e2e_seed.py`). See [`docs/TESTING.md`](docs/TESTING.md).
- **CI** (`.github/workflows/tests.yml`): a `changes` job decides what a pull request needs (docs-only runs nothing, frontend-only skips the backend suite, a backend/tooling change skips the frontend job; pushes to main run everything), and a newer push cancels the run still going for the same PR. Jobs: backend job (Postgres+Redis services, MinIO, `alembic upgrade head`, single-head check, pytest with coverage) and frontend job (Node 22: `npm ci`, type-check, unit tests, build), plus an e2e job.

## 19. Build, CI and deployment

- **Dockerfile** (multi-stage; CI builds each target): `frontend-builder` (node:20) → `frontend` (nginx-unprivileged serving the built SPA on 8080, `frontend/nginx.conf`) and `backend` (python:3.12-slim + `ffmpeg`, `libvpx-dev`; copies `backend/`, `alembic/`, `alembic.ini`, bakes the SPA into `backend/static/frontend/`; non-root uid/gid 1000; `uvicorn backend.main:app --host 0.0.0.0 --port 8000 --workers 1`).
- **Deployment config lives in a separate repo** (`vmd1-robotics/deployment`, private): `compose.yml` (single-file dev stack), `compose.stack.yml` + `stack/` (the real Docker stack, env-driven by `BASE_DOMAIN`, profiles, `gen-secrets.py`), `local-testing/` (Traefik + Authelia for OIDC testing) and `tools/media-ssd/` (LUKS recording SSD helper and runbook). It pulls the images this repo publishes (`TMTOOLS_IMAGE` / `FRONTEND_IMAGE`, default `ghcr.io/vmd1-robotics/tmtools:{backend,frontend}`) and never builds from source. This repo keeps only the `Dockerfile`, `.env.example` and CI. Stack internals are documented in that repo.
- **docker-publish.yml:** on pull requests it runs only when Dockerfile/backend/frontend/alembic change and builds amd64 only (no push); on main and tags: native amd64 + arm64 builds per component, merged into multi-arch manifests on ghcr.io tagged `:backend`, `:frontend`, `<sha>-<component>`, `<version>-<component>`; cosign-signed; every tag is also mirrored to `<MIRROR_REGISTRY>/<MIRROR_IMAGE_NAME>` (same tags) when the repo variable `MIRROR_REGISTRY` (host; `MIRROR_IMAGE_NAME` optional, default the repo name) and repo secrets `MIRROR_REGISTRY_USERNAME`/`MIRROR_REGISTRY_PASSWORD` are all set, otherwise the step is skipped (no host in code); runs nightly, on `main`, on `v*.*.*` tags and (build only, no push) on PRs.
- **Image integrity (`tools/image-integrity/`):** at build time `integrity.sh generate` records a SHA-256 of every file the container runs plus the target of every symlink into `/opt/tmtools-integrity/` (`roots`, `files.sha256`, `links.tsv`; read-only). `backend` covers `/app` (code, precompiled `.pyc`, built SPA), all of `/usr/local` (Python, site-packages, `uvicorn`/`alembic`) and the two scripts, about 15.5k files; `frontend` covers the served SPA, `/etc/nginx`, the nginx entrypoint and binary. `integrity.sh verify` (POSIX sh, coreutils/busybox only; about 2 s for the backend on a laptop) refuses to start the container (exit 1, lists up to 20 offending paths) when a file was modified, deleted or added, or a symlink changed. The backend image has `ENTRYPOINT entrypoint.sh` (verify, then `exec "$@"`), but the deployment's Compose files replace the entrypoint, so every backend service there (`migrate`, `app`, `app-worker`) must run `/opt/tmtools-integrity/integrity.sh verify` in its own entrypoint; the frontend image runs it from `/docker-entrypoint.d/05-tmtools-integrity.sh`, which the nginx entrypoint aborts on. `TMTOOLS_INTEGRITY=warn` logs and starts anyway; `TMTOOLS_MANIFEST_SHA256=<digest>` (printed by `generate`, per platform) additionally pins the record itself. `/app` is now owned by root and read-only for the `tmtools` user, `PYTHONDONTWRITEBYTECODE=1`, so a compromised process cannot rewrite the code. **What it does not stop:** someone who can change the image wholesale (replace `integrity.sh`, or rewrite code and record together) defeats the in-image check; that needs the image digest pinned (`image@sha256:…`) and its cosign signature verified before it runs, outside the container. Tests: `backend/tests/test_tools/test_image_integrity.py`; the PR image build in `docker-publish.yml` runs `verify` on the built image and checks that a tampered file is refused.
- **Deployment config lives outside this repo/with the stack:** Postgres and Redis are external/managed (DSN and `REDIS_URL` come from secrets). Required secrets: `POSTGRES_DSN`, `REDIS_URL`, `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `ADMIN_LOCAL_PASSWORD`, `SECRET_KEY`, `ENCRYPTION_KEY`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`; optional `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`.

## 20. Local development and tooling

```bash
docker compose up -d postgres redis minio       # infra only; compose.yml lives in the deployment repo
cd backend && python3 -m venv .venv-backend && source .venv-backend/bin/activate
pip install -r requirements.txt && alembic upgrade head   # run from repo root where alembic.ini lives
uvicorn backend.main:app --host 0.0.0.0 --port 8000
cd frontend && npm install && npm run dev       # http://localhost:5173
```

Or run the deployment repo's `compose.yml` for everything (migrations and bucket creation automated). On bare MinIO you must create `S3_BUCKET` yourself. Log in at `/admin_login` as `admin_local` with `ADMIN_LOCAL_PASSWORD`; use the deployment repo's `local-testing/` for a real OIDC (Authelia behind Traefik) login. `.claude/launch.json` defines the `frontend` dev server and a `tmtools-docker` preview URL.

`tools/`: `capture_agent/` (the ffmpeg capture agent, #45: `agent.py`, `requirements.txt`, `README.md`, `mac_app/` the menu-bar `.app` wrapper; runs on the AV laptop, talks only to the server via `/ws/agent` + presigned uploads, local-first recording to Matroska → `+faststart` MP4, clip cut ~1.5 s after a mark, persisted upload queue with separate clip/match workers and backoff, flags `--reencode/--no-reencode`, `--video-bitrate` and `--keep-local` (default: each file is deleted after a confirmed upload and the `master.mkv` once the MP4 exists; `CAPTURE_KEEP_LOCAL=1`); tested by `backend/tests/test_capture/test_agent_tool.py` against a `lavfi` source), `e2e_seed.py` (seeds data for Playwright), `generate_vapid_keys.py` (Web Push keys).

Contributions go through pull requests, not direct commits to `main`.

## 21. Design system

Flat, neutral, light theme (redesign 2026-11-24): Inter + JetBrains Mono; page `#fafafa`, white surfaces with a 1px `#e5e5e5` border, 8/12 px radii, black primary buttons, small status dots/badges, no glass, blur or shadows. Colours are the semantic `vmd.*` keys in `frontend/tailwind.config.js` (pages use `text-vmd-textMuted`, `border-vmd-border`, ...); Tailwind also loads the Preline plugin (`preline/plugin`). Shared kit in `frontend/src/components/ui/`: `PageHeader`, `DataTable` (grid table), `FilterChips`, `SplitLayout`/`DetailPanel`/`ProgressBar`/`Check` (`Layouts.tsx`), `Button`, `Card`/`Section`, `Badge`/`StatusBadge`/`Chip`, `Input`/`Select`/`Textarea`/`Field`, `Modal` (bottom sheet on phones), `Toggle`, `Tabs`/`Segmented`, `StatCard`, `EmptyState`, `ToastContainer`. CSS classes `.vmd-card`, `.vmd-chip`, `.vmd-code-block` remain. Icons are Lucide. New UI must use these rather than introducing new styles. The public competitor site is separate and unchanged.

## 22. Known gaps, legacy leftovers and discrepancies

Honest list of things that do not match the original plan or each other. Fix and remove entries as they are resolved.

- **Python version drift:** Dockerfile uses 3.12; CI uses 3.13.
- **Stale text:** `.env.example` header says "TMTools"/"later wave"; `docs/API.md` is a generated snapshot that may lag the routers; the Dockerfile's frontend stage uses Node 20 while CI uses Node 22. Source-code comments throughout still cite the old plan's section numbers (e.g. "plan §5.8") — those refer to the removed `tm_update_plan.md`; the equivalent content is in this file.
- **Plan items not in the shipped design:** Redis Sentinel client config (infra handles it), a standalone Field Monitor page (merged into Match Control), a top-level `tests/` dir (tests are in `backend/tests/`), `k8s` Postgres/Redis manifests (external), `userManager.py`/JSON storage (removed), `docs/API.md` hand-written (generated).
- **Unverified:** the VEX Events API scraper and the TM integration have both been verified against the live services (#29 closed); WLED/OSC/PTZ on real hardware and BirdDog X1 VISCA support (the tracking issue #20 was closed as not planned, so this is untracked); Mumble manifest in a real cluster; push-to-talk on iPad; exact behaviour of every WS message type was summarised from `routers/ws.py`, not exhaustively tested.
- **Design decision still open:** whether `/ws/events` should enforce per-permission filtering (currently any authenticated session; gating is client-side).

### 22.1 Planned work (GitHub issues)

> **Deployment change (done, #46 closed; the text below is the original plan):** the server is moving from k3s to a portable plain-Docker stack (runs on a Mac, a Raspberry Pi or another laptop), with Garage (S3-compatible) replacing MinIO. The k8s/MinIO descriptions elsewhere in this file stay accurate for the current code until that lands. The replay chain only assumes an S3 API with presigned URLs (the existing helper in `backend/modules/media/s3.py` already uses path-style addressing and `S3_PUBLIC_ENDPOINT_URL`).

Not implemented yet. Decisions recorded here are agreed; implementation details marked *proposal* are not.

| Issue | Planned work | Decisions so far |
|---|---|---|
| #40 | Pre-results graphics | **No new code**: one automation triggered by the `audienceDisplayChanged` event with `display == RESULTS`, calling `obs.switch_scene` (optionally `atem.switch_input`); example documented in §9; the `RESULTS` value still needs confirming on a live TM |
| #45 | **Local ffmpeg capture agent** (on the AV laptop, outside the server deployment) | **Implemented:** server side (`modules/capture/`, `routers/capture.py`, `/ws/agent`, `capture` integration, upload API; see §8, §11, §12) and the agent (`tools/capture_agent/`, see §20). Main capture method: reads the webcam feed the ATEM provides to the laptop, encodes H.264 by default (1 s keyframes; `reencode` on/off and `video_bitrate` are agent settings, off = stream copy, clips always re-encoded), records locally first, uploads with presigned PUT URLs, then deletes the local copy (`--keep-local` opts out), cuts clips on request. Layout `{matchType}/{matchNumber}/match.mp4` + `segments/moment-N.mp4`; cleared between events. Sizing for 245 IQ matches: ~41 GB at 15 Mbps, ~190 GB as-is at ~70 Mbps. Priorities: live recording is never interrupted, replay clip cut/upload is next and jumps ahead of match-file uploads; target clip ready within ~10 s of the mark. Not involved in playback; may run on a different machine from OBS. Open: packaging |
| #46 | **Closed (deployed on the Pi).** Deployment move (stack written, see §19 `compose.stack.yml`; SSD bind mounts, WAL archiving and an on-site end-to-end run still open) | k3s to a portable Docker Compose stack (Mac, Raspberry Pi or another laptop); Garage replaces MinIO (single node, first-run layout/bucket/key init); Mumble becomes a Compose service; multi-arch (amd64 + arm64) images; re-check single-instance leader election. Replay chain does not block on it |
| #42 | Match recording + per-team tagging | **Implemented** (recordings tagged with match key and teams, per-team listing on `GET /capture/recordings?team=`, READY videos linked from the public site's match list). Needs the #45 agent to produce footage; also surfaced per team in the "Match recordings" card on the admin team detail page (needs `analysis:view`) |
| #38 | Instant replay | Finals only; marks key moments from the analysis deck (last 3s / 5s / 10s buttons, keyboard-mappable; exact timestamp stamped on the agent's recording clock) and cuts clips from the match recording, uploaded to `{matchType}/{matchNumber}/segments/moment-N`; LED-flash button; moments saved to team profiles; blank slate each match. Depends on #45 and #42 |
| #41 | Analysis/host desk | Finals only; stats screen (2 teams IQ / 4 teams VRC per page, arrows or match-number entry) plus a match screen (live program feed and mark buttons during the match; after the match, moment list and full video, send to program = the server tells a replay player page (an OBS browser source served by the web server, streaming from the object store via presigned GET URLs) to play it, and the deck switches OBS to that scene via `obs.switch_scene`; a video must be uploaded before it can be played; pause, speed 0.5× default / 0.25 / 0.75 / 1×). Never shows predicted scores. Depends on #38, #45, #42 |
| #29 | Validate VEX Events API against the live service | **Closed (verified live).** Earlier work: `backend/tests/mock_tm_server.py` now serves the documented TM shapes (two divisions, `divId`/`school` team rows, `matchInfo` matches, `alliance.teams` rankings, `skillsRankings`); live VEX Events `previous_rankings`/`awards` shapes checked against `backend/static/site.html` rendering; multi-division scraper test added. Left: a full live-event run and the release of the checklist |
| #23, #26 | Real-device verification | Recorder 60fps, iPads + Mumble (#21, push on iOS/Chrome/Safari, closed: verified) |

Build order for the replay chain: #45 → #42 → #38 → #41. Not planned: Shearly light mapping (covered by MagicQ via #39), UWB location tracking, a self-hosted livestream, live polls/trivia, NDI.

## 23. Change history

- **2026-11-25 (Timers page, Comms page removed):** `pages/Timers.tsx` at `/timers` is its own page (nav: Event > Timers; phone tab 4); the Comms desk page, `api/comms.ts`, `components/comms/` and the `e2e/comms.spec.ts` desk spec were deleted. `/comms` redirects to `/timers`.
- **2026-11-25 (permission-aware UI):** every nav item in `lib/nav.ts` carries the permission its page needs (`requiredPermission(path)` resolves child routes). `components/layout/AccessGuard.tsx` wraps all page routes and renders a no-access notice (the page never mounts, so no 403 requests). `hooks/useCan.ts` filters nav/Ctrl K/phone tabs. Query hooks (`useIntegrations`, `useTeams`, `useTeamChecklist`, `useAutomations`, `useCaptureRecordings`, `useFieldState`) take an `enabled` flag; Dashboard hides stat cards and sections the principal cannot read, Analysis and Overlays skip teams/integrations calls without `teams:read`/`integrations:read`, Settings hides Roles and API keys tabs without `settings:edit`.
- **2026-11-25 (dark mode):** `tailwind.config.js` maps `neutral`, the used red/green/amber/blue tints and the `vmd.*` tokens to RGB CSS variables defined for `:root` and `:root.dark` in `index.css`; `bg-white` follows `--surface` under `.dark`. Choice is stored in `localStorage` (`tmtools-theme`), defaults to the OS preference, and `index.html` applies it before first paint. `stores/ui.ts` holds `theme`/`setTheme`. Always-dark areas (video, scrims) use `bg-black`, not `bg-neutral-900`.
- **2026-11-25 (field Countdown state):** `lib/fields.ts` derives a field's status from its newest matchStarted/matchStopped/audienceDisplayChanged event: display `IN_MATCH` shows **Countdown**, `matchStarted` shows **In match**, a stop or any other display returns to Queued. `core/field_state.py` now keeps the `display` of recorded `audienceDisplayChanged` rows (and `seedFields` restores it) so a reload still shows Countdown. Dark mode gained a `blue-50` variable (the blue score tile was unreadable).
- **2026-11-25 (audience display is per TM):** the audience display is shown once, in the Match control side panel next to the Audience display select ("Showing X", select preselects it), not on field cards. `core/field_state.py` keeps `tmtools:field:audience` (entity_id -> `{display, timestamp}`) and `GET /api/v1/fields/state` returns it as `audience`; the ws store keeps `audienceDisplays`, updated by every `audienceDisplayChanged` whoever caused it (this page or TM itself).
- **2026-11-25 (capture robustness, found with a dummy agent):** `capture_service.start_recording` is idempotent for the match already recording (a second start from IN_MATCH + matchStarted, a double click or a retried automation used to wipe the take and its clips); a start for a stopped match still resets it. `stop_recording` succeeds while the agent is offline (the row is closed, the command is skipped). On an agent `hello` that is not `recording`, `close_orphaned_recording` closes a RECORDING row the agent lost (error "The capture agent restarted during this recording"). The agent's `recover_interrupted()` runs at start-up: any recording folder holding a `master.mkv` with nothing queued is remuxed to `match.mp4` and queued for upload, so a crash or power cut keeps what was captured.
- **2026-11-25 (Analysis desk plays the full match):** the Analysis desk player (`components/analysis/MatchPlayer.tsx`) is a real in-page `<video>` of the selected recording (presigned MP4 from `GET /api/v1/capture/recordings/{id}/url`, hook `useRecordingUrl`), with a scrubber that marks each moment (clip = `length_s` before `end_offset_ms`), play/pause, back/forward 5 s, loop, restart and its own preview speed (default 1×). A moment's Preview button seeks the match video to the start of that clip. A recording that is still recording / processing / failed shows a message instead of the player. What is on air through OBS (`/replay/<id>`) is a separate strip (Pause/Resume/Restart) shown only while a replay plays; the speed control above the moments list is the speed used when sending to program.
- **2026-11-25 (matches appear in the Analysis desk when assigned to a field):** the desk merges `pendingFromFields(currentMatches, recordings)` (`lib/analysis.ts`) into its match list: every `fieldMatchAssigned` match with no recording yet is a client-side `QUEUED` entry (id `field-<n>`, teams from the assignment, a `Field N` chip, sorted after real recordings), so it can be picked and its teams/stats seen before recording starts; the player says it is waiting. Once the recording exists the entry disappears and the operator's pick follows the match (by type + number) onto the real recording. With nothing picked and nothing recording, the first queued match is selected, and a desk-made pick follows the live recording when one starts. The desk now opens `/ws/events` and seeds field state (`useFieldSeed`, needs `integrations:read`). Nothing is stored server-side for queued matches.
- **2026-11-25 (capture agent Mac app):** `tools/capture_agent/mac_app/` (`tray.py` rumps UI, `core.py` stdlib logic, `setup.py` py2app, `build.sh`, `make_icons.py`) builds `TMTools Capture.app`, a menu-bar tray app that runs `agent.py` in a thread (no separate Python). Menu: status, start/stop, server + API key (Keychain), video/audio device (saved by name; picking one test-records trying every usual frame rate), keep-local, skip-TLS (off by default), launch at login (LaunchAgent that `open`s the app). Adopts `~/tmtools-capture/.agent.env`. Stop/Quit finish a recording first so the server sees it stopped. `CaptureAgent` gained `connected` and `last_error` for the status line. Ad-hoc signed, not notarized; needs Homebrew ffmpeg + ffprobe. Tested by `backend/tests/test_capture/test_mac_app_core.py` and an in-process run against the Docker stack with a `lavfi` source.
- **2026-11-25 (corner logo):** `components/layout/CornerLogo.tsx`, mounted in `App.tsx`, shows the vmd1.dev mark (32px black square, loaded from `cdn.848226.xyz`, links to vmd1.dev) fixed bottom-right on every SPA page (above the phone tab bar on small screens); the desktop reconnecting notice moved to `right-14` to clear it. Needs `img-src` access to that CDN if a CSP is ever added.
- **2026-11-25 (admin login is an SPA page):** the backend no longer serves an HTML form at `GET /admin_login`; the SPA catch-all serves the React `AdminLogin` page (restyled, dark-mode aware) and it posts to `POST /admin_login` (unchanged, JSON `{ok:true}` + session cookie, or 401/503). Playwright setup/specs sign in through that page and wait for the redirect to `/`.
- **2026-11-25 (pages to SPA):** removed `backend/static/*.html`, `sw.js`, `routers/static_pages.py` and `routers/public_pages.py`; the backend now serves only API, WebSocket, auth, probes and the SPA catch-all. Every former page is a lazy React route in `frontend/src/public/` outside the admin shell (see §13), keeping its URL. The catch-all serves `sw.js` (no-cache, `Service-Worker-Allowed: /`) and `notify.webmanifest` from the build (`frontend/public/`; same manifest and theme colours). New public JSON `GET /api/v1/public/prompter/{entity_id}?token=` and `/api/v1/public/prompter-index?token=` replace the old pages' 403/404 checks (`routers/public_prompter.py`); an unknown room/timer now shows an in-page notice instead of a backend 404 (the data call still 404s). The site export (`modules/site_export.py`) ships the built SPA with a static-mode flag instead of the old single `index.html` (fails with 502 when the image has no frontend build). Page tests moved to vitest (`public/*.test.tsx`) and Playwright (`public-pages.spec.ts`); `nginx.conf` and the Vite proxy no longer route those paths to the backend. Edge allowlists need the SPA's `/assets/` and `/favicon.svg` in addition to the page paths (the edge config lives in the `deployment` repo).
- **2026-11-25 (competitor site default palette):** the built-in colours in `backend/static/site.html` are pure neutral greys (dark `#0A0A0A` page, `#171717` header and cards; light `#FAFAFA`/`#FFFFFF`) with a neutral accent (near-white in dark, near-black in light) instead of the former slate-blue background and blue accent. Red/blue alliance colours stay, being meaning, not branding. The PWA manifest `theme_color`/`background_color` match. A deployment's `site.theme` overrides still win, token by token.
- **2026-11-24 (UI rebuilt to the mockups):** pages follow the design canvas: Dashboard (stat cards, Fields, Activity, Integrations table), Analysis desk (cut panel, player, Moment N list, aside with Match/Program/Quick actions), Match control (field cards with alliance tiles and Start/Stop/Reset, controls panel, automation log), Integrations (filter chips, cards, detail panel), Automations list plus a full-page editor at `/automations/new` and `/automations/:id` (When / Only if / Then steps, recent runs, YAML preview; the old modal is gone), Settings tabs (General, Event site, Storage, Roles, API keys with preset tiles and permission checkboxes), Teams table with progress tiles, Users and roles, Audit log, Scripts and the debug views as tables/lists. Team detail shows the robot and team photos (`components/teams/TeamPhotosPanel.tsx`, presigned URLs from `GET /api/v1/teams/batch/photos`). Rooms (table + broadcast panel), Overlays (cards + detail panel with URL, preview and finals spotlight), Button pages (page pills, flat pad in a panel), Photo booth (camera panel, shot setup, team photos) and follow the same templates.
- **2026-11-24 (UI redesign):** neutral flat theme and responsive shell (sidebar, phone top bar + bottom tabs, Staff alerts button). Dashboard rebuilt around stat cards (integrations connected, Postgres, Redis, leader); Teams gained a client-side CSV import of pit locations (`lib/csv.ts`, columns team + pit, uses `PUT /teams/<n>`, needs `teams:edit`); Automations folder rail becomes chips on phones and the editor uses the shared `Tabs`; Integrations icon buttons are touch-sized. Analysis desk rebuilt: prominent 3/5/10 s cut buttons, "Moment N" list with per-moment Send to program, Program card with "On air now" (OBS `current_scene`) and a single Back to program button. Send to program switches OBS to the replay scene automatically (the only OBS instance is auto-selected) and remembers the scene that was on air so Back to program returns to it (falls back to the configured program scene).

- **2026-11-20 (automation field id):** Live failures were `zeros.main: Unknown ZerOS preset name 'Field None Stop'` (TM sent `matchStopped` with `fieldID: null` after a queue-clearing `fieldMatchAssigned`) and Lighting automations that referenced the deleted entity `vex_tm.avimac`. vex_tm now remembers match -> field from `fieldMatchAssigned` and fills `fieldID` on field-less events (§8); engine skips actions that would render an empty value, nulls `Undefined`, treats a raising inline condition as false, and falls back to a domain's only instance for stale entity ids in `states()`/triggers (targets still fail explicitly) (§9). Tests in `test_vex_tm_unit.py` and `test_engine_unit.py`.
- **v3.0 plan (2026-07-22):** original `tm_update_plan.md`, FastAPI + Postgres + Redis rewrite with HA, integrations, automations, timers, teams, overlays.
- **Rewrite delivered** in waves (core → loader/integrations → engine/timers → routers/WS → frontend → scraper/predictor/media), then QA-pass fixes (leader failover, save-time validation, automation reporting, RobotEvents API migration, hot-reload, S3 settings, security audit fixes).
- **TMTools rebrand** of user-visible text; AGPL-3.0 licence; separate `:backend`/`:frontend` images; Match Control absorbs Field Monitor.
- **Feature additions (issue/PR):** notifications & rooms (#5), WLED/OSC/PTZ (#7), desk↔iPad comms (#8), public site (#10), button pages (#11), Robot 360 overlays + clip recorder (#1/#12), late warnings & agenda announcements (#22), robot-name opt-in & spotlight (#24), visual button builder (#25), comms secure links/PIN/timers/presence/agenda tools (#27), site extras — leaderboards, recordings, logos (#28), Playwright e2e suite (#30).
- **2026-10-31:** Capture agent `tools/capture_agent/` (#45). `ConnectionManager.start()` now waits for its Redis subscription before returning (events published right after startup were lost); lifespan shutdown clears `app.state.leader`.
- **2026-10-31:** Analysis desk SPA page (`/analysis`, `api/capture.ts`, `lib/analysis.ts`, navbar entry gated on `analysis:view`).
- **2026-10-30:** Replay player backend (#41): `modules/capture/replay.py`, `static/replay.html` served at `GET /replay/{id}` (OBS browser source, transparent, `?label=1` caption), `/ws/replay/{id}`, `/api/v1/capture/replay/*`, `replay_command` event.
- **2026-10-30:** Capture backend (#42/#45 server side): `capture_recordings`/`capture_moments` tables, `modules/capture/`, `/api/v1/capture/*`, `/ws/agent`, `capture` integration, `capture:control`/`capture:upload`/`analysis:view` permissions, `matchStarted` enrichment.
- **2026-10-30:** Overlay rework (#13): new VRC/IQ/spotlight layouts in `overlay.html`.
- **2026-10-30:** Pit admin / lost & found per-team alerts (#44): `POST /notifications/team-alert`, `delivery.alert_teams`, "Alert teams" card on Rooms and Team detail pages.
- **2026-10-30:** `tm_update_plan.md` consolidated into this file (`source-of-truth.md`) and verified against the code. Same day: added planned work (§22.1) from the TMTools 26 planning deck — overlay rework (#13), replay chain (#45/#42/#38/#41), Art-Net (#39), checklist (#43), pit alerts (#44) — and recorded that the scraper uses the VEX Events API (events.vex.com).
- **2026-10-30:** planned-work notes updated: capture agent `reencode`/`video_bitrate` settings, clip-priority rules, IQ storage sizing, recordings cleared between events, and the server described as a portable Docker stack (#45, #46).
- **2026-10-30:** Art-Net integration (`artnet`, #39) implemented.
- **2026-10-30:** Team checklist (#43) implemented: `team_profiles.inspection_status`, `GET /api/v1/teams/checklist`, admin Teams/TeamDetail UI, public team page card.
- **2026-10-31:** WebSocket scope fix: only the authenticated `/ws/events` socket receives the broadcast-all bus feed; public pages (room, station, overlay, prompter) get only their own bucket plus dedicated handlers. `ConnectionManager.connect` now defaults `receive_all=False`.
- **2026-10-31:** Per-team "Match recordings" card on the admin team detail page (#42); `components/teams/TeamRecordingsCard.tsx`.
- **2026-11-10:** `competition` system setting (`{program: V5RC|VIQRC}`, migration `d1e2f3a4b5c6`, validated in `PUT /settings`, Settings page selector, `Settings.test.tsx`); the scraper's `_fetch_from_robot_events` picks the team in the configured program (`_get_competition_program`, `_team_in_program`, `_pick_team`: prefers `registered`, falls back to the first result with a warning); docker-publish workflow mirrors images to `registry.example.net`.
- **2026-11-10:** VEX Events 429 handling: shared rate limiter with retry/backoff (`_re_get`), batched team-number lookup in the schedule backfill (`_prefetch_re_teams`), and `re_incomplete` profiles that are cached for 5 min and retried instead of caching the gap for 24 h; tests in `test_scraper.py`.
- **2026-11-10:** Issue #29 follow-up: `mock_tm_server.py` rewritten to the documented TM API shapes (it used to return `skills` instead of `skillsRankings`, plain `team` ranking keys and flat matches), two divisions; added a multi-division `_fetch_from_tm` test.
- **2026-11-09:** Added single-file `compose.stack.yml` (all-in-one Docker stack: ghcr.io app image, Traefik self-signed TLS, Authelia OIDC, Postgres, Redis, Garage S3, auto-generated secrets).
- **2026-11-09:** `compose.stack.yml`: OIDC redirect URIs limited to https (plus https://localhost); no http→https redirect on :80 (tried and removed).
- **2026-11-11:** `compose.stack.yml` moved to flat hostnames under `BASE_DOMAIN` (`PUBLIC_HOST` and the :3901/:9091 entrypoints removed): host-based Traefik routing with the self-signed wildcard, `EXTRA_CA_FILE`, Authelia backed by LLDAP (`lldap`, `lldap-init`, password changes), forward-auth route for the lighting tracker, and `lighting`/`voice`/`tunnel` profiles (lightpoint, Mumble, cloudflared with a path allowlist on an unpublished `public` entrypoint); `gen-secrets.py` now tops up missing secrets. `LIGHTING_PUBLIC_HOST` temporary secret-URL access to the lighting tracker without login. `lights.BASE` added as an alias of `lighting.BASE` (routers and Authelia rule). Named hosts routed on :80 for the homelab backup path (PR example/homelab#398). `comp.BASE` now redirects `/` to `/site` and is allowlisted on the LAN too. Added a `dns` profile (LAN resolver for the event domain). The file is split into `stack/*.yml` + `stack/config/`. Plan in `docs/PLAN_tmtools-server.md`.
- **2026-11-11:** Team-site feedback pass: IQ shows one Teams column / single score and no W-L-T; unplayed matches have `score: null`; rankings drop 0-match teams (`played`, `tie` added; numeric division sort; team page uses TM's own avg/high); public checklist card removed; team videos shown with download buttons (`downloads`, presigned attachment URLs); season history redesigned (card per event); homepage is a full-screen hero (`hero_image_key`/`hero_image_url`, Settings "Homepage image" control) plus top-50 qualification/skills; the QR panel removed from `room.html`; admin navbar labels always visible (`index.css`). The bus tracker (coach ETA board) was **removed** (see §10.8).
- **2026-11-11:** Removed the QR mechanism for team notifications (`GET /room/{slug}/qr.svg`, admin Rooms QR modal, `segno`, `PUBLIC_BASE_URL`, `?room=` gating on `/notify` and the manifest). `/notify` is now an open page where anyone picks any team(s); `POST /public/push/subscribe` no longer takes/validates a room (legacy `room` key ignored; team numbers format-validated); `SubscriptionStatus` has no `room`. Tests updated (`test_routers.py`, `test_schemas.py`). No migration.
- **Navbar groups (2026-11-11):** admin navbar regrouped into labelled dropdowns (Production, Video, Event, Automation, Admin, Debug); group names always visible.

- **Site image fix (2026-11-11):** uploaded hero/map/sponsor images are now served same-origin via `GET /api/v1/public/site/image/{name}` instead of presigned S3 URLs (the self-signed `s3.` host made them fail to load in browsers); `s3.get_object_bytes` added.

- **Mobile pass (2026-11-11):** admin navbar collapses to a hamburger below `lg` with all groups expanded in a panel; admin form grids stack to one column on phones, tab rows scroll horizontally, tables scroll inside their card, modals nearly full-width; team site (`site.html`) gets phone rules (`dvh` hero, scrollable nav/tables, 16px inputs, 40px tap targets).
- **CI fix (2026-11-11):** e2e navbar assertions now open the Production dropdown; image-serving test imports `s3`.
- **Site mobile CSS (2026-11-11):** the phone rules for `site.html` (see mobile pass) were missing from #66 and landed in a follow-up.

- **Emcee audience-display control (2026-11-11):** emcee stations get a "Screens" tab (`display` screen) on `/station/<slug>` with big buttons (Results, Rankings, Skills rankings, Schedule, Match preview, In match, Alliance selection, Elimination bracket, Skills, Season, Logo, Blank) that switch the VEX TM audience display via `POST /api/v1/public/stations/{slug}/audience-display`. Display values come from Match Control's list; the exact TM enum for results (`MATCH_RESULTS`) is unverified against a live TM.
- **Hero fill (2026-11-11):** the homepage hero image fills the screen with `background-size: cover` (cropped to fit, never stretched).
- **Hero full-bleed (2026-11-11):** the homepage hero breaks out of the 1100px content column to the full viewport width (`width: 100vw`) so the image fills the screen.

- **Region protection (2026-11-11):** Traefik router `geo-block` (priority 1000000, entrypoints `web` + `public`) refuses requests whose `CF-IPCountry` header is present and not in `GEO_ALLOW_COUNTRIES` (default `GB`); no header (LAN/tailnet) = allowed. Homelab ingress adds the strict form (non-private peers must be Cloudflare + GB).
- **2026-11-12:** `dns` profile dnsmasq (stack/extras.yml) now passes `--interface=eth0` (without it dnsmasq's default local-service rule drops queries NATed in from the LAN) and the deployment sets `DNS_UPSTREAM=172.16.1.10` (the Pi network's resolver) instead of the 1.1.1.1 default.
- **2026-11-12:** Authelia OIDC client `tmtools` also registers `http://tmtools.BASE/auth/callback` (stack/config/authelia-init.sh): the LAN reaches the app over plain HTTP on :80 (self-signed wildcard), so the app builds an http redirect_uri that was being rejected with `invalid_request`.
- **2026-11-12:** Removed the Traefik catch-all routers (`app-http`/`app-https`, any host/IP -> app). Only tmtools/auth/s3/ldap/lighting/comp (+ the secret lighting host) are routed; everything else, including a bare IP, gets 404. The app is still reachable on the published port 3000.
- **2026-11-12:** Region protection (`geo-block`, `GEO_ALLOW_COUNTRIES`, 2026-11-11 entry above) removed again; it was never deployed and is not wanted.
- **2026-11-12:** App port 3000 no longer published (Traefik on 80/443 is the only way in). `tmtools-server.local` also routes to the app (Traefik `app`/`app-web` rules), is answered by the `dns` profile dnsmasq, and is registered as an https+http redirect URI on the Authelia client `tmtools`. The self-signed cert has no SAN for it (browser warning, same as the other names).
- **2026-11-12:** `sites` profile (stack/extras.yml): `site-home` (robotics-home) at https://BASE and `site-stats` (robotics-stats, RobotEvents proxy) at https://stats.BASE, images `registry.example.net/robotics-{home,stats}` (override `SITE_HOME_IMAGE`/`SITE_STATS_IMAGE`; the school network blocks ghcr.io). Env: `VEX_API_KEY`, `TEAMS_VIQRC`, `TEAMS_V5RC`, `SITES_TITLE`, `SITES_TAGLINE`. Traefik routers `site-home`/`site-stats` (+ `-web`). The apex now serves the landing page instead of 404.
- **2026-11-12:** `sites` profile branding: `SITES_*` env vars (logo, heading, footer, `SITES_NAV_LINKS`/`SITES_CARDS` JSON) pass through to the robotics-home/stats env, and `SITES_MEDIA_DIR` (default `./sites-media`) is mounted read-only at `/media` in both.
- **2026-11-12:** Team site restyled in the TMTools brand (`backend/static/site.html`): new tokens and embedded Space Grotesk, light and dark themes, underline nav, live stats strip on the home page and headline numbers on team pages, gold top-3 rows, house-colour accents. Markup and behaviour otherwise unchanged.
- **2026-11-12:** Fix: the catch-all removal (#76) broke `r-tmtools.example.com`, the homelab-ingress hostname for the server. The `app-web` router (plain :80) now also matches `REMOTE_APP_HOST` (default `r-tmtools.example.com`). Login on that host is not set up: the Authelia client has no redirect URI for it, so only the public pages (`/site`) work there.
- **2026-11-12:** Team page: the season-history tile "Division" is now "Finals ranking". The scraper (`_attach_finals_ranks`) adds `finals_rank` to each `previous_rankings` row from `GET /events/{id}/divisions/{id}/finalistRankings?team[]=<id>` (one limiter-paced call per previous event, 4 at a time; a failure or no finals leaves `None`, and the profile is not marked incomplete). Existing cached profiles gain it on their next refresh (24 h). Match numbers on the site (event matches, team schedule) now link to the match video when `recording_url` exists; the `▶ Watch` link stays.
- **2026-11-15:** Capture agent deletes local files after a confirmed upload (the upload and the server's `complete` call both succeeded) and the duplicate `master.mkv` once the MP4 remux succeeds; the recording folder goes with its last file. `--keep-local` / `CAPTURE_KEEP_LOCAL=1` keeps them. A failed upload keeps its file for the retry. Load-tested locally (2-minute matches, clip latency, outage and restart).
- **2026-11-16:** `sites` profile: `stack/extras.yml` passes the brand theme env to both public sites through a shared `x-site-theme` anchor (`SITES_THEME_MODE`, `SITES_THEME_<TOKEN>` dark, `SITES_THEME_LIGHT_<TOKEN>` light, `SITES_IQ_COLOR`, `SITES_V5_COLOR`, `SITES_FONT_HEADING`; all optional, unset = the TMTools brand built into the images). robotics-home/robotics-stats (own repos) gained the env-driven TMTools theme (light + dark, Space Grotesk) and robotics-home cards arrange themselves from their count (1 full, 2 side by side, 3 = 2x2 with the last card taking the right half, 4 = 2x2; stacked on phones). Card `color` accepts a hex or a theme name (`iq`, `v5`, `accent`...). Live `SITES_CARDS` now sends the IQ/V5 cards to the stats pages and Example Battle to the competitor site. Logos: `SITES_LOGO_URL` (for light backgrounds) and new `SITES_LOGO_DARK_URL` (inverted, dark mode) are shown above the heading with no white plate (`SITES_LOGO_WHITE_BG` removed).
- **2026-11-16:** Fix: the team page (`frontend/src/pages/TeamDetail.tsx`) rendered its editable form before the team had loaded, and the effect that copies the loaded values into the fields overwrote anything typed before then (saving an empty website). The fields and Save are now disabled until the team has loaded. This was the cause of the `site.spec.ts` "team logo/website" e2e failing on main from 2026-11-16 (the Playwright `fill` raced the load; runner speed decided it).
- **2026-11-20:** Authelia's `tmtools` OIDC client (`stack/config/authelia-init.sh`) now sets `consent_mode: implicit`, like `lighting`: it is first-party, and the default consent screen reappeared on every sign-in (looked like a consent loop).
- **2026-11-20:** PTZ (BirdDog) integration (`backend/modules/integrations/ptz/integration.py`) sent its UDP datagrams with `loop.sock_sendto`, which uvloop (what uvicorn runs on in the Docker image, uvloop 0.23.0) does not implement: `setup()` raised `NotImplementedError` on the live server, so the integration was permanently DEGRADED whatever the camera IP was (it worked in tests, which run on the plain asyncio loop). It now uses a plain non-blocking `socket.sendto`. Regression test `test_setup_and_commands_work_under_uvloop` runs the integration under uvloop (fails with `NotImplementedError` on the old code). No other `sock_*` loop calls exist in `backend/`.
- **2026-11-16:** Lighting tracker moved from Authelia forward auth to OIDC via oauth2-proxy: new `lighting-auth` service (`stack/extras.yml`, profile `lighting`, image `LIGHTING_AUTH_IMAGE`, default `quay.io/oauth2-proxy/oauth2-proxy:v7.7.1-alpine`) reverse-proxies to the tracker (websockets included) after an OIDC login; Traefik's `lighting`/`lights` routers (`stack/edge.yml`) now use service `lighting-auth` and the `authelia` forwardAuth middleware and Authelia's lighting `access_control` rules are gone. The provider is chosen only by env: `LIGHTING_OIDC_ISSUER_URL` (default `https://auth.BASE`), `LIGHTING_OIDC_CLIENT_ID` (`lighting`), `LIGHTING_OIDC_CLIENT_SECRET` (default generated), `LIGHTING_OIDC_PROVIDER` (`oidc`), `LIGHTING_OIDC_GROUPS_CLAIM`, `LIGHTING_OIDC_SCOPE`, `LIGHTING_OIDC_USER_CLAIM` (`preferred_username`; `email` for Google), `LIGHTING_OIDC_PKCE`, `LIGHTING_OIDC_REDIRECT_URL`, `LIGHTING_SESSION_HOURS`, `LIGHTING_ALLOWED_GROUPS` (default `tmtools-admin`, empty = any signed-in user). Authelia registers client `lighting` (`stack/config/authelia-init.sh`, redirect URIs `https://|http://lighting.|lights.BASE/oauth2/callback`, implicit consent); `gen-secrets.py` adds `LIGHTING_OIDC_CLIENT_SECRET` and `LIGHTING_COOKIE_SECRET` to `/secrets/env`, topping them up on existing installs. Verified locally against the real stack: unauthenticated redirect, login, proxied page, `/oauth2/userinfo`, and 403 for a user outside the allowed groups. Not exercised: websockets through the proxy (needs the real tracker) and a non-Authelia provider. The app's own OIDC settings (`stack/core.yml`) are unchanged.
- **2026-11-16:** Removed the unauthenticated `lighting-direct` secret-URL router (and its Traefik `lighting` service, and the `LIGHTING_PUBLIC_HOST` variable) from `stack/edge.yml`: the lighting tracker is now reachable only through oauth2-proxy (OIDC). It was already inactive on the server (variable unset). Server host firewall: ufw enabled (default deny incoming; allow lo, wg0, ssh from the school LAN, 80/443, 53, Art-Net 6454/udp), rpcbind masked, unattended-upgrades (security, no auto-reboot) enabled.
- **2026-11-16:** Public site performance: load test on tmtools-server (k6 on the host, 500 virtual viewers on `comp.*` over HTTPS) showed the single app worker saturating at about 71 requests/s (each public API call costs ~20 ms CPU: it rebuilds from every team profile and the schedule), p95 9.3 s, p99 17 s, 0.03% failures. Added `PublicCacheMiddleware` (3 s single-flight cache for the public site API: in-process layer plus a shared Redis layer so extra app containers reuse each other's work), Traefik `public-compress` (gzip/brotli) on the `public-site*` routers (`stack/edge.yml`), and `Cache-Control: public, max-age=60` on the two static public pages. The first CI run caught a read-after-write bug (the e2e site tests edit a setting and read it straight back), hence the invalidation on writes. Not added: more uvicorn workers (leader election and its `ip:port` lock value assume one worker per container; scale with extra containers plus a never-leader flag instead). Idea not done yet: passive nodes answering more reads from Redis/Postgres and sending commands to the leader through a Redis queue instead of HTTP forwarding.
- **2026-11-16:** Cluster: leader commands over a Redis stream (`backend/core/command_bus.py`, `modules/leader_commands.py`, `routers/_leader.py`) replace HTTP forwarding to the leader for integration service/oauth/test/library calls, timer start/stop/reset and automation triggers, plus a Redis state mirror for integration state reads (passive nodes no longer 503 on `/oauth_token`, `/test`, `/spotify/library`). `LeaderElection`: followers only read the lock while a leader exists and race for it (jittered) once it is free, and `LEADER_ELIGIBLE=false` makes a worker that never contends. Stack: HAProxy in front of the app containers (leader-aware `/ws/*` routing via `/leaderz`, Docker-DNS `server-template` discovery), `app` with `deploy.replicas` (leader-eligible) and `app-worker` replicas (never lead) plus two nginx `frontend` containers in the `scale` profile, Postgres `max_connections=200`, Redis AOF. Tested locally on the real stack (2 eligible + 2 workers + 2 frontends + HAProxy, built from the branch): REST balanced evenly across all four, `/ws` handshakes only on the leader slot, `/assets` from nginx (immutable), timer commands succeed through every container; SIGKILL of the leader under steady traffic: REST 0 failures in 350 requests, the standby took over after 29 s, `/ws` followed it, the restarted node rejoined as a follower. Tested: 45 command-bus tests on fakeredis and real Redis, 33 passive-node router tests, 8 leader tests (stickiness, never-contend, no takeover by workers, restarted leader stays follower), the full backend suite (665 passed), and two real app processes on one scratch DB (600 timer commands through the passive node: 0 failures, p95 101 ms; SIGKILL of the leader: a command sent with no leader returned 504 after exactly 10 s and was dropped as expired by the new leader, not replayed).
- **2026-11-16:** Removed the pre-rewrite legacy tree: root `modules/` (`match_scheduler.py`, READMEs), `storage/` (README, `userInfo/*/Me.txt` password hashes) and the unused `tools/add_user.py`, `migrate_remove_legacy.py`, `get_field_sets.py`, `get_spotify_devices.py` (all read the legacy `storage/` store); dropped the matching `.gitignore` lines. Nothing in backend, frontend, CI, Docker or stack referenced them.
- **2026-11-16 (fix):** `frontend-1/2` healthchecks in `stack/core.yml` probe `127.0.0.1:8080` (busybox resolves `localhost` to `::1`, nginx listens on IPv4 only, so they reported unhealthy while serving).
- **2026-11-16 (test):** `test_agent_connects_receives_commands_and_reports_back` polls for presence cleanup instead of a fixed 0.3 s sleep (flaked on loaded runners).
- **2026-11-16 (field state):** the leader's `tmtools:events` listener (`backend/loader.py`) records field state in Redis (`backend/core/field_state.py`, keys `tmtools:field:state` / `tmtools:field:events:<id>`, 24 h) and `GET /api/v1/fields/state` (`backend/routers/fields.py`, `integrations:read`) serves it from any node. Match Control seeds the WS store from it on mount and after reconnects (`useFieldState`, `seedFields`), so field cards show live state even for events the page never saw. Tests: `backend/tests/test_core/test_field_state.py`, `frontend/src/stores/ws.test.ts`.
- **2026-11-16 (redundancy):** HAProxy runs as two copies (`haproxy-1`/`haproxy-2`, `stack/core.yml`); `stack/config/haproxy.cfg` answers `/_haproxy` itself (`monitor-uri`); Traefik's `app` service lists both with a 2 s health check and the `app-retry` middleware (3 attempts) is on every router that uses it. Killing a copy under 12 concurrent clients: ~70 of 38,700 requests failed (those in flight at the SIGKILL), none afterwards; without the retry ~360 per kill.
- **2026-11-16 (Comms merge):** the Timer-Teleprompter page (`/timers`, `pages/Timers.tsx`) and the Comms page are one page, `/comms` (`pages/Comms.tsx`): the timer/teleprompter section (all of the old page: instance CRUD, prompter links and tokens, cues, start/stop/reset, New Timer) comes first, followed by the station desk (send, screens, station timer, inbox, stations, presets, agenda). `pages/Timers.tsx` and the Timers nav entry are gone; `/timers` redirects to `/comms`. Backend routes and permissions are unchanged. Tests: `frontend/src/pages/Comms.test.tsx`.
- **2026-11-16 (overlay state):** `backend/core/overlay_state.py` saves each overlay's last `upcoming_match`/`show_team` message in Redis; `ConnectionManager` saves what it fans out (overlay `upcoming_match` now carries the event's timestamp) and `ws_overlay` replays the stored state on connect; `overlay.html` ignores messages not newer than the last applied per type; deleting an overlay clears its state. Tests: `backend/tests/test_core/test_overlay_state.py`, `backend/tests/test_overlay_persistence.py`, `frontend/src/lib/overlayPage.test.ts`.
- **2026-11-16 (test hygiene):** `backend/tests/test_capture/test_agent_tool.py` bounds its synthetic ffmpeg source (`-t 300`) and reaps ffmpeg children after every test; a killed pytest used to leave an unbounded `testsrc` encoder running at ~275% CPU writing GBs.
- **2026-11-16 (station timers = timer instances):** the Comms ad-hoc Stagetimer-style timer (`POST /api/v1/comms/timer`, `backend/modules/comms/timer.py`, `TimerRequest`/`TimerState`, `TimerCard`) is removed. The stations' `timer` screen now shows a Timer-Teleprompter timer instance chosen on the desk (`POST /api/v1/comms/screen` `{screen: "timer", timer: <entity_id>}`, 422 for an unknown timer). The binding lives in `tmtools:station:<slug>:timer`; `modules/comms/station_timer.py` derives the display state from the instance's Redis hash, the WS manager forwards `timer_*` events to bound stations, and `station.html` renders phase + colour cues (resyncing every 5 s because a reset publishes no event). Desk UI: `StationTimerCard` (pick a timer, Show on stations). Dropped by design: count-up, pause/resume, ±1 min and per-send amber/red thresholds (fixed at 120 s / 30 s). Tests: `backend/tests/test_comms/test_secure_timer.py`, `frontend/src/components/comms/StationTimerCard.test.tsx`, `frontend/e2e/comms.spec.ts`.
- **2026-11-16 (test isolation):** `backend/tests/test_capture/test_agent_ws.py` resets the app's global Redis pool around each test (stale sockets from earlier tests' event loops made the server's disconnect cleanup fail silently, so `tmtools:capture:agent` presence lingered and the test flaked only in full-suite runs).
- **2026-11-17 (issue housekeeping):** #29 (VEX Events API vs live service), #21 (push on Mac/Android/iPhone Chrome and Mac/iPhone Safari) and #46 (Docker Compose move) closed as done; PR #73 (UK-only geo protection on Traefik) closed unmerged, so the stack has no region block.
- **2026-11-18 (vex_tm status):** the `vex_tm` instance showed `status: CONNECTED` with `connected: false` when TM was unreachable, because status was only set by the loader after `setup()` and never updated by the receive loop. It now reports `DEGRADED` while the WebSocket is down and `CONNECTED` while it is open (see 8.1). `integration.py` also imports `websockets.exceptions` explicitly (a failed first connect before `websockets.connect` was used raised `AttributeError` in the `except` clause). Tests: `test_vex_tm_unit.py` (3 receive-loop status tests).
- **2026-11-18 (vex_tm current_field):** `vex_tm` `get_state()` gains `current_field`, the `fieldID` of the latest `fieldMatchAssigned`/`fieldActivated`/`matchStarted`, so an automation on a field-less event (`audienceDisplayChanged`) can pick its field with `states('vex_tm.<name>', 'current_field')`. Test: `test_current_field_follows_field_events_only`.
- **2026-11-19 (licence):** `LICENSE` is now the PolyForm Noncommercial License 1.0.0 plus Additional Terms (keep attribution "based on TMTools by Vivaan", forks and hosted modified versions must publish their source under the same terms, no selling or paid hosting/support), with a `Required Notice` copyright line for Vivaan; README badge and section updated. Replaces AGPL-3.0. Copies already obtained under AGPL-3.0 (the repo was public until 2026-11-19) stay under AGPL for those recipients. Contributions by Shravan Sundar (3 commits) and aviralgoel1 (3 commits) need their agreement to be covered by the new terms. The Additional Terms are custom text and have not had legal review.
- **2026-11-19 (neutral branding):** the team site (`backend/static/site.html`) no longer hard-codes any organisation's colours: neutral defaults, with per-deployment overrides from `site.theme` (validated in `routers/public_site.py::_public_theme`, type in `frontend/src/lib/siteConfig.ts`, test `test_overview_theme_is_sanitised`). The school's palette belongs only in the server's `site` setting. The overlay's dark-gold text (`overlay.html`, issue #13) is a stream-design choice, not a brand colour. The separate robotics-home/robotics-stats images still carry their own built-in theme (own repos), overridable with the `SITES_THEME_*` env vars.
- **2026-11-19 (neutral stack defaults):** `stack/extras.yml` no longer defaults to an organisation's name: `SITES_TITLE` defaults to `Robotics` and the Mumble welcome text is the new `MUMBLE_WELCOME_TEXT` env (default `TMTools voice`). The server's `.env` sets the real values.
- **2026-11-19 (rename, history rewrite):** every internal identifier carrying the legacy codename became `tmtools` (Redis keys, RBAC roles, the Authelia group, OIDC client id, DB/user/bucket, k8s names, `TMToolsError`, API key prefix -> `tmt_`), and the organisation's name, branding and real domain were removed from code, docs, compose defaults and colours (examples use `example.com`; the real `BASE_DOMAIN` and palette live only in the server's `.env` and `site` setting). All commits were rewritten with git filter-repo and force-pushed (all branches and tags; commit hashes changed, old clones and worktrees must be re-cloned; three branches renamed). GitHub keeps the old commits reachable through `refs/pull/*`. Backups of the pre-rewrite repo are bundles in `~/Projects/coding/backups/`. **The running server still uses the old names and a pinned old image (`registry.example.net/vex-tm-tools:backend-pre-rename-20261119`) until migrated.**
- **2026-11-20 (match tuple fallback):** `fieldMatchAssigned`/`matchStarted` payloads now carry `matchNum`/`round` from TM's match tuple when the schedule lookup misses (`vex_tm/integration.py` `_tuple_fallback`), so Match Control shows `Match 0 · PRACTICE` instead of `Match ? · `. Tests: `backend/tests/test_integrations/test_vex_tm_match_fallback.py`.
- **2026-11-20 (Pi runs a compat build):** the event Pi (`tmtools-server`) runs images built from the pre-rename code (`1d76d06`, legacy names, legacy-prefix keys, legacy admin role and OIDC client id) plus the #108-#111 fixes (`registry.example.net/vex-tm-tools:{backend,frontend}-compat-20261120`, set in the Pi's `/var/lib/tmtools/.env`; no Alembic change, head `d1e2f3a4b5c6`). `main` carries the tmtools rename and must NOT be deployed to the Pi until the post-event rename migration. Rollback: set `TMTOOLS_IMAGE`/`FRONTEND_IMAGE` back to `*-rollback-20261120` (backend) / `frontend-running-rollback-20261120` and `docker compose up -d --no-deps --pull never`; pre-swap Postgres dump at `/var/lib/tmtools/pre-compat-20261120.dump`.
- **2026-11-20 (public site export):** `GET /api/v1/site/export.zip` (`settings:edit`, `routers/site_admin.py`, `modules/site_export.py`) returns the public competitor site as a static archive to publish on Cloudflare Pages after the event: the real `site.html` with its one `fetch('/api/v1/public/site/' + path)` swapped for `data/<path>.json`, JSON snapshots taken by calling the public endpoints in-process (overview, leaderboards, event, teams, every `teams/<n>`, livestreams), uploaded images and team logos/photos copied in and referenced relatively, `/api/...` video links removed, `_headers` and a README. Settings page gets a "Download public site" card (plain link, cookie auth). Tests `backend/tests/test_public_site/test_site_export.py`. No migration.
- **2026-11-20 (capture agent setup script):** `tools/capture_agent/setup.sh` (macOS/Linux): checks ffmpeg/ffprobe and Python 3.10+, creates `tools/capture_agent/.venv`, prompts for the server URL and the `capture:upload` key (hidden), lists avfoundation/v4l2 devices, makes a 3 s test recording, then writes `.agent.env` (mode 600) and `run.sh`; the directory's `.gitignore` covers `.venv`, `.agent.env` and `capture-data`. No agent code changed.
- **2026-11-20 (self-contained capture setup):** `tools/capture_agent/setup.sh` became `capture-setup.sh`, a single file with `agent.py` embedded after an `__AGENT_PY_BELOW__` marker (regenerate with `build_setup.py`; `test_setup_script.py` checks it matches). It installs into `~/tmtools-capture` (`TMTOOLS_CAPTURE_DIR`), and on first run asks for server/key/device, test-records and saves `.agent.env`, then starts the agent; later runs reuse the saved setup silently, refresh `agent.py` and start (`--reconfigure` re-asks; other flags go to the agent). No agent behaviour changed.
- **2026-11-21 (capture setup frame-rate fallback):** on macOS `capture-setup.sh` no longer hardcodes `-framerate 30`; its 3 s test recording tries 30, 29.97, 25, 24, 23.976, 60, 59.94, 50, 15 fps (then again with `-pixel_format uyvy422`) and saves the first that works, because capture cards reject unsupported rates with "Could not lock device for configuration". On failure it prints the device's supported modes and a checklist. Device listing now hides ffmpeg's trailing error lines.
- **2026-11-21 (capture agent TLS workaround):** `agent.py` gained `--insecure` / `CAPTURE_INSECURE=1` (skips TLS verification for the API client, the websocket and the presigned uploads; logs a warning). `capture-setup.sh`'s `run.sh` exports `CAPTURE_INSECURE=1` by default for now (set `CAPTURE_INSECURE=0` in `.agent.env` to re-enable) and points `SSL_CERT_FILE` at certifi's bundle (`certifi` added to the agent's requirements) because Python on macOS often has no CA bundle (`CERTIFICATE_VERIFY_FAILED`). Temporary: remove the default once the venue network/cert issue is understood.
- **2026-11-20 (Pi on compat2):** the Pi's `.env` now points at `registry.example.net/vex-tm-tools:{backend,frontend}-compat2-20261120` = the compat build plus the public-site export and nothing else (no migration; images copied with `docker save | gzip | ssh ... docker load` over the tailnet bridge `100.64.0.10`). Rollback targets, newest first: `*-compat-20261120`, then the pre-rename images. Dumps: `/var/lib/tmtools/pre-compat-20261120.dump`, `pre-compat2-20261120.dump`; `.env` backups `.env.bak-compat-20261120`, `.env.bak-compat2-20261120`.
- **2026-11-22 (#119 items 5-6, capture agent):** `capture-setup.sh` saves the avfoundation device by name (audio too), refuses a device that is not in the listing, and `agent.py` turns an immediate ffmpeg exit into 'capture device busy' / 'capture device missing' messages (`explain_ffmpeg_error`). The `CAPTURE_INSECURE=1` default is deliberately unchanged; the README documents the likely causes (no CA bundle, TLS interception, self-signed chain) and how to turn verification on. Built on #117's branch (`feat/capture-self-contained-setup`).
- **2026-11-22 (#119 item 5, liveness):** `vex_tm` reconnects its TM WebSocket after `ws_idle_timeout_seconds` (default 600, 0 disables) without any message, so a socket that stays open but goes silent no longer leaves the status CONNECTED forever. The OBS integration probes its socket every `liveness_interval_seconds` (default 30, 0 disables) with `GetVersion` and reconnects on failure; `switch_scene`/`trigger_hotkey` treat `OSError` (`Broken pipe`) and websocket-client errors as a stale socket, reconnect and retry once before raising `IntegrationError`.
- **2026-11-22 (#119 items 3-4, UI errors):** Analysis desk shows a toast when an OBS scene switch (Send to program / Back to program) or the LED flash is refused or fails (it used to be silent without `video:control`). The prompter page (`backend/static/prompter.html`) handles the server's `error` WS message: it shows the reason (with a sign-in hint for `forbidden`) under the Start button and re-enables it. The WS auth rule is unchanged: `start_countdown` still needs a session with `prompter:control`, the token alone is not enough. Whether the server should switch the OBS scene itself, and whether `video:control`/`vfx:control` on the emcee role is too broad, is left as a decision (#119 §3).
- **2026-11-22 (#119 item 2, capture start from the audience display):** `capture.start_recording` and `POST /api/v1/capture/recordings/start` accept `field_id`; with no round/match number they take the field's last assigned match from the field state (`backend/modules/capture/service.py: fill_from_field`, error if none). So the start can hang off `audienceDisplayChanged` with `display == IN_MATCH` (field from `states('vex_tm.<name>', 'current_field')`) instead of `matchStarted`. The example automation is seed data in the `deployment` repo. Replaces the Pi's `capture-start-on-match.py`.
- **2026-11-22 (#119 item 1, timer reset scoping):** `TimerManager._handle_match_stopped` now completes every running timer in the stopped match's field set instead of matching `field_id` alone (field_id remains the fallback when the set can't be resolved). Replaces the Pi's `timer-reset-on-stop.py` stopgap.
- **2026-11-22 (automations in git):** added export/import of automations, scripts and button pages as YAML (`aroboticsteam/deployment`, `tools/automation-sync/`). No change to this repo's code: it uses the existing `/api/v1/automations`, `/scripts` and `/button-pages` routes.
- **2026-11-22 (#119 items 8, 10, seed data):** the 27 automations from the 2026-11-21 event database are committed as YAML seed data in the `deployment` repo (`data/`), with the ATEM/WLED ones disabled by default and the recording start retriggered on the `IN_MATCH` audience display. Decisions: keep the ATEM/WLED integrations (their automations ship disabled); no code change for the old `tmtools-*` group names (seeds already use `tmtools-*`; the old names only existed on the decommissioned Pi). Integrations are not exported (secrets). `stack/edge.yml`'s public allowlist for `/notify`, `/notify.webmanifest`, `/sw.js` and `/api/v1/public/push/*` was never merged into `main` (vex-tm-tools#118 is still open) and has been ported to the `deployment` repo (PR 2).
- **2026-11-22 (deployment split):** `compose.yml`, `compose.stack.yml`, `stack/`, `local-testing/` and `tools/media-ssd/` moved to the private repo `aroboticsteam/deployment` with their git history (extracted from the already-rewritten history; also scrubbed of a personal domain; `REMOTE_APP_HOST` default is now `example.org`, set it in `.env`). The moved compose files pull published images instead of building. Older change-history entries that mention those paths refer to the new repo.
- **2026-11-22 (k8s removed):** deleted the dead `k8s/` manifests (the server runs the plain-Docker `stack/` setup); dropped their layout, replica, `POD_IP`, Mumble-manifest and image-mismatch notes, and the k8s references in README, Dockerfile comments and `docs/COMMS.md`.
- **2026-11-22 (brand constants):** added `backend/core/brand.py`; Redis key/channel prefixes, API key prefix, session cookie name and the app title now come from it (values unchanged, no migration).
- **2026-11-22 (second history rewrite):** the 2026-11-19 pass missed old strings in 71 commits' content, 27 commit messages, an infra domain and registry host, and the `KMNET_REGISTRY_*` workflow secret names. Re-ran git filter-repo (text and message rules) over all branches and tags and force-pushed; commit hashes changed again, so clones and worktrees must be re-synced. The image-mirror host in `docker-publish.yml` is now `registry.example.net` and its secrets are `MIRROR_REGISTRY_USERNAME`/`MIRROR_REGISTRY_PASSWORD` (rename the GitHub secrets; the host still needs to come from config). Residual: GitHub keeps old commits reachable via `refs/pull/*`. Bundle backup: `~/Projects/coding/backups/vex-tm-tools-pre-rewrite3-20261122.bundle`. A personal domain fragment (`example`) remains in a few files and is not covered by this pass.
- **2026-11-22 (mirror config):** `docker-publish.yml` takes the mirror host from the `MIRROR_REGISTRY` repo variable (and optional `MIRROR_IMAGE_NAME`) instead of a hard-coded host, and skips the mirror unless it and the `MIRROR_REGISTRY_USERNAME`/`MIRROR_REGISTRY_PASSWORD` secrets are set.
- **2026-11-22 (repo renamed):** the GitHub repo `aroboticsteam/vex-tm-tools` is now `aroboticsteam/tmtools` (GitHub redirects the old URL); images publish to `ghcr.io/aroboticsteam/tmtools:{backend,frontend}` and the mirror defaults to `<MIRROR_REGISTRY>/tmtools`. Existing Pi images keep their old `vex-tm-tools` mirror name until migrated. The mirror host and credentials are set as repo variable/secrets (`MIRROR_REGISTRY`, `MIRROR_REGISTRY_USERNAME/PASSWORD`); the old `KMNET_REGISTRY_*` secrets are deleted.
- **2026-11-22 (history scrub, docs removed):** deleted `docs/PLAN_tmtools-server.md`, `docs/QA_REPORT_local_pass.md` and `docs/modules/PYATEMMAXDOCS.md` (and every other planning doc, the legacy `storage/` and `userInfo/` files and those files' history) and removed the personal domain from file contents and messages (commit author email is kept as the maintainer's), a tailnet IP and proxy vendor names from all commits via git filter-repo + force-push (hashes changed again; re-clone). GitHub still serves old commits through `refs/pull/*`.
- **2026-11-22 (Authentik doc removed):** deleted `docs/AUTHENTIK_SETUP.md`; the OIDC redirect URI, scopes and `OIDC_GROUPS_CLAIM` notes now live only in the Auth section above. Authentik remains usable as an OIDC provider; nothing in the code changed.
- **2026-11-24 (integration delete clears cache):** `Loader.reconcile` now deletes the `tmtools:tm:<entity_id>:*` Redis keys (vex_tm schedule and token) when an integration is deleted from the database; disabling it keeps them. Test in `backend/tests/test_loader_unit.py`.
- **2026-11-24 (capture auto-create, permission catalogue):** `/ws/agent` calls `capture_service.ensure_integration` on the agent's first `hello`: if no `capture`-domain integration exists it creates `capture.<agent_id>` and announces it on `config_change` (no duplicates on reconnect). `backend/core/permissions.py` lists every permission with a description plus API key presets (capture agent, analysis desk, rooms and broadcasts, prompter operator, read-only); `GET /api/v1/permissions` serves it to the Settings API-key dialog (preset buttons, grouped checkboxes) and the Users page role-permission picker. Tests: `test_ensure_integration.py`, `test_permissions_catalog.py`, `Settings.test.tsx`.
- **2026-11-26 (leaderboard page removed, notify themed):** removed the unused big-screen `/site/leaderboard` page (`LeaderboardPage`, `lib/leaderboardSchedule.ts`, its CSS, the site link, the Settings "Leaderboards" timing section and the `leaderboard` validation); `GET /api/v1/public/site/leaderboards` stays (tests, static export). `/notify` now renders in the `.pubsite` look with the `site` setting's theme, a header with the site title and a link back to `/site`.
- **2026-11-26 (comms removed, agenda kept):** deleted the desk ↔ iPad comms: stations (`/station/<slug>` page, secure link/PIN, presence), presets, messages/inbox, screen pushes, `/ws/station/{slug}`, the station timer forwarding in `ConnectionManager`, `modules/comms/`, `docs/COMMS.md`, the `comms:send` permission, and the tables `stations`, `comms_presets`, `station_messages` (migration `e2f3a4b5c6d7`, which also deletes stored `comms:send` role grants; downgrade recreates the empty tables). The agenda stays because the public site and room announcements use it: `routers/agenda.py`, `models/agenda.py`, `schemas/agenda.py` keep the `/api/v1/comms/agenda*` paths and the `comms:read`/`comms:manage` keys. Alembic head is now `e2f3a4b5c6d7`.
- **2026-11-26 (admin Agenda page):** `pages/Agenda.tsx` at `/agenda` (nav: Event > Agenda, `comms:read`) restores agenda editing in the admin UI, with `api/agenda.ts`; `/comms` now redirects there. The site/page content editor stays in Settings (`SiteConfigEditor`).
- **2026-11-26 (e2e CI fix):** `backend/static/` no longer exists (the HTML pages moved to the SPA), so the e2e job and `docs/TESTING.md` create it (`mkdir -p backend/static`) before copying the built SPA to `backend/static/frontend`.
- **2026-11-26 (Appendix references removed):** every "Appendix A.x / B.x / C.x" citation of the removed plan was deleted from source comments, docstrings, migrations and `docs/API.md` (about 150 places; wording kept, only the dangling reference dropped). Some "plan §N" mentions remain.
- **2026-11-26 (connection status accuracy):** `capture.*` showed `CONNECTED` with no agent running because the loader overwrote the `DEGRADED` that `CaptureIntegration.setup()` had just reported (the watcher only re-reports on a change, so it stayed wrong until an agent came and went). The loader now keeps a status reported during `setup()` (`Integration.reported_status`, also on the retry path). ATEM now reports link drop/return, and WLED polls the strip every 10 s, so neither stays `CONNECTED` after the device goes away. One-way UDP integrations (OSC, ZerOS, PTZ, Art-Net) still cannot be verified.
- **2026-11-26 (live On program):** the replay page reports its real playback position over `/ws/replay/{id}` and the server republishes it as `replay_status`; the analysis desk's On program card shows the clip, state (Playing/Paused/Finished/Stalled), a progress bar and `m:ss / m:ss`, and warns when no replay page is connected.
- **2026-11-26 (replay autoplay):** the replay page (`public/ReplayPage.tsx`) retries a blocked `play()` muted (a browser tab blocks autoplay until a click; OBS does not), no longer reports the transient play/pause/ratechange events of a source that is still starting, and the analysis desk's On program card trusts the page's own report only while it is fresh (under 3 s old), falling back to the last commanded state.
- **2026-11-26 (On program card removed):** the analysis desk no longer has the "On program" card (it was unreliable); the replay page still reports `status` frames and the server still republishes them as `replay_status` events (store `replayStatus`), with no UI consuming them for now.
- **2026-11-26 (Mac app upload fix):** the py2app bundle now includes the whole `anyio` package (`setup.py` `packages`); without `anyio._backends` every upload from the `.app` failed with `No module named 'anyio._backends'` while recording itself worked. Verified: a 10 s camera recording uploaded and went READY.
- **2026-11-27 (leaner CI):** `tests.yml` gained a `changes` job (docs-only PRs run no jobs, frontend-only PRs skip the backend suite, backend-only PRs skip the frontend job) and both workflows cancel superseded runs for the same PR; `docker-publish.yml` on PRs triggers only for image-relevant paths and builds amd64 only. Main and tags are unchanged (everything, both architectures).
- **2026-11-27 (GitHub Pages demo):** added the demo build (`VITE_DEMO`, `frontend/src/demo/`, `lib/demo.ts`, `scripts/make-demo-clip.sh`, `.github/workflows/pages.yml`, `demo.test.ts`); service-worker and manifest URLs in `NotifyPage`/`lib/push.ts` now honour `import.meta.env.BASE_URL`; Vite `base` is `/tmtools/` only for the demo build.
- **2026-11-28 (README rewrite):** `README.md` rewritten for people deploying or building the project: overview and demo link, layout, a single-machine `compose.yml` (Postgres, Redis, Chainguard MinIO, bucket-init, migrate, app; run end to end and logged in against it), a `compose.build.yml` override to build from source, an extra-replica (`LEADER_ELIGIBLE=false`) snippet, separate-frontend routing, Docker and host build steps, the demo build, env var table, capture agent and test instructions. Dropped the old hardware-reference links, ZerOS preset allocation table and the Rooms & notifications section (covered in this file). Public `minio/minio` and `minio/mc` images no longer exist on Docker Hub/Quay, so the example uses `cgr.dev/chainguard/minio` and `minio-client`, as CI does.
- **2026-11-28 (demo custom domain):** the Pages site's custom domain is `tmtools-demo.vmd1.dev` (set through the Pages API; the workflow-based deploy ignores a `CNAME` file), so the demo build now uses Vite `base` `/` instead of `/tmtools/`; `VITE_BASE` overrides it. Needs a DNS `CNAME tmtools-demo -> aroboticsteam.github.io` at the domain's DNS host. The old project URL redirects to the custom domain.
- **2026-12-09 (image integrity):** both images verify their own files before starting (see §19): `tools/image-integrity/{integrity.sh,entrypoint.sh,nginx-hook.sh}`, build-time record in `/opt/tmtools-integrity/`, backend `ENTRYPOINT`, nginx `/docker-entrypoint.d/` hook, `/app` root-owned and read-only, bytecode precompiled. Verified by building both images, running the full single-machine Compose stack (migrate and app both pass, login and `/readyz` fine) and tampering with code, a dependency, a `.pyc`, an added file, a deleted file, a retargeted symlink, `index.html` and the nginx config (all refused); replacing `integrity.sh` itself is not detected (see §19). Deployment Compose entrypoints must call the check, which needs images built from this change.
- **2026-12-16 (org renamed):** the GitHub org `aroboticsteam` is now `vmd1-robotics`; links and image names (`ghcr.io/vmd1-robotics/tmtools`) were updated. The demo's DNS record has not been moved yet.
- **2026-12-16 (code owners):** `.github/CODEOWNERS` makes `@vmd1` the owner of every file. `main` is protected: pull request with one code-owner approval, stale approvals dismissed, no force-push or deletion; admins can bypass. Older entries keep the name used at the time.
- **2026-12-17 (flaky agent WebSocket test):** `test_agent_ws.py` closes the socket and waits for presence to clear before leaving the `websocket_connect` block, because leaving it makes `TestClient` cancel the handler, possibly before its cleanup runs. Test-only change.
