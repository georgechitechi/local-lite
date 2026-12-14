<script setup lang="ts">
import { ref } from 'vue';

type TabKey = 'install' | 'code';
const activeTab = ref<TabKey>('install');
const copied = ref(false);

const CODE_SNIPPET = `import { defineSyncConfig, createSyncClient } from 'local-lite/config';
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

const INSTALL_SNIPPET = `# Core client SDK
npm install local-lite

# Optional standalone self-hosted sync server
npx local-lite-server init my-backend
cd my-backend && npm install && npm run start`;

async function copyActive() {
  const text = activeTab.value === 'code' ? CODE_SNIPPET : INSTALL_SNIPPET;
  try {
    await navigator.clipboard.writeText(text);
    copied.value = true;
    setTimeout(() => {
      copied.value = false;
    }, 1600);
  } catch {
    copied.value = false;
  }
}
</script>

<template>
  <div class="ll-hero-code">
    <div class="ll-hero-code-bar">
      <div class="ll-hero-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'install'"
          :class="['ll-hero-tab', { active: activeTab === 'install' }]"
          @click="activeTab = 'install'"
        >
          Install
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'code'"
          :class="['ll-hero-tab', { active: activeTab === 'code' }]"
          @click="activeTab = 'code'"
        >
          sync.tsx
        </button>
      </div>
      <button type="button" class="ll-hero-copy" @click="copyActive">
        {{ copied ? 'Copied' : 'Copy' }}
      </button>
    </div>

    <pre v-if="activeTab === 'code'" class="ll-hero-pre"><code><span class="tok-kw">import</span> { defineSyncConfig, createSyncClient } <span class="tok-kw">from</span> <span class="tok-str">'local-lite/config'</span>;
<span class="tok-kw">import</span> { useLiveQuery, useSyncStatus } <span class="tok-kw">from</span> <span class="tok-str">'local-lite/react'</span>;
<span class="tok-kw">import</span> { DatabaseSync } <span class="tok-kw">from</span> <span class="tok-str">'node:sqlite'</span>;

<span class="tok-kw">const</span> client = <span class="tok-kw">await</span> <span class="tok-fn">createSyncClient</span>(
  <span class="tok-fn">defineSyncConfig</span>({
    database: <span class="tok-kw">new</span> <span class="tok-fn">DatabaseSync</span>(<span class="tok-str">'app.db'</span>),
    tables: [<span class="tok-str">'todos'</span>],
    server: {
      url: <span class="tok-str">'https://sync.example.com'</span>,
      token: process.env.SYNC_TOKEN!,
    },
  }),
);

<span class="tok-cmt">// Instant 0ms local read + atomic transactional outbox write</span>
<span class="tok-kw">const</span> { data: todos } = <span class="tok-fn">useLiveQuery</span>(client, <span class="tok-str">'todos'</span>, {
  orderBy: <span class="tok-str">'updated_at'</span>,
  order: <span class="tok-str">'desc'</span>,
});
<span class="tok-kw">const</span> { pendingCount, isOnline } = <span class="tok-fn">useSyncStatus</span>(client);</code></pre>

    <pre v-else class="ll-hero-pre"><code><span class="tok-cmt"># Core client SDK</span>
npm install local-lite

<span class="tok-cmt"># Optional standalone self-hosted sync server</span>
npx local-lite-server init my-backend
cd my-backend &amp;&amp; npm install &amp;&amp; npm run start</code></pre>
  </div>
</template>

<style scoped>
.ll-hero-code {
  width: 100%;
  max-width: 560px;
  border-radius: 14px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-code-block-bg);
  overflow: hidden;
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.24);
  text-align: left;
}

.ll-hero-code-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.45rem 0.75rem;
  border-bottom: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}

.ll-hero-tabs {
  display: flex;
  gap: 0.25rem;
}

.ll-hero-tab {
  font-family: var(--vp-font-family-mono);
  font-size: 0.78rem;
  font-weight: 600;
  padding: 0.3rem 0.65rem;
  border-radius: 6px;
  color: var(--vp-c-text-2);
  background: transparent;
  border: none;
  cursor: pointer;
  transition: color 140ms ease, background-color 140ms ease;
}

.ll-hero-tab:hover {
  color: var(--vp-c-text-1);
}

.ll-hero-tab.active {
  color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}

.ll-hero-copy {
  font-size: 0.74rem;
  font-weight: 600;
  padding: 0.24rem 0.6rem;
  border-radius: 6px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  color: var(--vp-c-text-2);
  cursor: pointer;
  transition: border-color 140ms ease, color 140ms ease;
}

.ll-hero-copy:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.ll-hero-pre {
  margin: 0;
  padding: 1.05rem 1.2rem;
  overflow-x: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 0.8rem;
  line-height: 1.62;
  color: var(--vp-c-text-1);
}

.tok-kw {
  color: #c084fc;
}

.tok-str {
  color: #38bdf8;
}

.tok-fn {
  color: #60a5fa;
}

.tok-cmt {
  color: var(--vp-c-text-3);
}

:root:not(.dark) .tok-kw {
  color: #7c3aed;
}

:root:not(.dark) .tok-str {
  color: #0284c7;
}

:root:not(.dark) .tok-fn {
  color: #2563eb;
}
</style>
