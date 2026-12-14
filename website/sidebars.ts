import type { SidebarsConfig } from '@docusaurus/plugin-content-docs';

const sidebars: SidebarsConfig = {
  docsSidebar: [
    { type: 'doc', id: 'index', label: 'Overview' },
    {
      type: 'category',
      label: 'Getting Started',
      collapsed: false,
      items: [
        { type: 'doc', id: 'getting-started', label: 'Getting Started' },
        { type: 'doc', id: 'architecture', label: 'Architecture' },
        { type: 'doc', id: 'configuration', label: 'Configuration' },
        { type: 'doc', id: 'upgrade-guide', label: 'Upgrade Guide' },
        {
          type: 'link',
          label: 'Changelog',
          href: 'https://github.com/georgechitechi/local-lite/blob/main/CHANGELOG.md',
        },
      ],
    },
    {
      type: 'category',
      label: 'Client & Features',
      collapsed: false,
      items: [
        { type: 'doc', id: 'client-api', label: 'Client API' },
        { type: 'doc', id: 'react-hooks', label: 'React Hooks' },
        { type: 'doc', id: 'kv-store', label: 'KV Store' },
        { type: 'doc', id: 'search', label: 'Full-Text Search' },
        { type: 'doc', id: 'storage', label: 'Blob Storage' },
        { type: 'doc', id: 'scheduler', label: 'Job Scheduler' },
        { type: 'doc', id: 'actions-email', label: 'Actions & Email' },
        { type: 'doc', id: 'payments', label: 'Payments' },
      ],
    },
    {
      type: 'category',
      label: 'Adapters & Sync',
      collapsed: false,
      items: [
        { type: 'doc', id: 'adapters-local', label: 'Local Adapters' },
        { type: 'doc', id: 'adapters-remote', label: 'Remote Adapters' },
        { type: 'doc', id: 'conflict-resolution', label: 'Conflict Resolution' },
        { type: 'doc', id: 'local-lite-server', label: 'Self-Hosted Server' },
        { type: 'doc', id: 'server', label: 'Server Primitives' },
        { type: 'doc', id: 'local-lite-cloud-architecture', label: 'Cloud Architecture' },
      ],
    },
    {
      type: 'category',
      label: 'Auth & Security',
      items: [
        { type: 'doc', id: 'auth', label: 'Authentication' },
        { type: 'doc', id: 'session', label: 'Sessions' },
        { type: 'doc', id: 'api-keys', label: 'API Keys & Tokens' },
      ],
    },
    {
      type: 'category',
      label: 'Backups & Tools',
      items: [
        { type: 'doc', id: 'backups', label: 'Cloud Backups' },
        { type: 'doc', id: 'maintenance-portability', label: 'Maintenance' },
        { type: 'doc', id: 'benchmarks', label: 'Benchmarks' },
        { type: 'doc', id: 'comparison', label: 'Comparison' },
      ],
    },
    {
      type: 'category',
      label: 'Production',
      items: [
        { type: 'doc', id: 'sync-guarantees', label: 'Sync Guarantees' },
        { type: 'doc', id: 'security-boundaries', label: 'Security Boundaries' },
        { type: 'doc', id: 'support-matrix', label: 'Support Matrix' },
        { type: 'doc', id: 'production-recipes', label: 'Production Recipes' },
      ],
    },
  ],
};

export default sidebars;
