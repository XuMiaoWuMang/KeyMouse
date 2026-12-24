<script lang="ts">
  import brandIcon from '../assets/keymouse.svg';
  import Icon from './Icon.svelte';
  import type { IconName } from './icon';
  export let view: 'flow' | 'settings';
  export let executing = false;
  export let onhome: () => void;
  export let onnavigate: (target: typeof view) => void;
  const pages: { target: 'flow'; label: string; icon: IconName }[] = [
    { target: 'flow', label: '流程', icon: 'graph' },
  ];
</script>

<nav class="rail" aria-label="主导航">
  <button class="brand" aria-label="流程工作台" title="流程工作台" disabled={executing} on:click={onhome}>
    <img src={brandIcon} width="30" height="30" alt="" draggable="false" />
  </button>
  <div class="pages">
    {#each pages as page}
      <button class="item" aria-current={view === page.target ? 'page' : undefined}
        aria-label={view === 'flow' ? page.label : '返回流程'}
        title={view === 'flow' ? page.label : '返回流程'}
        on:click={() => onnavigate(page.target)}>
        <Icon name={page.icon} size={20} /><span>{page.label}</span>
      </button>
    {/each}
  </div>
  <button class="item settings" aria-current={view === 'settings' ? 'page' : undefined}
    title="设置（Ctrl+,）" on:click={() => onnavigate('settings')}><Icon name="settings" size={20} /><span>设置</span></button>
</nav>

<style>
  .rail { display: flex; flex-direction: column; align-items: center; gap: 15px; min-height: 0; padding: 0 7px 12px; background: var(--kp-rail); color: var(--kp-rail-ink); }
  .brand { flex: none; width: 100%; height: var(--kp-titlebar-height); display: grid; place-items: center; border-bottom: 1px solid #39505a; }
  .pages { display: flex; flex-direction: column; gap: 7px; width: 100%; }
  .item { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; width: 100%; min-height: 55px; border-radius: 7px; font-size: 11px; font-weight: 550; }
  .item:not(:disabled):hover { background: #213d49; color: #fff; }
  .item[aria-current] { background: var(--kp-rail-active); color: var(--kp-trace); }
  .item[aria-current]::before { content: ''; position: absolute; left: -7px; height: 22px; width: 3px; border-radius: 0 2px 2px 0; background: var(--kp-trace); }
  .settings { margin-top: auto; }
  button:focus-visible { outline-color: var(--kp-trace); outline-offset: -2px; }
  button:disabled:not([aria-current]) { opacity: .5; }
  @media (max-width: 600px) {
    .rail { flex-direction: row; gap: 8px; padding: 0 8px; height: 44px; }
    .brand { width: 40px; height: 32px; border: 0; }
    .brand img { width: 23px; height: 23px; }
    .pages { flex-direction: row; width: auto; gap: 2px; }
    .item { flex-direction: row; width: auto; min-height: 32px; padding: 0 8px; font-size: 12px; }
    .item :global(svg) { width: 16px; }
    .item[aria-current]::before { inset: auto 9px -6px; width: auto; height: 2px; }
    .settings { margin: 0 0 0 auto; }
  }
</style>
