<script lang="ts">
  import { onMount } from 'svelte';
  import CloseActionOptions from './CloseActionOptions.svelte';
  import { closePreferences, readClosePreferences, saveClosePreferences, type ClosePreferences } from './windowClose';

  let busy = true;
  let error = '';
  onMount(() => {
    void readClosePreferences().catch(e => error = `读取关闭设置失败：${e}`).finally(() => busy = false);
  });
  async function change(patch: Partial<ClosePreferences>) {
    if (busy) return;
    busy = true;
    error = '';
    try { await saveClosePreferences({ ...$closePreferences, ...patch }); }
    catch (e) { error = String(e); }
    finally { busy = false; }
  }
</script>

<div class="options">
  <CloseActionOptions name="default-close" legend="点击关闭按钮时" value={$closePreferences.action} disabled={busy} onchange={action => change({ action })} />
  <label><input type="checkbox" checked={$closePreferences.ask} disabled={busy} on:change={e => change({ ask: e.currentTarget.checked })} />关闭前询问</label>
  <p>关闭询问后，点 × 或按 Alt+F4 会直接执行上面选定的操作。</p>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</div>

<style>
  .options { max-width: 480px; }
  label { margin-top: 20px; display: flex; align-items: center; gap: 8px; font-weight: 600; cursor: pointer; }
  input { width: 16px; height: 16px; margin: 0; accent-color: var(--kp-signal); }
  p { margin: 4px 0 0 24px; color: var(--kp-ink2); font-size: 12px; } .error { color: var(--kp-critical); }
</style>
