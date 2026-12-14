import React, { useState } from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import CodeBlock from '@theme/CodeBlock';
import { CardGrid, DocCard } from '../components/DocCards';
import styles from './index.module.css';

const QUICKSTART_SNIPPET = `import { defineSyncConfig, createSyncClient } from 'local-lite/config';
import { useLiveQuery, useSyncStatus } from 'local-lite/react';
import { DatabaseSync } from 'node:sqlite';

const client = await createSyncClient(
  defineSyncConfig({
    database: new DatabaseSync('app.db'),
    tables: ['todos'],
    server: {
      url: 'https://sync.example.com',
      token: process.env.SYNC_TOKEN!,
    },
  }),
);

// Instant 0ms local read + atomic transactional outbox write
const { data: todos } = useLiveQuery(client, 'todos', {
  orderBy: 'updated_at',
  order: 'desc',
});
const { pendingCount, isOnline } = useSyncStatus(client);`;

const METRICS = [
  {
    value: '0ms',
    label: 'Local SQLite Reads',
    detail: 'Queries execute locally without network round-trips',
  },
  {
    value: '1',
    label: 'Runtime Dependency',
    detail: 'Ships with only @noble/hashes; peer drivers stay optional',
  },
  {
    value: '470+',
    label: 'Automated Tests',
    detail: 'Unit, adapter, security, and 3-device chaos invariants',
  },
  {
    value: '~84%',
    label: 'Wire Compression',
    detail: 'Zero-dependency gzip sync payloads over HTTPS',
  },
];

const LOCAL_ENGINES = [
  'Expo SQLite',
  'Node 24 node:sqlite',
  'Better-SQLite3',
  'OP-SQLite',
  'LibSQL / Turso',
  'SQLite WASM',
  'sql.js',
];

const REMOTE_BACKENDS = [
  'local-lite-server',
  'Supabase',
  'Convex',
  'Firebase Firestore',
  'PostgreSQL',
  'Local-Only',
];

