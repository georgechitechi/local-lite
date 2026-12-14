---
title: createApp & Dashboard Config
description: Embed local-lite-server programmatically via createApp() and customize admin permissions with src/dashboard.config.ts.
---

# Programmatic `createApp` & Dashboard Config

## Programmatic Usage (`createApp`)

Pass a single options object to `createApp`:

```ts
import {
  createApp,
  loadSettings,
  createDatabase,
} from 'local-lite-server';
import schema from './schema.js';
import rules from './rules.js';
import lenses from './lenses.js';

const settings = loadSettings(process.env);
const executor = await createDatabase(settings);

const app = createApp({
  settings,
  executor,
  schema,
  rules,
  lenses,
  projectDir: process.cwd(),
});
```

Additional optional properties: `commands`, `broker`, `routes`, `projections`, and `crons`.

## Dashboard & Admin Config (`src/dashboard.config.ts`)

Customize the built-in `/admin` dashboard and enforce admin capabilities in `src/dashboard.config.ts` (deployment builds bundle this into `dashboard.config.mjs`):

```ts
import { defineDashboardConfig } from 'local-lite-server';

export default defineDashboardConfig({
  excludedDataBrowserTables: ['audit_logs'],
  excludedDataBrowserColumns: ['*_id'],
  allowDataBrowserCreate: false,
  allowDataBrowserEdit: true,
  allowDataBrowserDelete: true,
  enableBackupImport: true,
  enableBackupDelete: true,
  enableEnvEditor: true,
  enableStorageUpload: true,
});
```

::: info Safe Defaults
Row creation in the Data Browser is disabled by default (`allowDataBrowserCreate: false`). A present but invalid config file throws an error at startup rather than silently falling back to defaults.
:::
