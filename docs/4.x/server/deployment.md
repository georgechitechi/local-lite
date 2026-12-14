---
title: Deployment, cPanel & Dashboard
description: Embed local-lite-server with createApp(), configure src/dashboard.config.ts, bundle for cPanel, and host multiple isolated projects.
---

# Deployment, cPanel, Multi-Project & Dashboard

## Programmatic Usage (`createApp` & `createHttpServer`)

Embed `local-lite-server` into your own Node.js entrypoint by passing a single options object to `createApp`:

```ts
import {
  createApp,
  createHttpServer,
  loadSettings,
  createDatabase,
} from 'local-lite-server';
import schema from './schema.js';
import rules from './rules.js';
import lenses from './lenses.js';

const settings = loadSettings(process.env);
const database = await createDatabase(settings);

const app = createApp({
  settings,
  executor: database.executor,
  schema,
  rules,
  lenses,
  projectDir: process.cwd(),
  // Optional: commands, broker, routes, projections, crons
});

const server = createHttpServer(app);
server.listen(settings.port);
```

## Dashboard & Admin Config (`src/dashboard.config.ts`)

Control dashboard UI visibility and server-enforced admin capabilities in `src/dashboard.config.ts` (bundled into `dashboard.config.mjs` during cPanel builds):

```ts
// src/dashboard.config.ts
import { defineDashboardConfig } from 'local-lite-server';

export default defineDashboardConfig({
  excludedDataBrowserTables: ['audit_logs'],
  excludedDataBrowserColumns: ['*_id'],
  allowDataBrowserCreate: false, // Disabled by default
  allowDataBrowserEdit: true,
  allowDataBrowserDelete: true,
  enableBackupImport: true,
  enableBackupDelete: true,
  enableEnvEditor: true,
  enableStorageUpload: true,
});
```

::: warning Strict TypeScript Config Only
- Row creation in the Data Browser is **disabled by default** (`allowDataBrowserCreate: false`).
- JSON dashboard config (`dashboard.config.json`) is **not supported** and throws an error during `build:cpanel`.
- A present but invalid config file fails startup immediately rather than silently falling back to defaults.
:::

## cPanel & Shared Hosting Bundle (`build:cpanel`)

Deploy on cPanel Node.js App Manager or any bare Node.js 24+ host without installing TypeScript or `node_modules` on the server:

```bash
npx local-lite-server build:cpanel
# Optional custom output directory:
npx local-lite-server build:cpanel ./release/cpanel
```

`build:cpanel` uses `esbuild` to emit a self-contained ESM bundle into `dist/cpanel/`:
- `app.mjs` + `chunks/` (server runtime, CLI, and dependencies)
- `dashboard/dist/` (pre-built admin UI assets)
- Compiled user modules: `schema.mjs`, `rules.mjs`, `lenses.mjs`, `projections.mjs`, `outbox.mjs`, `routes.mjs`, `crons.mjs`, `dashboard.config.mjs`, and `commands/`

Upload the output directory alongside your production `.env` and point cPanel's startup file to `app.mjs` (or run `node app.mjs start`).

## Multi-Project Hosting (`PROJECTS_DIR`)

Host multiple isolated `local-lite-server` apps from a single Node.js process by pointing `PROJECTS_DIR` to a folder of project subdirectories (one directory per valid slug `^[a-z0-9][a-z0-9-_]{0,62}$`):

```text
projects/
├── acme-crm/
│   ├── .env
│   └── src/schema.ts
└── field-ops/
    ├── .env
    └── src/schema.ts
```

Each mounted project automatically receives:
- Its own merged `.env` settings and isolated database (`data/<slug>.sqlite` for SQLite, or `<DB_NAME>_<slug>` for MySQL/PostgreSQL when `DB_NAME` isn't overridden per project)
- Its own `schema`, `rules`, `lenses`, `commands`, `broker`, and lifecycle (`stop()`)

Programmatic multi-project helpers exported from `'local-lite-server'`:
- `createMultiProjectHost(...)`
- `discoverProjectSlugs(projectsDir)`
- `mountProject(slug, projectDir, baseEnv?)`
- `scaffoldProjectDir(projectsDir, slug, { dialect?, apiKey? })`
