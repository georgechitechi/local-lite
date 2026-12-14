import { ssrRenderAttrs } from "vue/server-renderer";
import { useSSRContext } from "vue";
import { _ as _export_sfc } from "./plugin-vue_export-helper.1tPrXgE0.js";
const __pageData = JSON.parse('{"title":"","description":"","frontmatter":{"layout":"home","hero":{"name":"Local Lite","text":"Never let a lost connection break a promise.","tagline":"Instant 0ms local SQLite reads, atomic transactional outbox writes, O(1) reactive hooks, and an optional self-hosted sync server.","actions":[{"theme":"brand","text":"Get Started","link":"/4.x/getting-started"},{"theme":"alt","text":"Self-Hosted Server","link":"/4.x/server/"},{"theme":"alt","text":"Browse Docs","link":"/4.x/"}]},"features":[{"title":"Transactional Outbox Sync","details":"User table writes and sync_outbox entries commit inside one atomic SQLite transaction with echo-loop prevention.","link":"/4.x/architecture"},{"title":"Fine-Grained O(1) Reactivity","details":"useLiveQuery, useLiveRow, and scalar useLiveField hooks reconcile smoothly with structural sharing.","link":"/4.x/api/react-hooks"},{"title":"Self-Hosted local-lite-server","details":"Node.js 24+ sync & command engine for SQLite, MySQL, and Postgres with RLS lenses, snapshots, SSE, and WebSockets.","link":"/4.x/server/"},{"title":"Multi-Platform SQLite","details":"Adapters for Expo SQLite, built-in Node 24 node:sqlite, Better-SQLite3, OP-SQLite, LibSQL, and SQLite WASM.","link":"/4.x/api/adapters-local"},{"title":"Auth, Search, Blobs & Actions","details":"Offline FTS5 search, PKCE OAuth & local SQLite auth, blob drivers, action queues, and encrypted backups.","link":"/4.x/api/client"},{"title":"Production Guarantees","details":"3-way field merge, LWW convergence healing, 470+ automated tests, and on-disk WAL benchmarks.","link":"/4.x/sync-guarantees"}]},"headers":[],"relativePath":"index.md","filePath":"index.md"}');
const _sfc_main = { name: "index.md" };
function _sfc_ssrRender(_ctx, _push, _parent, _attrs, $props, $setup, $data, $options) {
  _push(`<div${ssrRenderAttrs(_attrs)}></div>`);
}
const _sfc_setup = _sfc_main.setup;
_sfc_main.setup = (props, ctx) => {
  const ssrContext = useSSRContext();
  (ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("index.md");
  return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
const index = /* @__PURE__ */ _export_sfc(_sfc_main, [["ssrRender", _sfc_ssrRender]]);
export {
  __pageData,
  index as default
};
