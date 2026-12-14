import { defineConfig, type DefaultTheme } from 'vitepress';
import { withMermaid } from 'vitepress-plugin-mermaid';

function buildDocsSidebar(base: '/4.x' | '/next'): DefaultTheme.SidebarItem[] {
  return [
    {
      text: 'Overview',
      link: `${base}/`,
    },
    {
      text: 'Getting Started',
      collapsed: false,
      items: [
        { text: 'Getting Started', link: `${base}/getting-started` },
        { text: 'Full-Stack Tutorial', link: `${base}/tutorial` },
        { text: 'Architecture', link: `${base}/architecture` },
        { text: 'Upgrade Guide', link: `${base}/upgrade-guide` },
      ],
    },
    {
      text: 'Client Modules',
      collapsed: false,
      items: [
        { text: 'KV Store', link: `${base}/kv-store` },
        { text: 'Full-Text Search', link: `${base}/search` },
        { text: 'Blob Storage', link: `${base}/storage` },
        { text: 'Job Scheduler', link: `${base}/scheduler` },
        { text: 'Actions & Email', link: `${base}/actions-email` },
        { text: 'Conflict Resolution', link: `${base}/conflict-resolution` },
      ],
    },
    {
      text: 'Auth & Security',
      collapsed: true,
      items: [
        { text: 'Authentication', link: `${base}/auth` },
        { text: 'Sessions', link: `${base}/session` },
        { text: 'Security Boundaries', link: `${base}/security-boundaries` },
      ],
    },
    {
      text: 'Backups & Tools',
      collapsed: true,
      items: [
        { text: 'Cloud Backups', link: `${base}/backups` },
        { text: 'Maintenance', link: `${base}/maintenance-portability` },
        { text: 'Benchmarks', link: `${base}/benchmarks` },
        { text: 'Comparison', link: `${base}/comparison` },
      ],
    },
    {
      text: 'Production',
      collapsed: true,
      items: [
        { text: 'Sync Guarantees', link: `${base}/sync-guarantees` },
        { text: 'Support Matrix', link: `${base}/support-matrix` },
        { text: 'Production Recipes', link: `${base}/production-recipes` },
        {
          text: 'Changelog',
          link: `${base}/changelog`,
        },
      ],
    },
  ];
}

function buildServerSidebar(base: '/4.x' | '/next'): DefaultTheme.SidebarItem[] {
  return [
    {
      text: 'Server Overview',
      link: `${base}/server/`,
    },
    {
      text: 'Setup & Data Model',
      collapsed: false,
      items: [
        { text: 'Configuration & Databases', link: `${base}/server/configuration` },
        { text: 'Schema & RLS Rules', link: `${base}/server/schema-rules` },
      ],
    },
    {
      text: 'Sync, Commands & Auth',
      collapsed: false,
      items: [
        { text: 'Lenses, Snapshots & WS', link: `${base}/server/lenses` },
        { text: 'Commands, Outbox & Crons', link: `${base}/server/commands` },
        { text: 'Auth, Keys & Custom Routes', link: `${base}/server/auth-routes` },
      ],
    },
    {
      text: 'Operations & Embedding',
      collapsed: false,
      items: [
        { text: 'CLI, Codegen & Endpoints', link: `${base}/server/cli-endpoints` },
        { text: 'Deployment & Dashboard', link: `${base}/server/deployment` },
        { text: 'Server Primitives', link: `${base}/server/primitives` },
      ],
    },
  ];
}

function buildApiSidebar(base: '/4.x' | '/next'): DefaultTheme.SidebarItem[] {
  return [
    {
      text: 'API Reference',
      link: `${base}/api/`,
    },
    {
      text: 'Core & Schema',
      collapsed: false,
      items: [
        { text: 'Client API', link: `${base}/api/client` },
        { text: 'Configuration', link: `${base}/api/configuration` },
        { text: 'Core Subsystems', link: `${base}/api/core-subsystems` },
        { text: 'Schema & Migrations', link: `${base}/api/schema` },
      ],
    },
    {
      text: 'UI & Frameworks',
      collapsed: false,
      items: [
        { text: 'React Hooks', link: `${base}/api/react-hooks` },
        { text: 'Vue, Svelte, Solid & Devtools', link: `${base}/api/frameworks` },
      ],
    },
    {
      text: 'Adapters',
      collapsed: false,
      items: [
        { text: 'Local Adapters', link: `${base}/api/adapters-local` },
        { text: 'Remote Adapters', link: `${base}/api/adapters-remote` },
      ],
    },
    {
      text: 'Modules & Utilities',
      collapsed: false,
      items: [
        { text: 'Ephemeral Presence', link: `${base}/api/presence` },
        { text: 'API Keys & Tokens', link: `${base}/api/keys` },
        { text: 'Payments API', link: `${base}/api/payments` },
        { text: 'Testing & UUID', link: `${base}/api/testing-utils` },
      ],
    },
  ];
}

