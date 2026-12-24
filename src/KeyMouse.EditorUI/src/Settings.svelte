<script lang="ts">
  import { onMount, createEventDispatcher } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import WindowCloseSettings from './lib/WindowCloseSettings.svelte';
  import Icon from './lib/Icon.svelte';
  import { desktop } from './lib/desktop';
  import type { IconName } from './lib/icon';

  export let category = '外观';

  const categories: { name: string; icon: IconName; description: string }[] = [
    { name: '外观', icon: 'theme', description: '选择编辑器和画布的配色，点击预览即可应用。' },
    ...(desktop ? [{ name: '窗口', icon: 'layout' as const, description: '决定关闭编辑器窗口时如何处理。' }] : []),
    { name: '文件', icon: 'folder', description: '打开最近编辑的流程，或查看本机设置文件。' },
    { name: '环境与诊断', icon: 'pulse', description: '查看编辑器使用的命令行，检查运行环境。' },
    { name: '快捷键', icon: 'keyboard', description: '查看编辑、录制和运行流程时可用的快捷键。' },
  ];

  let sheet: HTMLDivElement;
  $: activeIndex = Math.max(0, categories.findIndex(item => item.name === category));
  $: if (sheet && category) sheet.scrollTop = 0;

  type RuntimeInfo = {
    cliPath: string | null;
    cliError?: string | null;
    cliVersion: string | null;
    environment: 'development' | 'installed' | 'unknown';
    repoRoot: string | null;
    editorExe: string;
    elevated: boolean;
    initialPath: string | null;
  };

  export let runtime: RuntimeInfo | null = null;

  const dispatch = createEventDispatcher<{ close: void; theme: string }>();

  type ThemeId = 'paper' | 'kraft' | 'night';

  const THEMES: { id: ThemeId; name: string; note: string }[] = [
    { id: 'paper', name: '雾白', note: '冷灰底色，深青强调' },
    { id: 'kraft', name: '暖砂', note: '暖色纸面，琥珀强调' },
    { id: 'night', name: '深海', note: '深蓝底色，薄荷青强调' },
  ];

  let theme: ThemeId = 'paper';
  let themes: string[] = [];
  let recent: string[] = [];
  let doctor = '';
  let doctorBusy = false;
  let diagnosticsPath = '';
  let hint = '';
  let hintError = false;

  function say(text: string, error = false): void {
    hint = text;
    hintError = error;
  }

  onMount(async () => {
    if (!desktop) {
      theme = THEMES.find(t => t.id === document.documentElement.dataset.theme)?.id ?? 'paper';
      themes = THEMES.map(t => t.id);
      return;
    }
    try {
      themes = await invoke<string[]>('theme_options');
    } catch {
      themes = THEMES.map((t) => t.id);
    }
    // 账本里的主题可能不在这份清单里（老版本），认不出就按纸白。
    try {
      const saved = await invoke<string>('theme');
      theme = (THEMES.find((t) => t.id === saved)?.id ?? 'paper') satisfies ThemeId;
    } catch {
      theme = 'paper';
    }
    applyTheme(theme);

    try {
      recent = await invoke<string[]>('recent_files');
    } catch {
      recent = [];
    }
  });

  function applyTheme(id: ThemeId): void {
    document.documentElement.dataset.theme = id;
  }

  async function pickTheme(id: ThemeId): Promise<void> {
    theme = id;
    applyTheme(id);
    dispatch('theme', id);
    if (!desktop) return;
    try {
      const applied = await invoke<string>('save_theme', { id });
      if (applied !== id) say('这个主题没认出来，已退回默认', true);
      else say('');
    } catch (e) {
      say(`主题没存下来：${e}`, true);
    }
  }

  async function openRecent(path: string): Promise<void> {
    dispatch('close');
    // 交给主界面打开：这里只管"请求"，不重复一遍打开流程。
    window.dispatchEvent(new CustomEvent('keymouse:open-path', { detail: path }));
  }

  async function forget(path: string): Promise<void> {
    try {
      recent = await invoke<string[]>('forget_recent', { path });
      say('已从最近列表里去掉');
    } catch (e) {
      say(`没去掉：${e}`, true);
    }
  }

  async function clearRecent(): Promise<void> {
    try {
      recent = await invoke<string[]>('clear_recent');
      say('最近列表清空了');
    } catch (e) {
      say(`没清掉：${e}`, true);
    }
  }

  async function copyCli(): Promise<void> {
    if (!runtime?.cliPath) return;
    try {
      await navigator.clipboard.writeText(runtime.cliPath);
      say('命令行路径已复制');
    } catch {
      say('剪贴板不可用，可以手动选中这一行', true);
    }
  }

  async function openFolder(where: 'settings' | 'cli'): Promise<void> {
    const { openPath, revealItemInDir } = await import('@tauri-apps/plugin-opener');
    try {
      if (where === 'cli' && runtime?.cliPath) await revealItemInDir(runtime.cliPath);
      else await openPath(settingsDir());
    } catch (e) {
      say(`打不开：${e}`, true);
    }
  }

  /** 设置账本就在 LOCALAPPDATA 下；这里只拼给 opener 用，读文件仍然走 Rust。 */
  function settingsDir(): string {
    const local = navigator.userAgent.includes('Windows') ? '%LOCALAPPDATA%' : '';
    return `${local}\\KeyMouse`;
  }

  async function runDoctor(): Promise<void> {
    doctorBusy = true;
    doctor = '';
    try {
      doctor = await invoke<string>('run_doctor');
    } catch (e) {
      doctor = `体检没跑起来：${e}`;
    } finally {
      doctorBusy = false;
    }
  }

  async function bundle(): Promise<void> {
    try {
      const path = await invoke<string>('collect_diagnostics');
      diagnosticsPath = path;
      say('诊断打包好了');
    } catch (e) {
      say(`打包失败：${e}`, true);
    }
  }

  const shortVersion = (): string => runtime?.cliVersion ?? (runtime?.cliPath ? '版本未报告' : '未找到命令行');
  const envLabel = (): string =>
    runtime?.environment === 'development' ? '开发树' : runtime?.environment === 'installed' ? '安装版' : '未知';
