import { ssrRenderAttrs } from "vue/server-renderer";
import { useSSRContext } from "vue";
import { _ as _export_sfc } from "./plugin-vue_export-helper.1tPrXgE0.js";
const __pageData = JSON.parse('{"title":"🏛️ Architecture & Concepts","description":"","frontmatter":{},"headers":[],"relativePath":"3.x/architecture.md","filePath":"3.x/architecture.md"}');
const _sfc_main = { name: "3.x/architecture.md" };
function _sfc_ssrRender(_ctx, _push, _parent, _attrs, $props, $setup, $data, $options) {
  _push(`<div${ssrRenderAttrs(_attrs)}><h1 id="🏛️-architecture-concepts" tabindex="-1">🏛️ Architecture &amp; Concepts <a class="header-anchor" href="#🏛️-architecture-concepts" aria-label="Permalink to &quot;🏛️ Architecture &amp; Concepts&quot;">​</a></h1><p><code>local-lite</code> is designed around the <strong>Transactional Outbox Pattern</strong>, a proven distributed systems architecture adapted for client applications.</p><hr><h2 id="the-system-architecture" tabindex="-1">The System Architecture <a class="header-anchor" href="#the-system-architecture" aria-label="Permalink to &quot;The System Architecture&quot;">​</a></h2><div class="language- vp-adaptive-theme"><button title="Copy Code" class="copy"></button><span class="lang"></span><pre class="shiki shiki-themes github-light github-dark vp-code" tabindex="0"><code><span class="line"><span>┌─────────────────────────────────────────────────────────────┐</span></span>
<span class="line"><span>│                       React / React Native UI               │</span></span>
<span class="line"><span>│                                                             │</span></span>
<span class="line"><span>│   useLiveQuery()                            useSyncStatus() │</span></span>
<span class="line"><span>└────────▲──────────────────────────────────────────▲─────────┘</span></span>
<span class="line"><span>         │ (Events: change:table)                   │ (Events: sync:status)</span></span>
<span class="line"><span>┌────────┴──────────────────────────────────────────┴─────────┐</span></span>
<span class="line"><span>│                      EventEmitter                           │</span></span>
<span class="line"><span>└────────▲──────────────────────────────────────────▲─────────┘</span></span>
<span class="line"><span>         │ (Emit)                                   │ (Emit)</span></span>
<span class="line"><span>┌────────┴──────────────────────────────────────────┴─────────┐</span></span>
<span class="line"><span>│                    LocalFirstClient                         │</span></span>
<span class="line"><span>│                                                             │</span></span>
<span class="line"><span>│   insert() / update() / delete() / mutate()                 │</span></span>
<span class="line"><span>└────────┬──────────────────────────────────────────┬─────────┘</span></span>
<span class="line"><span>         │ (Atomic Transaction)                     │ (Wakeup)</span></span>
<span class="line"><span>         ▼                                          ▼</span></span>
<span class="line"><span>┌─────────────────────────┐            ┌──────────────────────┐</span></span>
<span class="line"><span>│   Local SQLite Engine   │            │      SyncWorker      │</span></span>
<span class="line"><span>│                         │            │                      │</span></span>
<span class="line"><span>│ ┌─────────────────────┐ │            │ 1. Push Outbox items │</span></span>
<span class="line"><span>│ │ User Table (todos)  │ │            │ 2. Fetch remote logs │</span></span>
<span class="line"><span>│ ├─────────────────────┤ │            │ 3. Resolve conflicts │</span></span>
<span class="line"><span>│ │ sync_outbox (queue) │◄┼────────────┤ 4. Update Meta Store │</span></span>
<span class="line"><span>│ ├─────────────────────┤ │            └──────────┬───────────┘</span></span>
<span class="line"><span>│ │ sync_meta   (state) │ │                       │</span></span>
<span class="line"><span>│ └─────────────────────┘ │                       │</span></span>
<span class="line"><span>└─────────────────────────┘                       ▼</span></span>
<span class="line"><span>                                       ┌──────────────────────┐</span></span>
<span class="line"><span>                                       │    Remote Adapter    │</span></span>
<span class="line"><span>                                       │  (Supabase / Convex) │</span></span>
<span class="line"><span>                                       └──────────────────────┘</span></span></code></pre></div><hr><h2 id="_1-atomic-dual-write-the-transactional-outbox" tabindex="-1">1. Atomic Dual-Write (The Transactional Outbox) <a class="header-anchor" href="#_1-atomic-dual-write-the-transactional-outbox" aria-label="Permalink to &quot;1. Atomic Dual-Write (The Transactional Outbox)&quot;">​</a></h2><p>In standard apps, if an API call fails after a state update, or if the user closes the app mid-flight, local state and remote state become desynchronized.</p><p><code>local-lite</code> solves this by executing a single SQLite atomic transaction whenever <code>client.mutate()</code> is called:</p><ol><li><strong>User Table Update:</strong> Writes the record to the table (e.g. <code>INSERT INTO todos ...</code>).</li><li><strong>Outbox Entry:</strong> Simultaneously appends a log to the internal <code>sync_outbox</code> table: <ul><li><code>id</code>: Unique mutation UUID</li><li><code>tableName</code>: Table modified</li><li><code>rowId</code>: Primary key affected</li><li><code>operation</code>: <code>&#39;INSERT&#39;</code>, <code>&#39;UPDATE&#39;</code>, or <code>&#39;DELETE&#39;</code></li><li><code>payload</code>: JSON data</li><li><code>timestamp</code>: Mutation timestamp</li></ul></li></ol><p>Because both operations occur inside the same SQLite transaction:</p><ul><li>If the app crashes or the battery dies, both commit or both roll back together.</li><li>Pending mutations remain safely in SQLite until successfully acknowledged by the server.</li></ul><hr><h2 id="_2-the-syncworker-pipeline" tabindex="-1">2. The SyncWorker Pipeline <a class="header-anchor" href="#_2-the-syncworker-pipeline" aria-label="Permalink to &quot;2. The SyncWorker Pipeline&quot;">​</a></h2><p>The <code>SyncWorker</code> is a background coordination engine that executes two main loops:</p><h3 id="push-loop" tabindex="-1">Push Loop <a class="header-anchor" href="#push-loop" aria-label="Permalink to &quot;Push Loop&quot;">​</a></h3><ol><li>Reads pending records from <code>sync_outbox</code> sorted by timestamp.</li><li>Formats mutations into a batch.</li><li>Invokes <code>remoteAdapter.pushChanges(batch)</code>.</li><li>Upon successful server acknowledgment, deletes the processed records from <code>sync_outbox</code>.</li><li>If the server fails or returns a network error, applies exponential backoff and leaves the outbox untouched.</li></ol><h3 id="pull-loop" tabindex="-1">Pull Loop <a class="header-anchor" href="#pull-loop" aria-label="Permalink to &quot;Pull Loop&quot;">​</a></h3><ol><li>Reads the latest sync watermark timestamp from the internal <code>sync_meta</code> table.</li><li>Calls <code>remoteAdapter.fetchChanges(tables, sinceTimestamp)</code>.</li><li>For each delta received from the server: <ul><li>Evaluates the configured <strong>ConflictResolver</strong>.</li><li>If the server change wins, writes the delta into local SQLite.</li></ul></li><li>Updates the high-watermark timestamp in <code>sync_meta</code>.</li><li>Emits table change events to re-render any active <code>useLiveQuery()</code> components.</li></ol><hr><h2 id="_3-infinite-loop-prevention" tabindex="-1">3. Infinite-Loop Prevention <a class="header-anchor" href="#_3-infinite-loop-prevention" aria-label="Permalink to &quot;3. Infinite-Loop Prevention&quot;">​</a></h2><p>A common bug in bidirectional sync engines is &quot;mutation echo&quot;: <code>Remote pull -&gt; Writes to local DB -&gt; Outbox mistakenly thinks user created a new record -&gt; Pushes back to remote</code>.</p><p><code>local-lite</code> avoids this entirely:</p><ul><li><strong>Direct internal writes:</strong> When <code>SyncWorker</code> applies incoming deltas, it bypasses the <code>client.mutate()</code> outbox pathway and executes direct SQLite SQL updates.</li><li><strong>Event firing:</strong> It triggers <code>events.emit(&#39;change:tableName&#39;)</code> so your UI updates reactively, without appending any records to <code>sync_outbox</code>.</li></ul><hr><h2 id="_4-offline-resilience-network-awareness" tabindex="-1">4. Offline Resilience &amp; Network Awareness <a class="header-anchor" href="#_4-offline-resilience-network-awareness" aria-label="Permalink to &quot;4. Offline Resilience &amp; Network Awareness&quot;">​</a></h2><ul><li><code>local-lite</code> ships with a network listener (<code>DefaultNetworkStatusProvider</code> or <code>@react-native-community/netinfo</code>).</li><li>When offline: <ul><li>Local queries and mutations execute with <strong>0ms latency</strong>.</li><li>Periodic network calls are paused to conserve battery and CPU.</li></ul></li><li>When connectivity restores: <ul><li>The network listener detects the change and triggers an <strong>immediate outbox flush</strong>.</li></ul></li></ul></div>`);
}
const _sfc_setup = _sfc_main.setup;
_sfc_main.setup = (props, ctx) => {
  const ssrContext = useSSRContext();
  (ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("3.x/architecture.md");
  return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
const architecture = /* @__PURE__ */ _export_sfc(_sfc_main, [["ssrRender", _sfc_ssrRender]]);
export {
  __pageData,
  architecture as default
};