const v3Sidebar: DefaultTheme.SidebarItem[] = [
  { text: 'Overview', link: '/3.x/' },
  {
    text: 'Getting Started',
    collapsed: false,
    items: [
      { text: 'Getting Started', link: '/3.x/getting-started' },
      { text: 'Architecture', link: '/3.x/architecture' },
      { text: 'Configuration', link: '/3.x/configuration' },
      { text: 'Breaking Changes', link: '/3.x/breaking-changes' },
    ],
  },
  {
    text: 'Client & Features',
    collapsed: false,
    items: [
      { text: 'Client API', link: '/3.x/client-api' },
      { text: 'React Hooks', link: '/3.x/react-hooks' },
      { text: 'KV Store', link: '/3.x/kv-store' },
      { text: 'Full-Text Search', link: '/3.x/search' },
      { text: 'Blob Storage', link: '/3.x/storage' },
      { text: 'Job Scheduler', link: '/3.x/scheduler' },
      { text: 'Actions & Email', link: '/3.x/actions-email' },
      { text: 'Payments', link: '/3.x/payments' },
    ],
  },
  {
    text: 'Adapters & Sync',
    collapsed: false,
    items: [
      { text: 'Local Adapters', link: '/3.x/adapters-local' },
      { text: 'Remote Adapters', link: '/3.x/adapters-remote' },
      { text: 'Conflict Resolution', link: '/3.x/conflict-resolution' },
      { text: 'Server Primitives', link: '/3.x/server' },
    ],
  },
  {
    text: 'Auth & Security',
    collapsed: true,
    items: [
      { text: 'Authentication', link: '/3.x/auth' },
      { text: 'Sessions', link: '/3.x/session' },
      { text: 'API Keys & Tokens', link: '/3.x/api-keys' },
    ],
  },
  {
    text: 'Backups & Tools',
    collapsed: true,
    items: [
      { text: 'Cloud Backups', link: '/3.x/backups' },
      { text: 'Maintenance', link: '/3.x/maintenance-portability' },
      { text: 'Benchmarks', link: '/3.x/benchmarks' },
      { text: 'Comparison', link: '/3.x/comparison' },
    ],
  },
  {
    text: 'Production',
    collapsed: true,
    items: [
      { text: 'Sync Guarantees', link: '/3.x/sync-guarantees' },
      { text: 'Security Boundaries', link: '/3.x/security-boundaries' },
      { text: 'Support Matrix', link: '/3.x/support-matrix' },
      { text: 'Production Recipes', link: '/3.x/production-recipes' },
    ],
  },
];

export default withMermaid(
  defineConfig({
    base: '/local-lite/',
    title: 'Local Lite',
    description:
      'Never let a lost connection break a promise. Offline-first SQLite sync for React Native, Expo, Web, and Node.js.',
    head: [
      ['link', { rel: 'icon', type: 'image/svg+xml', href: '/local-lite/favicon.svg' }],
      ['meta', { property: 'og:type', content: 'website' }],
      ['meta', { property: 'og:site_name', content: 'Local Lite' }],
      ['meta', { property: 'og:title', content: 'Local Lite — Offline-First SQLite Sync Engine' }],
      [
        'meta',
        {
          property: 'og:description',
          content:
            'Never let a lost connection break a promise. Offline-first SQLite sync for React Native, Expo, Web, and Node.js.',
        },
      ],
      ['meta', { property: 'og:url', content: 'https://georgechitechi.github.io/local-lite/' }],
      [
        'meta',
        {
          property: 'og:image',
          content: 'https://georgechitechi.github.io/local-lite/og-card.png',
        },
      ],
      ['meta', { property: 'og:image:width', content: '1200' }],
      ['meta', { property: 'og:image:height', content: '630' }],
      ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
      ['meta', { name: 'twitter:title', content: 'Local Lite — Offline-First SQLite Sync Engine' }],
      [
        'meta',
        {
          name: 'twitter:description',
          content:
            'Never let a lost connection break a promise. Offline-first SQLite sync for React Native, Expo, Web, and Node.js.',
        },
      ],
      [
        'meta',
        {
          name: 'twitter:image',
          content: 'https://georgechitechi.github.io/local-lite/og-card.png',
        },
      ],
    ],
    cleanUrls: true,
    ignoreDeadLinks: false,

    themeConfig: {
      logo: '/favicon.svg',
      outline: false,
      search: {
        provider: 'local',
      },
      nav: [
        {
          text: 'Docs',
          link: '/4.x/',
          activeMatch: '^/(4\\.x|next)/(?!server/|api/)',
        },
        {
          text: 'Server',
          link: '/4.x/server/',
          activeMatch: '^/(4\\.x|next)/server/',
        },
        {
          text: 'API',
          link: '/4.x/api/',
          activeMatch: '^/(4\\.x|next)/api/',
        },
        {
          component: 'VersionSwitcher',
        },
      ],
      sidebar: {
        '/4.x/server/': buildServerSidebar('/4.x'),
        '/4.x/api/': buildApiSidebar('/4.x'),
        '/4.x/': buildDocsSidebar('/4.x'),
        '/next/server/': buildServerSidebar('/next'),
        '/next/api/': buildApiSidebar('/next'),
        '/next/': buildDocsSidebar('/next'),
        '/3.x/': v3Sidebar,
      },
      socialLinks: [
        { icon: 'github', link: 'https://github.com/georgechitechi/local-lite' },
      ],
    },

    mermaid: {},
  }),
);
