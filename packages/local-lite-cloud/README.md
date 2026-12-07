# local-lite-cloud

Provider-neutral hosted control-plane contracts for local-lite projects,
scopes, credentials, and cloud resources.

This package is intentionally domain-neutral. It does not assume a business,
property, commerce, or industry-specific schema.

## Self-hosted control plane

The first self-hosted slice stores projects and application scopes in the same
SQL dialects supported by `local-lite-server`:

```ts
import { createCloudControlPlane } from 'local-lite-cloud';

const cloud = createCloudControlPlane({
  db: sqlExecutor,
  adminToken: process.env.LOCAL_LITE_CLOUD_ADMIN_TOKEN!,
});

await cloud.initialize();
const response = await cloud.fetch(request);
```

For the local CLI, set one stable absolute database path so every restart uses
the same SQLite file:

```powershell
$env:LOCAL_LITE_CLOUD_DB_PATH = "$pwd\.local-lite\cloud.sqlite"
npm.cmd start --workspace local-lite-cloud
```

Available routes:

- `GET /v1/health`
- `GET /v1/projects`
- `POST /v1/projects` with `{ "name": "…", "slug": "…" }`
- `GET /v1/projects/:projectId`
- `GET /v1/projects/:projectId/scopes`
- `POST /v1/projects/:projectId/scopes` with `{ "id": "…", "label": "…" }`
- `DELETE /v1/projects/:projectId/scopes/:scopeId`

All control-plane routes except health require an `Authorization: Bearer …`
header. Application data authorization remains the responsibility of the
configured `local-lite-server` rules and scope-aware lenses.

## Local dashboard

Run the API and dashboard in separate terminals:

```powershell
npm.cmd start --workspace local-lite-cloud
npm.cmd run dev:dashboard --workspace local-lite-cloud
```

Open [http://localhost:5173](http://localhost:5173). The Vite development
server proxies `/v1` to the cloud API on port `8787`.
