<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import Icon from './Icon.svelte';

  const win = getCurrentWindow();
  const dispatch = createEventDispatcher<{ error: string }>();
  const report = (error: unknown) => dispatch('error', `窗口操作失败：${String(error)}`);
  let maximized = false;
  let lastRead = 0;
  $: sizeLabel = maximized ? '还原窗口' : '最大化窗口';

  async function syncMaximized() {
    const read = ++lastRead;
    const value = await win.isMaximized();
    if (read === lastRead) maximized = value;
  }

  onMount(() => {
    // 双击标题栏或用系统快捷键调整窗口时，也要换成正确的图标。
    const listener = win.onResized(() => void syncMaximized().catch(report));
    void listener.then(syncMaximized).catch(report);
    return () => { void listener.then(stop => stop()).catch(report); };
  });
</script>

<div class="caption" role="group" aria-label="窗口控制" data-tauri-drag-region="false">
  <button type="button" title="最小化窗口" aria-label="最小化窗口" on:click={() => win.minimize().catch(report)}>
    <Icon name="winMinimize" size={20} />
  </button>
  <button type="button" title={sizeLabel} aria-label={sizeLabel} on:click={() => win.toggleMaximize().then(syncMaximized).catch(report)}>
    <Icon name={maximized ? 'winRestore' : 'winMaximize'} size={20} />
  </button>
  <!-- 和 Alt+F4 共用主窗的关闭选择与未保存确认。 -->
  <button type="button" class="close" title="关闭窗口（Alt+F4）" aria-label="关闭窗口" on:click={() => win.close().catch(report)}>
    <Icon name="close" size={20} />
  </button>
</div>

<style>
  .caption { --size: clamp(36px, 3.4vw, 46px); flex: none; display: flex; align-items: center; }
  .caption::before { content: ''; align-self: center; width: 1px; height: 18px; margin-right: 4px; background: var(--kp-rule); }
  button { display: grid; place-items: center; width: var(--size); height: var(--size); color: var(--kp-ink2); }
  button:hover { color: var(--kp-ink); background: var(--kp-card-2); }
  button:active { background: var(--kp-selected); }
  .close:hover, .close:active { color: var(--kp-card); background: var(--kp-critical); }
  button:focus-visible { outline-offset: -3px; }
</style>
