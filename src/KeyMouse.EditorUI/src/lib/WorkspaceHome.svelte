<script lang="ts">
  import Icon from './Icon.svelte';
  export let recent: string[];
  export let currentFile: string | null;
  export let busy: boolean;
  export let desktop: boolean;
  export let onnew: () => void;
  export let onopen: () => void;
  export let onsample: () => void;
  export let onrecent: (file: string) => void;
  export let onresume: () => void;
</script>

<div class="home">
  <div class="page">
    <div class="start">
      <section class="intro" aria-labelledby="workspace-heading">
        <h1 id="workspace-heading">流程工作台</h1>
        <p>把重复的鼠标和键盘操作编成流程。<br />从空白画布开始，或接着编辑本地文件。</p>
        <div class="start-actions">
          <button class="create" disabled={busy} on:click={onnew}><Icon name="plus" />新建流程</button>
          <button disabled={busy || !desktop} title={desktop ? '打开本地流程文件（Ctrl+O）' : '请在桌面编辑器中打开本地文件'} on:click={onopen}><Icon name="folder" />打开流程…</button>
        </div>
        {#if currentFile}<button class="resume" disabled={busy} on:click={onresume}>继续编辑：{currentFile}<Icon name="arrow" size={15} /></button>{/if}
      </section>
      <button class="blueprint" disabled={busy} on:click={onsample} aria-label="打开示例：计数与断言">
        <span class="sample-title"><Icon name="graph" size={17} />计数与断言</span>
        <svg class="trace" viewBox="0 0 340 88" preserveAspectRatio="xMidYMid meet" aria-hidden="true" fill="none">
          <g stroke="currentColor" stroke-width="1.5"><path d="M83 22h14q5 0 5 5v12q0 5 5 5h17m83 0h14q5 0 5 5v12q0 5 5 5h17"/><path d="m119 41 4 3-4 3m124 16 4 3-4 3"/></g>
          <g class="trace-box"><rect x="1" y="4" width="82" height="35" rx="5"/><rect x="125" y="26" width="82" height="35" rx="5"/><path d="m255 48 76 0 8 18-8 17h-76l-8-17z"/></g>
          <g class="trace-text" text-anchor="middle"><text x="42" y="26">设定变量</text><text x="166" y="48">更新计数</text><text x="293" y="70">检查结果</text></g>
          <g fill="currentColor"><circle cx="83" cy="22" r="2.5"/><circle cx="207" cy="44" r="2.5"/></g>
        </svg>
        <span class="sample-foot"><code>demo-flow.json</code><span>打开示例 <Icon name="arrow" size={15} /></span></span>
      </button>
    </div>
    <section class="recents" aria-labelledby="recent-heading">
      <header><h2 id="recent-heading">最近流程</h2><span class="count">{recent.length}</span></header>
      {#if recent.length}
        <ul>{#each recent as item (item)}<li>
          <button class="recent" disabled={busy} on:click={() => onrecent(item)} title={item}>
            <Icon name="file" size={19} /><span><strong>{item.split(/[\\/]/).pop()}</strong><code>{item}</code></span><Icon name="arrow" size={15} />
          </button>
        </li>{/each}</ul>
      {:else}
        <div class="no-files"><span class="folder"><Icon name="folder" size={24} /></span><div><strong>暂无最近流程</strong><p>打开过的流程会出现在这里。</p></div></div>
      {/if}
    </section>
    <p class="cli"><Icon name="terminal" size={17}/><span>命令行试运行</span><code>KeyMouse run 流程.json --dry-run</code></p>
  </div>
</div>

<style>
  .home { height: 100%; overflow: auto; }
  .page { width: min(100%, 1160px); margin: 0 auto; padding: clamp(24px, 5.8vh, 60px) clamp(24px, 4.2vw, 64px) 28px; }
  .start { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, .98fr); gap: clamp(22px, 4vw, 64px); align-items: center; }
  h1, h2, p { margin: 0; }
  h1 { font-size: clamp(28px, 3vw, 42px); line-height: 1.22; letter-spacing: -.035em; font-weight: 680; }
  .intro p { margin: 13px 0 20px; line-height: 1.8; font-size: 14px; color: var(--kp-ink2); }
  .start-actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .start-actions button { display: inline-flex; align-items: center; gap: 7px; min-height: 37px; padding: 0 13px; background: var(--kp-card); border: 1px solid var(--kp-rule); border-radius: var(--kp-radius-control); font-weight: 600; font-size: 13px; }
  .start-actions button:not(:disabled):hover { border-color: var(--kp-signal); }
  .start-actions .create { background: var(--kp-signal); color: var(--kp-on-signal); border-color: var(--kp-signal); }
  .start-actions .create:not(:disabled):hover { background: var(--kp-signal-hover); }
  button:disabled { opacity: .5; }
  .resume { display: inline-flex; align-items: center; gap: 5px; max-width: 100%; margin-top: 12px; color: var(--kp-signal); overflow-wrap: anywhere; text-align: left; }
  .blueprint { display: grid; align-content: space-between; gap: 13px; padding: 18px 21px 0; min-height: 181px; overflow: hidden; border-radius: var(--kp-radius-panel); background-color: var(--kp-rail); background-image: radial-gradient(circle, #46616b .7px, transparent .9px); background-size: 14px 14px; color: #eef8f6; text-align: left; }
  .sample-title, .sample-foot, .sample-foot span { display: flex; gap: 8px; align-items: center; }
  .sample-title { font-size: 15px; font-weight: 650; }
  .sample-title :global(svg), .trace { color: var(--kp-trace); }
  .trace { display: block; width: 100%; height: clamp(72px, 8vw, 106px); }
  .trace-box { fill: #21414a; stroke: #719c9c; }
  .trace-text { fill: #eff9f5; font: 600 12px var(--kp-font); }
  .sample-foot { justify-content: space-between; padding: 10px 0; border-top: 1px solid #49616a; }
  .sample-foot code { color: var(--kp-rail-ink); font-size: 11px; }
  .sample-foot span { gap: 5px; color: var(--kp-trace); font-size: 12px; font-weight: 600; }
  .blueprint:hover .sample-foot span { color: white; }
  .recents { margin-top: clamp(26px, 4.7vh, 48px); }
  .recents header { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
  h2 { font-size: 18px; line-height: 1.4; font-weight: 650; }
  .count { padding: 1px 6px; border: 1px solid var(--kp-rule); border-radius: 4px; color: var(--kp-ink3); font: 12px/1.3 var(--kp-font-mono); }
  .no-files, ul { margin: 0; border: 1px solid var(--kp-rule); border-radius: var(--kp-radius-panel); background: var(--kp-card); }
  .no-files { display: flex; align-items: center; gap: 14px; padding: clamp(15px, 2vw, 25px); }
  .folder { display: grid; place-items: center; width: 43px; height: 43px; border-radius: 9px; background: var(--kp-field); color: var(--kp-ink2); }
  strong { font-size: 14px; font-weight: 600; }
  .no-files p, .recent code { margin: 2px 0 0; color: var(--kp-ink3); font-size: 12px; }
  ul { padding: 3px 14px; list-style: none; }
  li + li { border-top: 1px solid var(--kp-rule); }
  .recent { display: grid; grid-template-columns: auto minmax(0,1fr) auto; align-items: center; gap: 12px; width: 100%; padding: 10px 4px; text-align: left; }
  .recent:hover { color: var(--kp-signal); }
  .recent span { min-width: 0; }
  .recent strong, .recent code { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cli { display: flex; flex-wrap: wrap; gap: 7px 9px; align-items: center; margin-top: 15px; color: var(--kp-ink3); font-size: 12px; }
  code { font-family: var(--kp-font-mono); }
  .cli code { color: var(--kp-ink2); user-select: text; }
  @media (max-width: 850px) { .page { padding: 24px; } .start { grid-template-columns: 1fr 1.05fr; gap: 20px; } .blueprint { padding: 14px 14px 0; min-height: 158px; gap: 8px; } }
  @media (max-width: 660px) { .page { padding: 20px 16px; } .start { grid-template-columns: 1fr; } .blueprint { min-height: 150px; } }
</style>
