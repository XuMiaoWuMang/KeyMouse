<script lang="ts">
  import { desktop } from './desktop';
  import WindowControls from './WindowControls.svelte';

  export let section: string;
  export let fileLabel: string | null = null;
  export let dirty = false;
  export let path: string | null = null;
</script>

<header class="topbar" class:frameless={desktop} data-tauri-drag-region={desktop ? 'deep' : undefined}>
  <div class="identity">
    <span class="product">KeyMouse</span><span class="divider" aria-hidden="true">/</span>
    <div class="doc">
      <div class="title"><span class="name" title={fileLabel || section}>{fileLabel || section}</span>
        {#if dirty}<span class="unsaved" title="此流程有未保存的修改">未保存</span>{/if}
      </div>
      {#if path}<span class="path" title={path} data-tauri-drag-region="false">{path}</span>{/if}
    </div>
  </div>
  <div class="tools" data-tauri-drag-region="false"><slot /></div>
  {#if desktop}<WindowControls on:error />{/if}
</header>

<style>
  .topbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: var(--kp-titlebar-height); padding: 0 clamp(14px, 2vw, 28px); background: var(--kp-card); border-bottom: 1px solid var(--kp-rule); }
  .identity, .title, .tools { display: flex; align-items: center; gap: 9px; min-width: 0; }
  .topbar.frameless { padding-block: 0; padding-right: 0; }
  .identity { flex: 1; gap: 14px; }
  .product { color: var(--kp-ink); font: 700 19px/1.25 var(--kp-font); letter-spacing: -.035em; }
  .divider { color: var(--kp-rule-strong); font: 300 20px/1 var(--kp-font); }
  .doc { display: grid; min-width: 0; }
  .name, .path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name { font-weight: 600; }
  .path { font: 11px/1.5 var(--kp-font-mono); color: var(--kp-ink3); user-select: text; }
  .unsaved { flex: none; color: var(--kp-signal); font-size: 11px; }
  .unsaved::before { content: ''; display: inline-block; width: 5px; height: 5px; margin: 0 4px 2px 0; border-radius: 50%; background: currentColor; }
  .tools { flex: none; gap: 6px; }
  .tools:empty { display: none; }
  @media (max-width: 850px) { .identity { gap: 9px; } }
  @media (max-width: 600px) {
    .topbar { flex-wrap: wrap; gap: 7px; padding: 8px 12px; }
    .identity { flex: 1 0 100%; } .product { font-size: 16px; }
    .frameless { row-gap: 0; } .frameless .identity { flex: 1; }
    .frameless .tools { order: 1; flex-basis: 100%; padding-bottom: 7px; }
  }
</style>
