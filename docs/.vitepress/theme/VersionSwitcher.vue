<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, withBase } from 'vitepress';

interface VersionOption {
  id: 'next' | '4.x' | '3.x';
  label: string;
  basePath: string;
}

const VERSIONS: VersionOption[] = [
  { id: 'next', label: 'Next', basePath: '/next/' },
  { id: '4.x', label: '4.x (Latest)', basePath: '/4.x/' },
  { id: '3.x', label: '3.x', basePath: '/3.x/' },
];

defineProps<{
  screenMenu?: boolean;
}>();

const route = useRoute();
const open = ref(false);
const rootEl = ref<HTMLElement | null>(null);

const normalizedPath = computed(() => {
  const base = withBase('/').replace(/\/$/, '');
  const p = route.path;
  return base && p.startsWith(base) ? p.slice(base.length) || '/' : p;
});

const currentVersion = computed<VersionOption>(() => {
  const p = normalizedPath.value;
  if (p === '/next' || p.startsWith('/next/')) return VERSIONS[0];
  if (p === '/3.x' || p.startsWith('/3.x/')) return VERSIONS[2];
  return VERSIONS[1];
});

function targetHref(target: VersionOption): string {
  const p = normalizedPath.value;
  // Preserve sub-route when switching between 4.x and next
  if (target.id !== '3.x') {
    if (p.startsWith('/4.x/')) {
      return withBase(`/${target.id}/${p.slice('/4.x/'.length)}`);
    }
    if (p.startsWith('/next/')) {
      return withBase(`/${target.id}/${p.slice('/next/'.length)}`);
    }
  }
  return withBase(target.basePath);
}

function handleDocumentClick(ev: MouseEvent) {
  if (rootEl.value && !rootEl.value.contains(ev.target as Node)) {
    open.value = false;
  }
}

onMounted(() => document.addEventListener('click', handleDocumentClick));
onBeforeUnmount(() => document.removeEventListener('click', handleDocumentClick));
</script>

<template>
  <div
    ref="rootEl"
    :class="['ll-ver-wrap', { 'is-screen': screenMenu }]"
    @keydown.escape="open = false"
  >
    <button
      type="button"
      class="ll-ver-trigger"
      :aria-expanded="open"
      aria-haspopup="menu"
      @click="open = !open"
    >
      <span>{{ currentVersion.label }}</span>
      <svg
        class="ll-ver-chevron"
        :class="{ rotated: open }"
        viewBox="0 0 24 24"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>

    <div v-if="open" class="ll-ver-menu" role="menu">
      <a
        v-for="ver in VERSIONS"
        :key="ver.id"
        role="menuitem"
        :href="targetHref(ver)"
        :class="['ll-ver-item', { active: ver.id === currentVersion.id }]"
        @click="open = false"
      >
        <span>{{ ver.label }}</span>
        <span v-if="ver.id === currentVersion.id" class="ll-ver-dot" aria-hidden="true" />
      </a>
    </div>
  </div>
</template>

<style scoped>
.ll-ver-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  margin-left: 8px;
}

.ll-ver-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
  font-size: 13px;
  font-weight: 600;
  line-height: 20px;
  cursor: pointer;
  transition: border-color 140ms ease, color 140ms ease;
}

.ll-ver-trigger:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.ll-ver-chevron {
  transition: transform 150ms ease;
  opacity: 0.75;
}

.ll-ver-chevron.rotated {
  transform: rotate(180deg);
}

.ll-ver-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  min-width: 150px;
  padding: 6px;
  border-radius: 10px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-elv);
  box-shadow: var(--vp-shadow-3);
  z-index: 60;
}

.ll-ver-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--vp-c-text-1) !important;
  text-decoration: none !important;
  transition: background-color 120ms ease, color 120ms ease;
}

.ll-ver-item:hover {
  background: var(--vp-c-default-soft);
  color: var(--vp-c-brand-1) !important;
}

.ll-ver-item.active {
  color: var(--vp-c-brand-1) !important;
  background: var(--vp-c-brand-soft);
  font-weight: 600;
}

.ll-ver-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--vp-c-brand-1);
}

/* Mobile full-screen nav drawer (VPNavScreen) */
.ll-ver-wrap.is-screen,
:global(.VPNavScreen) .ll-ver-wrap {
  display: block;
  width: 100%;
  margin-left: 0;
  border-bottom: 1px solid var(--vp-c-divider);
}

.ll-ver-wrap.is-screen .ll-ver-trigger,
:global(.VPNavScreen) .ll-ver-trigger {
  display: flex;
  width: 100%;
  justify-content: space-between;
  align-items: center;
  padding: 12px 0 11px;
  border: none;
  border-radius: 0;
  background: transparent;
  font-size: 14px;
  font-weight: 500;
  line-height: 24px;
  color: var(--vp-c-text-1);
}

.ll-ver-wrap.is-screen .ll-ver-menu,
:global(.VPNavScreen) .ll-ver-menu {
  position: static;
  width: 100%;
  min-width: 0;
  padding: 0 0 12px 12px;
  border: none;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.ll-ver-wrap.is-screen .ll-ver-item,
:global(.VPNavScreen) .ll-ver-item {
  padding: 7px 10px;
  font-size: 14px;
}
</style>
