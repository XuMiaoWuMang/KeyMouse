<script lang="ts">
  import type { CloseAction } from './windowClose';
  export let value: CloseAction;
  export let name: string;
  export let legend: string;
  export let disabled = false;
  export let onchange: (value: CloseAction) => void;
  const choices = [
    { id: 'tray', label: '隐藏到托盘', hint: '保留当前流程，点击系统托盘图标可重新打开。' },
    { id: 'exit', label: '直接退出', hint: '结束 KeyMouse 编辑器。未保存的修改会另行确认。' },
  ] as const;
</script>

<fieldset {disabled}>
  <legend>{legend}</legend>
  {#each choices as choice}
    <label class:selected={value === choice.id}>
      <input type="radio" {name} value={choice.id} checked={value === choice.id} aria-label={choice.label}
        on:change={() => onchange(choice.id)} aria-describedby={`${name}-${choice.id}`} />
      <span><strong>{choice.label}</strong><small id={`${name}-${choice.id}`}>{choice.hint}</small></span>
    </label>
  {/each}
</fieldset>

<style>
  fieldset { display: grid; gap: 6px; min-width: 0; padding: 0; margin: 0; border: 0; }
  legend { margin-bottom: 9px; padding: 0; color: var(--kp-ink2); font-size: 13px; }
  label { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border: 1px solid var(--kp-rule); border-radius: var(--kp-radius-control); background: var(--kp-card); cursor: pointer; }
  .selected { border-color: var(--kp-signal); background: var(--kp-signal-off); }
  input { flex: none; width: 16px; height: 16px; margin: 3px 0 0; accent-color: var(--kp-signal); }
  strong, small { display: block; } strong { color: var(--kp-ink); font-size: 14px; font-weight: 600; }
  small { margin-top: 2px; color: var(--kp-ink2); font-size: 12px; }
  fieldset:disabled label { cursor: default; }
</style>
