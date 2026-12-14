# local-lite-cloud architecture

`local-lite-cloud` is the hosted, domain-neutral layer built on top of the
existing packages. It must compose the existing sync engine rather than fork
its protocol or conflict-resolution behavior.

## Package boundaries

| Package | Responsibility |
| --- | --- |
| `local-lite` | Client SDK, local SQLite state, outbox, adapters, auth hooks, and UI bindings |
| `local-lite-server` | Self-hosted data plane: SQL schema, sync endpoints, commands, lenses, migrations, and workers |
| `local-lite-cloud` | Hosted control plane and managed data-plane composition: projects, credentials, scopes, usage, operations, and cloud connection configuration |

## Domain-neutral vocabulary

- **Project**: an independently configured application deployment.
- **Scope**: an application-defined isolation boundary, stored by default in
  `scope_id`.
- **User**: an authenticated principal.
- **Cloud resource**: a project-owned resource such as a database, backup,
  environment, key, or deployment.

The cloud layer must not contain property-management, commerce, or other
vertical-specific concepts. Applications define their own tables and scopes.

## Reuse rules

1. Use the existing `local-lite-server` SQL executor, migrations, sync storage,
   commands, lenses, and outbox workers.
2. Keep cloud control-plane tables separate from application tables.
3. Reuse the existing API-key/session primitives where possible; do not create a
   second token format without a compatibility requirement.
4. Enforce project and scope authorization in SQL predicates or server-side
   authorization before returning rows.
5. Keep provider integrations behind interfaces so PostgreSQL, MySQL, SQLite,
   object storage, email, and billing are replaceable.

## Initial cloud surfaces

- Project creation and lifecycle.
- Environment/configuration management with secret redaction.
- Scoped API keys and service credentials.
- Managed sync/data-plane connection details.
- Usage and health telemetry.
- Backup and restore operations.
- Operational audit events.

## Explicit non-goals for the first slice

- No application-specific schema or business terminology.
- No mandatory billing provider.
- No provider-specific cloud deployment lock-in.
- No second sync protocol.

The first implementation slice should be the cloud control-plane contract and
project/scope authorization boundary. Deployment adapters and a hosted console
come after those contracts are tested.
