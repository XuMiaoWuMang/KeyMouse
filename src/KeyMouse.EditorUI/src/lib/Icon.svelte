<script lang="ts">
  import type { IconName } from './icon';


  export let name: IconName;
  /** 边长（px）。默认 16，设置页的小标题用 14，报头用 18。 */
  export let size = 16;
</script>

<svg
  class="icon"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.5"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false"
>
  {#if name === 'settings'}
    <circle cx="12" cy="12" r="3" />
    <path d="M9.5 3h5l.6 2.5 1.4.8 2.5-.7 2.5 4.3-1.9 1.8v1.6l1.9 1.8-2.5 4.3-2.5-.7-1.4.8-.6 2.5h-5l-.6-2.5-1.4-.8-2.5.7L2.5 15l1.9-1.8v-1.6L2.5 9.8 5 5.5l2.5.7 1.4-.8z" />
  {:else if name === 'flow'}
    <path d="M5 5h5M5 12h9M5 19h5" />
    <circle cx="17.5" cy="5" r="1.6" />
    <circle cx="17.5" cy="19" r="1.6" />
    <circle cx="19" cy="12" r="1.6" />
  {:else if name === 'play'}
    <path d="M8 5.5v13l10-6.5-10-6.5Z" />
  {:else if name === 'record'}
    <circle cx="12" cy="12" r="6.5" />
    <circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" />
  {:else if name === 'bulb'}
    <path d="M9 17h6M10 20h4" />
    <path d="M12 3.5a5.5 5.5 0 0 0-3.2 9.9c.5.4.7 1 .7 1.6h5c0-.6.2-1.2.7-1.6A5.5 5.5 0 0 0 12 3.5Z" />
  {:else if name === 'folder'}
    <path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l1.8 2H19a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 19 18H5a1.5 1.5 0 0 1-1.5-1.5v-9Z" />
  {:else if name === 'wrench'}
    <path d="M14.5 6a3.5 3.5 0 0 0 4.4 4.4L9.6 20.1a2.1 2.1 0 0 1-3-3L16.8 6.9" />
    <path d="M6.4 17.7h.01" />
  {:else if name === 'keyboard'}
    <rect x="2.8" y="7" width="18.4" height="10" rx="1.6" />
    <path d="M6.5 11h.01M9.8 11h.01M13.1 11h.01M16.4 11h.01M8 14.3h8" />
  {:else if name === 'info'}
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5.5M12 8h.01" />
  {:else if name === 'check'}
    <path d="M5 12.8 9.4 17 19 7.4" />
  {:else if name === 'close'}
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  {:else if name === 'winMinimize'}
    <path d="M5.5 14.5h13" />
  {:else if name === 'winMaximize'}
    <rect x="6" y="6" width="12" height="12" rx="1" />
  {:else if name === 'winRestore'}
    <rect x="5" y="9" width="10" height="10" rx="1" /><path d="M9 7V5h10v10h-2" />
  {:else if name === 'copy'}
    <rect x="9" y="9" width="11" height="11" rx="1.6" />
    <path d="M15 9V6.6A1.6 1.6 0 0 0 13.4 5H6.6A1.6 1.6 0 0 0 5 6.6v6.8A1.6 1.6 0 0 0 6.6 15H9" />
  {:else if name === 'theme'}
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 3.5v17" />
    <path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" fill-opacity="0.18" stroke="none" />
  {:else if name === 'pulse'}
    <path d="M3 12.5h4l2-4.5 3 9 2.2-4.5H21" />
  {:else if name === 'graph'}
    <rect x="3" y="3" width="6" height="6" rx="1.4"/><rect x="15" y="15" width="6" height="6" rx="1.4"/><path d="M6 9v6a3 3 0 0 0 3 3h6M9 6h7a2 2 0 0 1 2 2v3"/>
  {:else if name === 'crosshair'}
    <circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="1.6"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/>
  {:else if name === 'plus'}<path d="M12 5v14M5 12h14"/>
  {:else if name === 'file'}<path d="M5 3h9l5 5v13H5zM14 3v6h5"/>
  {:else if name === 'save' || name === 'saveAs'}
    <path d="M19.5 10V7l-4-4H4v18h7M8 3v6h7V3m-7 18v-7h4"/>
    {#if name === 'save'}<path d="M12 14h4v7h-4m4 0h3.5V10"/>{:else}<path d="m13 18 5-5 2 2-5 5-3 1z"/>{/if}
  {:else if name === 'undo'}<path d="m9 5-6 6 6 5m-5-5h8c5 0 8 3 8 8"/>
  {:else if name === 'redo'}<path d="m15 5 6 6-6 5m5-5h-8c-5 0-8 3-8 8"/>
  {:else if name === 'chevron'}<path d="m6 9 6 6 6-6"/>
  {:else if name === 'more'}<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></g>
  {:else if name === 'arrow'}<path d="M4 12h15m-6-6 6 6-6 6"/>
  {:else if name === 'terminal'}<rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/><path d="m6.5 9 3 3-3 3m6.5 0h4"/>
  {:else if name === 'history'}<path d="M3 6v5h5M3.5 10a8.5 8.5 0 1 1 1.3 7M12 7v5l3 2"/>
  {:else if name === 'test'}<path d="M4.5 3.5h10l4 4v4m-4-8v5h4m-8 12h-6v-17m7 12.5 3 3 6-7"/>
  {:else if name === 'scan'}<path d="M3 9V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5m5-6h8m-4 0v7m-3 0h6"/>
  {:else if name === 'layout'}<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18m-11 0v11"/>
  {/if}
</svg>

<style>
  .icon {
    display: block;
    flex: none;
  }
</style>
