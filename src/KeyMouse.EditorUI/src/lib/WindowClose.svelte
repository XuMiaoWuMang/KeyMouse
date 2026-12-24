<script lang="ts">
  import { onMount } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import CloseActionOptions from './CloseActionOptions.svelte';
  import { closePreferences, readClosePreferences, type CloseAction } from './windowClose';

  export let confirmDiscard: () => Promise<boolean>;
  let open = false;
  let busy = false;
  let action: CloseAction = 'tray';
  let remember = false;
  let error = '';

  function modal(node: HTMLDialogElement) {
    node.showModal();
    return { destroy: () => node.close() };
  }
  async function apply(keep: boolean) {
    if (action !== 'exit' || await confirmDiscard()) {
      await invoke('apply_window_close', { action, remember: keep });
      if (keep) closePreferences.set({ action, ask: false });
    }
    open = false; // 取消丢弃时直接回编辑器保存，也不记住这次选择。
  }
  function failed(e: unknown) { error = String(e); open = true; }
  async function request(quit: boolean) {
    if (busy || open) return;
    busy = true;
    error = '';
    remember = false;
    try {
      if (quit) action = 'exit'; // 托盘菜单明确要求退出，而不是再次隐藏。
      else {
        const preferences = await readClosePreferences();
        action = preferences.action;
        if (preferences.ask) { open = true; return; }
      }
      await apply(false);
    } catch (e) { failed(e); }
    finally { busy = false; }
  }
  async function submit() {
    if (busy) return;
    busy = true;
    error = '';
    try { await apply(remember); }
    catch (e) { failed(e); }
    finally { busy = false; }
  }
  onMount(() => {
    const stops = [
      getCurrentWindow().onCloseRequested(event => { event.preventDefault(); void request(false); }),
      listen('shell://quit-requested', () => void request(true)),
    ];
    for (const stop of stops) void stop.catch(failed);
    return () => { for (const stop of stops) void stop.then(unlisten => unlisten()).catch(() => {}); };
  });
</script>

{#if open}
  <dialog use:modal aria-labelledby="close-title" on:cancel|preventDefault={() => { if (!busy) open = false; }}>
    <form on:submit|preventDefault={submit}>
      <h2 id="close-title">关闭编辑器</h2>
      <CloseActionOptions legend="这次要怎么关闭？" name="prompt-close" value={action} disabled={busy} onchange={v => action = v} />
      <label class="remember"><input type="checkbox" bind:checked={remember} disabled={busy} aria-describedby="close-tip" />以后都这样</label>
      <small id="close-tip">可在「设置 → 窗口」中更改。</small>
      {#if error}<p role="alert">{error}</p>{/if}
      <footer>
        <button type="button" disabled={busy} on:click={() => open = false}>取消</button>
        <button class="primary" type="submit" disabled={busy}>{action === 'tray' ? '隐藏到托盘' : '退出 KeyMouse'}</button>
      </footer>
    </form>
  </dialog>
{/if}

<style>
  dialog { width: min(400px, calc(100vw - 28px)); max-height: calc(100vh - 24px); padding: 20px; overflow: auto; color: var(--kp-ink); background: var(--kp-card); border: 1px solid var(--kp-rule-strong); border-radius: var(--kp-radius-sheet); }
  dialog::backdrop { background: var(--kp-mask); }
  h2 { margin: 0 0 14px; font-size: 20px; line-height: 1.4; }
  .remember { display: flex; align-items: center; gap: 8px; margin-top: 16px; font-size: 13px; cursor: pointer; }
  .remember input { width: 16px; height: 16px; margin: 0; accent-color: var(--kp-signal); }
  small { display: block; margin: 2px 0 0 24px; color: var(--kp-ink2); font-size: 12px; }
  footer { display: flex; justify-content: flex-end; gap: 8px; padding-top: 16px; }
  button { min-height: 32px; padding: 0 13px; border: 1px solid var(--kp-rule-strong); border-radius: var(--kp-radius-control); }
  button:hover { background: var(--kp-field); }
  .primary { background: var(--kp-signal); color: var(--kp-on-signal); border-color: transparent; }
  .primary:hover { background: var(--kp-signal-hover); } button:disabled { opacity: .55; }
  p { margin: 10px 0 0; color: var(--kp-critical); overflow-wrap: anywhere; }
</style>
