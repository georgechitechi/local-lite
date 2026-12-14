import { defineConfig, type DefaultTheme } from 'vitepress';
import { withMermaid } from 'vitepress-plugin-mermaid';

function buildSidebar(base: '/4.x' | '/dev'): DefaultTheme.SidebarItem[] {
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
        { text: 'Architecture', link: `${base}/architecture` },
        { text: 'Configuration', link: `${base}/configuration` },
        { text: 'Upgrade Guide', link: `${base}/upgrade-guide` },
      ],
    },
    {
      text: 'Client & Features',
      collapsed: false,
      items: [
        { text: 'Client API', link: `${base}/client-api` },
        { text: 'React Hooks', link: `${base}/react-hooks` },
        { text: 'KV Store', link: `${base}/kv-store` },
        { text: 'Full-Text Search', link: `${base}/search` },
        { text: 'Blob Storage', link: `${base}/storage` },
        { text: 'Job Scheduler', link: `${base}/scheduler` },
        { text: 'Actions & Email', link: `${base}/actions-email` },
        { text: 'Payments', link: `${base}/payments` },
      ],
    },
    {
      text: 'Adapters & Sync',
      collapsed: false,
      items: [
        { text: 'Local Adapters', link: `${base}/adapters-local` },
        { text: 'Remote Adapters', link: `${base}/adapters-remote` },
        { text: 'Conflict Resolution', link: `${base}/conflict-resolution` },
        { text: 'Self-Hosted Server', link: `${base}/local-lite-server` },
        { text: 'Server Primitives', link: `${base}/server` },
      ],
    },
    {
      text: 'Auth & Security',
      collapsed: true,
      items: [
        { text: 'Authentication', link: `${base}/auth` },
        { text: 'Sessions', link: `${base}/session` },
        { text: 'API Keys & Tokens', link: `${base}/api-keys` },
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
        { text: 'Security Boundaries', link: `${base}/security-boundaries` },
        { text: 'Support Matrix', link: `${base}/support-matrix` },
        { text: 'Production Recipes', link: `${base}/production-recipes` },
        {
          text: 'Changelog',
          link: 'https://github.com/georgechitechi/local-lite/blob/main/CHANGELOG.md',
        },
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
    title: 'Local Lite',
    description:
      'Never let a lost connection break a promise. Offline-first SQLite sync for React Native, Expo, Web, and Node.js.',
    head: [['link', { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }]],
    cleanUrls: true,
    ignoreDeadLinks: false,

    themeConfig: {
      logo: '/favicon.svg',
      outline: false,
      search: {
        provider: 'local',
      },
      nav: [
        { text: 'Docs', link: '/4.x/' },
        { text: 'Server', link: '/4.x/local-lite-server' },
        { text: 'API', link: '/4.x/client-api' },
        {
          text: '4.x (Latest)',
          items: [
            { text: 'dev (Next)', link: '/dev/' },
            { text: '4.x (Latest)', link: '/4.x/' },
            { text: '3.x', link: '/3.x/' },
          ],
        },
      ],
      sidebar: {
        '/4.x/': buildSidebar('/4.x'),
        '/dev/': buildSidebar('/dev'),
        '/3.x/': v3Sidebar,
      },
      socialLinks: [
        { icon: 'github', link: 'https://github.com/georgechitechi/local-lite' },
      ],
    },

    mermaid: {},
  }),
);