export default function Home(): React.JSX.Element {
  const [copied, setCopied] = useState(false);

  const handleCopyInstall = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText('npm install local-lite');
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Layout
      title="Local-First SQLite Sync Engine"
      description="Never let a lost connection break a promise. Offline-first SQLite sync for React Native, Expo, Web, and Node.js."
    >
      <main className={styles.page}>
        <section className={styles.heroSection}>
          <div className={styles.heroGlow} aria-hidden="true" />
          <div className="container">
            <div className={styles.heroGrid}>
              <div className={styles.heroCopy}>
                <span className={styles.pill}>
                  v4.1 · Local-First SQLite Sync Engine
                </span>
                <h1 className={styles.heroTitle}>
                  Never let a lost connection break a promise.
                </h1>
                <p className={styles.heroSubtitle}>
                  Instant local SQLite reads, atomic transactional outbox
                  writes, O(1) reactive hooks, and an optional self-hosted sync
                  &amp; command server for Expo, React Native, Web, and Node.js.
                </p>

                <div className={styles.installRow}>
                  <button
                    type="button"
                    className={styles.installPill}
                    onClick={handleCopyInstall}
                    aria-label="Copy npm install command"
                  >
                    <span className={styles.installPrompt}>$</span>
                    <code>npm install local-lite</code>
                    <span className={styles.copyBadge}>
                      {copied ? 'Copied!' : 'Copy'}
                    </span>
                  </button>
                </div>

                <div className={styles.ctaRow}>
                  <Link
                    className={styles.primaryCta}
                    to="/4.x/getting-started"
                  >
                    Get Started →
                  </Link>
                  <Link
                    className={styles.secondaryCta}
                    to="/4.x/local-lite-server"
                  >
                    Self-Hosted Server
                  </Link>
                  <Link className={styles.textCta} to="/4.x/">
                    Browse All Docs
                  </Link>
                </div>
              </div>

              <div className={styles.heroCode}>
                <div className={styles.codeHeader}>
                  <span className={styles.codeDots} aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                  <span className={styles.codeFilename}>sync.tsx</span>
                </div>
                <CodeBlock language="tsx">{QUICKSTART_SNIPPET}</CodeBlock>
              </div>
            </div>
          </div>
        </section>

        <section className={styles.metricsSection}>
          <div className="container">
            <div className={styles.metricsGrid}>
              {METRICS.map((item) => (
                <div key={item.label} className={styles.metricCard}>
                  <div className={styles.metricValue}>{item.value}</div>
                  <div className={styles.metricLabel}>{item.label}</div>
                  <p className={styles.metricDetail}>{item.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className={styles.section}>
          <div className="container">
            <div className={styles.sectionHeader}>
              <h2>Built for resilient local-first apps</h2>
              <p>
                Everything required to store locally, reactively render UI,
                synchronize offline queues, and self-host or connect to cloud
                backends without vendor lock-in.
              </p>
            </div>
            <CardGrid columns={3}>
              <DocCard
                title="Transactional Outbox Sync"
                badge="Core"
                description="User table mutations and sync_outbox entries commit atomically inside one SQLite transaction with echo-loop protection."
                to="/4.x/architecture"
              />
              <DocCard
                title="Fine-Grained O(1) Reactivity"
                badge="React / UI"
                description="Row and scalar field subscriptions with structural sharing so unchanged items keep exact references."
                to="/4.x/react-hooks"
              />
              <DocCard
                title="Self-Hosted local-lite-server"
                badge="v0.3"
                description="Full Node.js sync & command server for SQLite, MySQL, and PostgreSQL with RLS lenses, snapshots, SSE, and WebSockets."
                to="/4.x/local-lite-server"
              />
              <DocCard
                title="Multi-Platform SQLite"
                badge="6 Drivers"
                description="First-class adapters for Expo SQLite, Node 24 built-in node:sqlite, Better-SQLite3, OP-SQLite, LibSQL, and SQLite WASM."
                to="/4.x/adapters-local"
              />
              <DocCard
                title="Auth, Search, Storage & Actions"
                badge="Batteries"
                description="Offline FTS5 search, PKCE OAuth & local auth, blob storage drivers, action/email queues, and encrypted backups."
                to="/4.x/client-api"
              />
              <DocCard
                title="Production Guarantees"
                badge="Verified"
                description="Explicit durability boundaries, LWW and 3-way field merge resolution, chaos tests, and on-disk WAL benchmarks."
                to="/4.x/sync-guarantees"
              />
            </CardGrid>
          </div>
        </section>

        <section className={styles.ecosystemSection}>
          <div className="container">
            <div className={styles.ecosystemCard}>
              <div className={styles.ecosystemGroup}>
                <span className={styles.ecosystemLabel}>
                  Local SQLite Engines
                </span>
                <div className={styles.badgeList}>
                  {LOCAL_ENGINES.map((name) => (
                    <span key={name} className={styles.techBadge}>
                      {name}
                    </span>
                  ))}
                </div>
              </div>
              <div className={styles.ecosystemGroup}>
                <span className={styles.ecosystemLabel}>Sync Backends</span>
                <div className={styles.badgeList}>
                  {REMOTE_BACKENDS.map((name) => (
                    <span key={name} className={styles.techBadge}>
                      {name}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className={styles.bottomSection}>
          <div className="container">
            <div className={styles.bottomCta}>
              <div>
                <h2>Ready to build offline-first?</h2>
                <p>
                  Start in 5 minutes, review v4 migration notes, or inspect
                  on-disk WAL benchmarks.
                </p>
              </div>
              <div className={styles.bottomActions}>
                <Link className={styles.primaryCta} to="/4.x/">
                  Documentation Hub
                </Link>
                <Link className={styles.secondaryCta} to="/4.x/upgrade-guide">
                  Upgrade from v3
                </Link>
                <Link className={styles.secondaryCta} to="/4.x/benchmarks">
                  Benchmarks
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>
    </Layout>
  );
}