</script>

<div class="settings-layout">
  <nav class="category-nav" aria-label="设置分类">
    <h1>设置</h1>
    <div class="category-list" style:--active-row={activeIndex} style:--compact-row={Math.floor(activeIndex / 3)} style:--compact-column={activeIndex % 3}>
      <span class="category-marker" aria-hidden="true"></span>
      {#each categories as item, i (item.name)}
        <button type="button" aria-current={activeIndex === i ? 'page' : undefined} on:click={() => category = item.name}>
          <Icon name={item.icon} size={17} /><span>{item.name}</span>
        </button>
      {/each}
    </div>
  </nav>

  <div class="sheet" bind:this={sheet}>
    {#each categories as item, i (item.name)}
      {#if activeIndex === i}
        <section class="chapter" hidden={activeIndex !== i}>
          <header class="chapter-header">
            <div class="chapter-icon"><Icon name={item.icon} size={23} /></div>
            <div class="chapter-heading">
              <h2>{item.name}</h2>
              <p>{item.description}</p>
            </div>
          </header>
          {#if item.name === '外观'}
            <div class="theme-grid">
              {#each THEMES as palette (palette.id)}
                <button
                  class="theme-card"
                  class:current={theme === palette.id}
                  on:click={() => pickTheme(palette.id)}
                  aria-pressed={theme === palette.id} disabled={!themes.includes(palette.id)}
                >
                  <span class="swatch" data-theme={palette.id} aria-hidden="true">
                    <span class="swatch-rail"><i></i><i></i><i></i></span>
                    <span class="swatch-toolbar"><i></i><i></i></span>
                    <span class="swatch-flow"><i></i><i></i><i></i></span>
                    <span class="swatch-inspector"><i></i><i></i><i></i></span>
                  </span>
                  <span class="theme-info">
                    <span class="theme-name">{palette.name}</span>
                    <span class="theme-select" aria-hidden="true"><Icon name="check" size={13} /></span>
                    <span class="theme-note">{palette.note}</span>
                  </span>
                </button>
              {/each}
            </div>
          {:else if item.name === '窗口'}
            <div class="settings-group"><WindowCloseSettings /></div>
          {:else if item.name === '文件'}
            <div class="settings-group">
              <div class="def">
                <div class="def-term">最近流程<em>{recent.length} 个</em></div>
                <div class="def-body">
                  {#if recent.length === 0}
                    <p class="muted">还没有打开过流程。</p>
                  {:else}
                    <ul class="recent">
                      {#each recent as path (path)}
                        <li>
                          <button class="link" on:click={() => openRecent(path)} title={path}>
                            {path.split(/[\\/]/).pop()}
                          </button>
                          <span class="path mono">{path}</span>
                          <button class="tiny" on:click={() => forget(path)} aria-label={'移除 ' + path.split(/[\\/]/).pop()} title="从列表里去掉">
                            <Icon name="close" size={13} />
                          </button>
                        </li>
                      {/each}
                    </ul>
                    <button class="ghost" on:click={clearRecent}>清空最近列表</button>
                  {/if}
                </div>
              </div>

              <div class="def">
                <div class="def-term">设置文件</div>
                <div class="def-body">
                  <p>最近文件、窗口位置、主题都在 <span class="mono">%LOCALAPPDATA%\KeyMouse\editor-settings.json</span>。</p>
                  <button class="ghost" on:click={() => openFolder('settings')}><Icon name="folder" size={14} />打开所在目录</button>
                </div>
              </div>
            </div>
          {:else if item.name === '环境与诊断'}
            <div class="settings-group">
              <div class="def">
                <div class="def-term">运行环境<em>{envLabel()}</em></div>
                <div class="def-body">
                  <p>{shortVersion()}</p>
                  {#if runtime?.editorExe}<p class="mono selectable">{runtime.editorExe}</p>{/if}
                </div>
              </div>
              <div class="def">
                <div class="def-term">命令行<em>{runtime?.cliPath ? '已找到' : '没找到'}</em></div>
                <div class="def-body">
                  <p class="mono selectable">{runtime?.cliPath ?? runtime?.cliError ?? '尚未找到配套的 KeyMouse.exe'}</p>
                  <div class="row">
                    <button class="ghost" disabled={!runtime?.cliPath} on:click={copyCli}><Icon name="copy" size={14} />复制路径</button>
                    <button class="ghost" disabled={!runtime?.cliPath} on:click={() => openFolder('cli')}><Icon name="folder" size={14} />在文件夹里看</button>
                  </div>
                </div>
              </div>

              <div class="def">
                <div class="def-term">诊断</div>
                <div class="def-body">
                  <p>运行检查可查看命令行报告，打包可保存一份诊断信息。</p>
                  <div class="row">
                    <button class="ghost" on:click={runDoctor} disabled={doctorBusy}>
                      <Icon name="pulse" size={14} />{doctorBusy ? '正在检查…' : '检查运行环境'}
                    </button>
                    <button class="ghost" on:click={bundle}><Icon name="wrench" size={14} />打包诊断信息</button>
                  </div>
                  {#if diagnosticsPath}
                    <p class="mono selectable">{diagnosticsPath}</p>
                  {/if}
                  {#if doctor}
                    <pre class="doctor selectable">{doctor}</pre>
                  {/if}
                </div>
              </div>
            </div>
          {:else if item.name === '快捷键'}
            <div class="settings-group shortcut-group">
              <table class="keys">
                <thead>
                  <tr><th scope="col">按键</th><th scope="col">操作</th></tr>
                </thead>
                <tbody>
                  <tr><td><kbd>Ctrl+S</kbd></td><td>保存</td></tr>
                  <tr><td><kbd>Ctrl+Shift+S</kbd></td><td>另存为</td></tr>
                  <tr><td><kbd>Ctrl+O</kbd> <kbd>Ctrl+N</kbd></td><td>打开 / 新建</td></tr>
                  <tr><td><kbd>F5</kbd> <kbd>Ctrl+Enter</kbd></td><td>播放 / 试运行（不发送键鼠输入）</td></tr>
                  <tr><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>上一步 / 下一步</td></tr>
                  <tr><td><kbd>Alt+↑</kbd> <kbd>Alt+↓</kbd></td><td>上移 / 下移当前步骤</td></tr>
                  <tr><td><kbd>Ctrl+Shift+A</kbd></td><td>打开步骤库</td></tr>
                  <tr><td><kbd>Ctrl+,</kbd></td><td>打开设置</td></tr>
                  <tr><td><kbd>Esc</kbd></td><td>关闭菜单，或在运行时停止</td></tr>
                </tbody>
              </table>
            </div>
          {/if}
        </section>
      {/if}
    {/each}
  </div>
  <div class="settings-status" role="status" class:bad={hintError}>
    {#if hint}<span>{hint}</span>{/if}
  </div>
</div>

<style>
  .settings-layout {
    --settings-ease: cubic-bezier(.22,.78,.32,1);
    --settings-transition: 220ms var(--settings-ease);
    display: grid;
    grid-template-columns: clamp(158px, 19vw, 222px) minmax(0, 1fr);
    position: relative;
    height: 100%;
    min-height: 0;
    background: var(--kp-paper);
  }
  .category-nav {
    min-width: 0;
    padding: 26px 14px;
    overflow: auto;
    border-right: 1px solid var(--kp-rule);
    background: var(--kp-card);
  }
  .category-nav h1 {
    margin: 0 10px 19px;
    font-size: 19px;
    font-weight: 650;
  }
  .category-list {
    --category-size: 42px;
    --category-gap: 4px;
    position: relative;
    display: grid;
    grid-auto-rows: var(--category-size);
    gap: var(--category-gap);
    isolation: isolate;
  }
  .category-marker {
    position: absolute;
    inset: 0 0 auto;
    z-index: -1;
    height: var(--category-size);
    border-radius: var(--kp-radius-control);
    background: var(--kp-signal-off);
    transform: translateY(calc(var(--active-row) * (var(--category-size) + var(--category-gap))));
    transition: transform var(--settings-transition), background-color 160ms ease;
    pointer-events: none;
  }
  .category-marker::before {
    content: '';
    position: absolute;
    inset: 10px auto 10px 0;
    width: 3px;
    border-radius: 0 3px 3px 0;
    background: var(--kp-signal);
  }
  .category-list button {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
    padding: 0 10px;
    border-radius: var(--kp-radius-control);
    text-align: left;
    color: var(--kp-ink2);
    font-size: 13px;
    font-weight: 550;
    transition: background-color 140ms ease, color 140ms ease;
  }
  .category-list button :global(svg) { flex: none; }
  .category-list button:not([aria-current]):hover { background: var(--kp-field); }
  .category-list button[aria-current] { color: var(--kp-signal); }
  .category-list button:focus-visible { outline-offset: -2px; }

  .sheet {
    min-width: 0;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: clamp(24px, 4.5vw, 58px) clamp(18px, 4.5vw, 62px) 58px;
  }
  .chapter {
    max-width: 832px;
    margin: 0 auto;
    animation: settings-enter var(--settings-transition) both;
  }
  .chapter[hidden] { display: none; }
  .chapter-header {
    display: flex;
    align-items: center;
    gap: 15px;
    padding-bottom: 20px;
    margin-bottom: 20px;
    border-bottom: 1px solid var(--kp-rule);
  }
  .chapter-icon {
    display: grid;
    flex: none;
    width: 48px;
    height: 48px;
    place-items: center;
    border: 1px solid var(--kp-rule);
    border-radius: var(--kp-radius-panel);
    background: var(--kp-signal-off);
    color: var(--kp-signal);
  }
  .chapter-heading h2 {
    margin: 0 0 3px;
    font-size: clamp(22px, 2.7vw, 31px);
    line-height: 1.18;
    font-weight: 650;
  }
  .chapter-heading p { margin: 0; color: var(--kp-ink2); font-size: 13px; }
  @keyframes settings-enter {
    from { opacity: 0; transform: translateY(7px); }
    to { opacity: 1; transform: translateY(0); }
  }

  .theme-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: clamp(8px, 1.4vw, 15px); }
  .theme-card {
    display: grid;
    align-content: start;
    gap: 11px;
    padding: 7px 7px 10px;
    border: 1px solid var(--kp-rule);
    border-radius: var(--kp-radius-panel);
    background: var(--kp-card);
    text-align: left;
    transition: transform 160ms var(--settings-ease), border-color 160ms ease, background-color 160ms ease;
  }
  .theme-card:not(:disabled):hover { border-color: var(--kp-rule-strong); transform: translateY(-2px); }
  .theme-card:not(:disabled):active { transform: translateY(0); }
  .theme-card.current { border-color: var(--kp-signal); background: var(--kp-signal-off); }
  .theme-card:disabled { opacity: .65; }

  .swatch {
    display: grid;
    grid-template: 15% 1fr / 14% minmax(0, 1fr) 26%;
    aspect-ratio: 1.8;
    min-height: 66px;
    overflow: hidden;
    border: 1px solid var(--kp-rule);
    border-radius: 5px;
    background: var(--kp-paper);
  }
  .swatch-rail {
    grid-area: 1 / 1 / -1 / 2;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10%;
    padding-top: 18%;
    background: var(--kp-rail);
  }
  .swatch-rail i { width: 43%; aspect-ratio: 1; border: 1px solid var(--kp-rail-ink); border-radius: 2px; opacity: .7; }
  .swatch-rail i:first-child { background: var(--kp-trace); border-color: var(--kp-trace); opacity: 1; }
  .swatch-toolbar {
    grid-area: 1 / 2 / 2 / -1;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0 7%;
    background: var(--kp-card);
    border-bottom: 1px solid var(--kp-rule);
  }
  .swatch-toolbar i, .swatch-inspector i { height: 2px; width: 28%; border-radius: 2px; background: var(--kp-rule-strong); }
  .swatch-toolbar i:last-child { width: 16%; height: 38%; background: var(--kp-signal); }
  .swatch-inspector {
    display: flex;
    flex-direction: column;
    gap: 10%;
    grid-area: 2 / 3;
    padding: 31% 16% 0;
    background: var(--kp-card);
    border-left: 1px solid var(--kp-rule);
  }
  .swatch-inspector i { flex: none; width: 100%; }
  .swatch-inspector i:first-child { width: 58%; background: var(--kp-signal); }
  .swatch-flow {
    grid-area: 2 / 2;
    display: flex;
    min-width: 0;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    background: radial-gradient(circle, var(--kp-rule) 1px, transparent 1px) 50% / 8px 8px repeat;
  }
  .swatch-flow i {
    display: block;
    width: 45%;
    height: 16%;
    border: 1px solid var(--kp-rule-strong);
    border-radius: 3px;
    background: var(--kp-card);
  }
  .swatch-flow i:nth-child(2) { width: 1px; height: 15%; background: var(--kp-wire); border: 0; }
  .swatch-flow i:last-child { border-color: var(--kp-signal); background: var(--kp-selected); }
  .theme-info { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 3px; padding-inline: 4px; }
  .theme-name { font-weight: 650; }
  .theme-note { grid-column: 1 / -1; color: var(--kp-ink2); font-size: 12px; overflow-wrap: anywhere; }
  .theme-select {
    display: grid;
    width: 21px;
    height: 21px;
    place-items: center;
    border: 1px solid var(--kp-rule-strong);
    border-radius: 50%;
    color: transparent;
    transition: background-color 160ms ease, border-color 160ms ease, color 160ms ease;
  }
  .current .theme-select { color: var(--kp-on-signal); border-color: var(--kp-signal); background: var(--kp-signal); }

  .settings-group {
    min-width: 0;
    padding: 18px clamp(12px, 2.2vw, 26px);
    border: 1px solid var(--kp-rule);
    border-radius: var(--kp-radius-panel);
    background: var(--kp-card);
  }
  .def { display: grid; grid-template-columns: minmax(76px, 22%) minmax(0, 1fr); gap: 12px; padding: 15px 0; border-bottom: 1px solid var(--kp-rule); }
  .def:first-child { padding-top: 0; }
  .def:last-child { padding-bottom: 0; border: 0; }
  .def-term { color: var(--kp-ink); font-weight: 650; }
  .def-term em { display: block; color: var(--kp-ink3); font-size: 12px; font-style: normal; font-weight: 400; }
  .def-body { min-width: 0; color: var(--kp-ink2); overflow-wrap: anywhere; }
  .def-body p { margin: 0 0 9px; }
  .def-body p:last-child { margin-bottom: 0; }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .recent { margin: 0 0 10px; padding: 0; list-style: none; }
  .recent li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 10px; padding: 8px 0; border-bottom: 1px solid var(--kp-rule); }
  .recent li:first-child { padding-top: 0; }
  .link { min-width: 0; justify-self: start; text-align: left; overflow-wrap: anywhere; color: var(--kp-ink); font-weight: 600; }
  .link:hover { text-decoration: underline; color: var(--kp-signal); }
  .path { grid-column: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--kp-ink3); }
  .ghost {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 33px;
    padding: 4px 10px;
    border: 1px solid var(--kp-rule);
    border-radius: var(--kp-radius-control);
    background: var(--kp-card);
    color: var(--kp-ink2);
    font-size: 13px;
    text-align: left;
    transition: background-color 140ms ease, border-color 140ms ease;
  }
  .ghost :global(svg) { flex: none; }
  .ghost:hover:not(:disabled) { border-color: var(--kp-rule-strong); background: var(--kp-field); }
  .ghost:disabled { opacity: .55; }
  .tiny {
    grid-area: 1 / 2 / span 2 / 3;
    align-self: center;
    display: grid;
    place-items: center;
    width: 29px;
    height: 29px;
    color: var(--kp-ink3);
    border-radius: var(--kp-radius-control);
  }
  .tiny:hover { color: var(--kp-critical); background: var(--kp-field); }
  .muted { color: var(--kp-ink3); }
  .mono { font: 12px/1.6 var(--kp-font-mono); }
  .selectable { user-select: text; cursor: text; }
  .shortcut-group { padding-block: 6px; }
  .keys { width: 100%; border-collapse: collapse; }
  .keys th, .keys td { padding: 9px 3px; vertical-align: top; text-align: left; }
  .keys th { color: var(--kp-ink3); font-size: 12px; font-weight: 550; }
  .keys td { border-top: 1px solid var(--kp-rule); color: var(--kp-ink2); }
  .keys td:first-child { width: 46%; color: var(--kp-ink); }
  kbd {
    display: inline-block;
    padding: 1px 5px;
    margin-block: 2px;
    border: 1px solid var(--kp-rule);
    border-radius: 4px;
    background: var(--kp-field);
    font: 11px/1.55 var(--kp-font-mono);
  }
  .doctor {
    max-height: 260px;
    padding: 10px 12px;
    margin: 12px 0 0;
    overflow: auto;
    border-left: 2px solid var(--kp-signal);
    background: var(--kp-field);
    font: 12px/1.6 var(--kp-font-mono);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    animation: settings-enter var(--settings-transition) both;
  }
  .settings-status { position: absolute; inset: auto 16px 12px; display: grid; justify-items: end; pointer-events: none; }
  .settings-status span {
    max-width: 100%;
    padding: 8px 12px;
    border: 1px solid var(--kp-rule);
    border-radius: var(--kp-radius-control);
    background: var(--kp-card);
    color: var(--kp-signal);
    font-size: 13px;
    overflow-wrap: anywhere;
    animation: settings-enter var(--settings-transition) both;
  }
  .settings-status.bad span { border-color: var(--kp-critical); color: var(--kp-critical); }

  @media (max-width: 720px) {
    .settings-layout { grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); }
    .category-nav { padding: 8px 12px; border-right: 0; border-bottom: 1px solid var(--kp-rule); }
    .category-nav h1 { display: none; }
    .category-list { --category-size: 36px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .category-list button { padding: 0 6px; gap: 5px; }
    .category-marker {
      width: calc((100% - 2 * var(--category-gap)) / 3);
      transform: translate(calc(var(--compact-column) * (100% + var(--category-gap))), calc(var(--compact-row) * (var(--category-size) + var(--category-gap))));
    }
    .category-marker::before { inset: auto 8px 0; width: auto; height: 2px; border-radius: 2px 2px 0 0; }
  }
  @media (max-width: 440px) {
    .category-list button :global(svg) { display: none; }
    .category-list button { justify-content: center; }
    .sheet { padding: 17px 12px 52px; }
    .chapter-header { gap: 9px; padding-bottom: 13px; margin-bottom: 13px; }
    .chapter-icon { width: 39px; height: 39px; }
    .theme-grid { grid-template-columns: 1fr; }
    .theme-card { grid-template-columns: minmax(0, .9fr) minmax(0, 1fr); align-items: center; gap: 7px; padding: 7px; }
    .theme-note { font-size: 11px; }
    .def { grid-template-columns: minmax(0, 1fr); gap: 5px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .settings-layout { --settings-transition: 0ms; }
    .category-marker, .category-list button, .theme-card, .theme-select, .ghost { transition: none; }
    .chapter, .doctor, .settings-status span { animation: none; }
    .theme-card:not(:disabled):hover { transform: none; }
  }
</style>
