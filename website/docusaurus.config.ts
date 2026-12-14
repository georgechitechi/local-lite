import { themes as prismThemes } from 'prism-react-renderer';
import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';

const config: Config = {
  title: 'Local Lite',
  tagline: 'Never let a lost connection break a promise.',
  favicon: 'img/favicon.svg',

  url: 'https://georgechitechi.github.io',
  baseUrl: '/local-lite/',

  organizationName: 'georgechitechi',
  projectName: 'local-lite',
  trailingSlash: false,

  onBrokenLinks: 'throw',

  clientModules: ['./src/clientModules/d3TransitionPatch.ts'],

  markdown: {
    format: 'detect',
    mermaid: true,
    hooks: {
      onBrokenMarkdownLinks: 'throw',
    },
  },

  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  presets: [
    [
      'classic',
      {
        docs: {
          path: 'docs',
          routeBasePath: '/',
          sidebarPath: './sidebars.ts',
          editUrl: 'https://github.com/georgechitechi/local-lite/tree/main/website/',
          lastVersion: '4.x',
          versions: {
            current: {
              label: 'dev (Next)',
              path: 'dev',
              banner: 'unreleased',
            },
            '4.x': {
              label: '4.x (Latest)',
              path: '4.x',
              banner: 'none',
            },
            '3.x': {
              label: '3.x',
              path: '3.x',
              banner: 'unmaintained',
            },
          },
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  themes: [
    '@docusaurus/theme-mermaid',
    [
      '@easyops-cn/docusaurus-search-local',
      {
        hashed: true,
        indexDocs: true,
        indexBlog: false,
        docsRouteBasePath: '/',
      },
    ],
  ],

  themeConfig: {
    colorMode: {
      defaultMode: 'dark',
      respectPrefersColorScheme: false,
    },
    docs: {
      sidebar: {
        hideable: true,
        autoCollapseCategories: true,
      },
    },
    mermaid: {
      theme: {
        light: 'neutral',
        dark: 'dark',
      },
    },
    navbar: {
      title: 'Local Lite',
      logo: {
        alt: 'Local Lite Logo',
        src: 'img/favicon.svg',
      },
      items: [
        {
          type: 'docSidebar',
          sidebarId: 'docsSidebar',
          position: 'left',
          label: 'Docs',
        },
        {
          type: 'doc',
          docId: 'local-lite-server',
          position: 'left',
          label: 'Server',
        },
        {
          type: 'doc',
          docId: 'client-api',
          position: 'left',
          label: 'API',
        },
        {
          type: 'docsVersionDropdown',
          position: 'right',
          dropdownActiveClassDisabled: true,
        },
        {
          href: 'https://github.com/georgechitechi/local-lite',
          label: 'GitHub',
          position: 'right',
        },
      ],
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
      additionalLanguages: ['bash', 'json', 'sql', 'tsx', 'jsx', 'yaml', 'diff'],
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
