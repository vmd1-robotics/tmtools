# CLAUDE.md

## Keep the design documentation up to date

`source-of-truth.md` is the single authoritative description of this codebase (architecture, data model, API, RBAC, integrations, frontend, deployment, tests). It is kept outside this repository, in the maintainer's wiki: `~/Projects/vault/Wiki/docs/tmtools/source-of-truth.md`.

**Every time you make a change to the codebase, update that file in the same session.** This includes routes and permissions, DB models and Alembic migrations, system settings keys, env vars, integrations and their services, automation triggers and actions, event types, WebSocket endpoints, frontend pages, module boundaries, tests and CI, Docker config and known gaps. Also bump the "Last verified" line and add a line to the change history. If it disagrees with the code, fix it.
