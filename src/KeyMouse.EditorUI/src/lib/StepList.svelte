<script lang="ts">
  import { onMount, tick } from 'svelte';
  import Icon from './Icon.svelte';
  import StepIcon from './StepIcon.svelte';
  import { branchesOf, stepSummary, stepTitle, type BranchKey, type FlowStep } from './model';
  import { buildView, rollupRunResult, runOriginLabel, runSummary, type RunInfo, type ViewModel } from './runs';
  import type { StepResult } from './run';
  import { categoryOf, missingHint, missingOf } from './steps';
  import { pathKey, type NodePath } from './tree';

  export let steps: FlowStep[] = [];
  export let selected: NodePath | null = null;
  export let selectedPaths: NodePath[] = [];
  export let results: Record<string, StepResult> = {};
  export let fitToken = 0;
  export let openRuns: string[] = [];
  export let visible = true;
  export let onselect: (path: NodePath | null, additive?: boolean, range?: boolean) => void = () => undefined;
  export let ontogglerun: (head: NodePath) => void = () => undefined;
  export let onstartadd: (() => void) | undefined = undefined;
  export let onquickadd: ((path: NodePath, position: 'before' | 'after') => void) | undefined = undefined;

  const STEP_HEIGHT = 50;
  const BRANCH_HEIGHT = 28;
  const OVERSCAN = 250;

  type StepRow = {
    kind: 'step'; key: string; path: NodePath; origin: string; step: FlowStep;
    depth: number; top: number; bottom: number; run?: RunInfo; collapsedRun: boolean;
  };
  type BranchRow = {
    kind: 'branch'; key: string; label: string; empty: boolean; depth: number; top: number; bottom: number;
  };
  type Row = StepRow | BranchRow;

  let viewport: HTMLDivElement | undefined;
  let height = 0;
  let scrollTop = 0;
  let branchFolds = new Set<string>();
  let lastFitToken = fitToken;
  let lastSelectedKey = '';
  let revealRequest = 0;

  $: openSet = new Set(openRuns);
  $: structure = buildView(steps, openSet);
  $: model = listModel(structure, branchFolds, openSet);
  $: selectedKey = pathKey(selected);
  $: selectedSet = new Set((selectedPaths.length ? selectedPaths : selected ? [selected] : []).map(pathKey));
  $: start = findStart(model.rows, Math.max(0, scrollTop - OVERSCAN));
  $: end = findStart(model.rows, scrollTop + height + OVERSCAN, start) + 1;
  $: mountedRows = model.rows.slice(start, end);
  $: firstVisible = mountedRows.find((row) => row.kind === 'step' && row.bottom > scrollTop && row.top < scrollTop + height);
  $: activeRow = nearestRow(model.index, selected);
  $: tabKey = activeRow && activeRow.bottom > scrollTop && activeRow.top < scrollTop + height
    ? activeRow.key
    : firstVisible?.key;

  $: if (fitToken !== lastFitToken) {
    lastFitToken = fitToken;
    branchFolds = new Set();
    if (viewport) viewport.scrollTop = 0;
    scrollTop = 0;
  }
  $: if (visible && viewport && selectedKey !== lastSelectedKey) {
    lastSelectedKey = selectedKey;
    const path = selected;
    const scheduledAt = revealRequest;
    // A direct request to reveal this selection (for example from run output) also owns its focus.
    if (path) void tick().then(() => {
      if (scheduledAt === revealRequest && selectedKey === pathKey(path)) void reveal(path);
    });
  }

  onMount(() => {
    if (!viewport) return;
    const target = viewport;
    const observer = new ResizeObserver(() => {
      // When the canvas is visible the list is hidden, so retain its previous reading position.
      if (target.clientHeight > 0) height = target.clientHeight;
    });
    observer.observe(target);
    return () => observer.disconnect();
  });

  function listModel(view: ViewModel, folded: ReadonlySet<string>, open: ReadonlySet<string>) {
    const rows: Row[] = [];
    const index = new Map<string, StepRow>();
    let totalHeight = 0;

    function visit(items: readonly FlowStep[], parent: NodePath, branch: BranchKey) {
      items.forEach((step, i) => {
        const visualPath = [...parent, { branch, index: i }];
        const entry = view.items.get(pathKey(visualPath))!;
        const key = pathKey(entry.path);
        const collapsedRun = !!entry.run && !open.has(key);
        const depth = parent.length;
        const row: StepRow = {
          kind: 'step', key, path: entry.path, origin: entry.origin, step, depth,
          top: totalHeight, bottom: totalHeight += STEP_HEIGHT, run: entry.run, collapsedRun,
        };
        rows.push(row);
        index.set(key, row);
        if (entry.run && collapsedRun) {
          for (const path of entry.run.paths) index.set(pathKey(path), row);
        }
        if (folded.has(key)) return;
        for (const child of branchesOf(step)) {
          rows.push({
            kind: 'branch', key: `${key}@${child.key}`, label: child.label, empty: child.steps.length === 0,
            depth: depth + 1, top: totalHeight, bottom: totalHeight += BRANCH_HEIGHT,
          });
          visit(child.steps, visualPath, child.key);
        }
      });
    }

    visit(view.steps, [], 'steps');
    return { rows, index, totalHeight, count: view.items.size + [...view.runs.values()].reduce(
      (hidden, run) => hidden + (open.has(pathKey(run.head)) ? 0 : run.paths.length - 1), 0,
    ) };
  }

  function findStart(rows: Row[], offset: number, start = 0) {
    let end = rows.length;
    while (start < end) {
      const mid = (start + end) >>> 1;
      if (rows[mid].bottom <= offset) start = mid + 1;
      else end = mid;
    }
    return start;
  }

  function toggleBranch(row: StepRow) {
    const next = new Set(branchFolds);
    if (next.has(row.key)) next.delete(row.key);
    else next.add(row.key);
    branchFolds = next;
  }

  function nearestRow(index: Map<string, StepRow>, path: NodePath | null) {
    if (!path) return undefined;
    for (let depth = path.length; depth > 0; depth -= 1) {
      const row = index.get(pathKey(path.slice(0, depth)));
      if (row) return row;
    }
    return undefined;
  }

  function rowButton(row: StepRow) {
    return viewport?.querySelector<HTMLButtonElement>(`.step-list-row[data-key="${row.key}"]`);
  }

  /** Open container rows before finding the target's offset; off-screen steps may not exist in the DOM yet. */
  export async function reveal(path: NodePath, focus = false) {
    const request = ++revealRequest;
    // Let the selection and viewport changes finish before invalidating the flattened branch rows.
    await tick();
    if (request !== revealRequest || !visible || !viewport) return;
    const unfolded = new Set(branchFolds);
    for (let depth = 1; depth < path.length; depth += 1) unfolded.delete(pathKey(path.slice(0, depth)));
    if (unfolded.size !== branchFolds.size) {
      branchFolds = unfolded;
      await tick();
    }

    if (request !== revealRequest || !visible || !viewport || !viewport.clientHeight) return;
    const row = model.index.get(pathKey(path));
    if (!row) return;
    const top = viewport.scrollTop;
    const bottom = top + viewport.clientHeight;
    if (row.top < top || row.bottom > bottom) {
      const inDom = !!rowButton(row);
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const nearby = inDom && Math.abs(row.top - top) < viewport.clientHeight * 1.5;
      const target = row.top < top ? row.top - 8 : row.bottom - viewport.clientHeight + 8;
      const behavior = nearby && !reduceMotion ? 'smooth' : 'instant';
      viewport.scrollTo({ top: target, behavior });
      if (behavior === 'instant') scrollTop = viewport.scrollTop;
    }
    if (focus) {
      await tick();
      if (request === revealRequest) rowButton(row)?.focus({ preventScroll: true });
    }
  }

  function focusRelative(event: KeyboardEvent, row: StepRow) {
    if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const delta = event.key === 'ArrowUp' || event.key === 'End' ? -1 : 1;
    const current = findStart(model.rows, row.top);
    const start = event.key === 'Home' ? 0 : event.key === 'End' ? model.rows.length - 1 : current + delta;
    for (let i = start; i >= 0 && i < model.rows.length; i += delta) {
      const next = model.rows[i];
      if (next.kind !== 'step') continue;
      onselect(next.path, false, event.shiftKey);
      void tick().then(() => reveal(next.path, true));
      return;
    }
  }
</script>

<section class="step-list" aria-label="流程步骤">
  <header class="list-head">
    <h2>执行顺序</h2>
    <span>{model.count} 步</span>
  </header>
  <div class="step-list-scroll" bind:this={viewport} on:scroll={() => { if (viewport?.clientHeight) scrollTop = viewport.scrollTop; }}>
    {#if model.rows.length === 0}
      <div class="list-empty">
        <span class="empty-icon"><Icon name="flow" size={26} /></span>
        <h3>还没有步骤</h3>
        <p>添加一个动作，开始编排这个流程。</p>
        {#if onstartadd}
          <button type="button" class="first-step" on:click={onstartadd}><Icon name="plus" size={15} />添加第一步</button>
        {/if}
      </div>
    {:else}
      <ul
        class="sequence"
        aria-label="执行顺序"
        style:padding-top="{mountedRows[0]?.top ?? 0}px"
        style:padding-bottom="{model.totalHeight - (mountedRows[mountedRows.length - 1]?.bottom ?? 0)}px"
      >
        {#each mountedRows as row (row.key)}
          {#if row.kind === 'branch'}
            <li class="branch-row" style:--depth={Math.min(row.depth, 4)}>
              <span class="branch-line" aria-hidden="true"></span>
              <span>{row.label}</span>
              {#if row.empty}<span class="branch-empty">无步骤</span>{/if}
            </li>
          {:else}
            {@const run = row.run}
            {@const summary = row.collapsedRun && run ? runSummary(run) : row.step.type === 'call' && row.step.flow ? row.step.flow : stepSummary(row.step)}
            {@const title = row.collapsedRun ? '连续操作' : stepTitle(row.step.type)}
            {@const result = row.collapsedRun && run ? rollupRunResult(run, steps, results) : results[row.origin]}
            {@const missing = !row.collapsedRun && missingOf(row.step).length > 0}
            {@const isSelected = selectedSet.has(row.key)}
            {@const containsSelection = !!selected && row.key === activeRow?.key && (row.collapsedRun || branchFolds.has(row.key)) && !isSelected}
            {@const branches = branchesOf(row.step)}
            {@const controls = row.key === selectedKey && selectedSet.size === 1 && !row.collapsedRun && !!onquickadd}
            {@const expandable = run || branches.length > 0}
            {@const expanded = run ? !row.collapsedRun : !branchFolds.has(row.key)}
            {@const skip = result && !result.ok && /^跳过(?:：|$)/.test(result.text)}
            {@const description = [summary, result?.text, missing ? missingHint(row.step) : ''].filter(Boolean).join('；')}
            <li class="step-entry" style:--depth={Math.min(row.depth, 4)} class:is-selected={isSelected} class:contains-selection={containsSelection}>
              <button
                type="button"
                class="step-list-row"
                aria-label={row.collapsedRun && run ? `连续操作，${run.paths.length} 步，${runOriginLabel(run)}` : `${title}，${row.origin}`}
                aria-describedby={description ? `step-list-${fitToken}-${row.origin}` : undefined}
                aria-pressed={isSelected}
                tabindex={row.key === tabKey ? 0 : -1}
                data-origin={row.origin}
                data-key={row.key}
                on:keydown={(event) => focusRelative(event, row)}
                on:click={(event) => onselect(row.path, event.ctrlKey || event.metaKey, event.shiftKey)}
              >
                <span class="step-number" title={run && row.collapsedRun ? runOriginLabel(run) : row.origin}>
                  {run && row.collapsedRun ? runOriginLabel(run) : row.origin}
                </span>
                <span class="step-icon" class:structure={categoryOf(row.step.type) !== 'action'}>
                  <StepIcon name={row.collapsedRun ? 'move' : row.step.type} size={16} />
                </span>
                <span class="step-copy">
                  <strong>{title}</strong>
                  {#if summary && summary !== title}<span title={summary}>{summary}</span>{/if}
                </span>
                {#if result}
                  <span class="row-state" class:failed={!result.ok && !skip} title={result.text}>
                    <Icon name={result.ok ? 'check' : skip ? 'arrow' : 'close'} size={13} />
                    {skip ? '跳过' : !result.ok ? '失败' : result.dry ? '检查通过' : '成功'}
                  </span>
                {:else if missing}
                  <span class="row-state warning" title={missingHint(row.step)}>待补</span>
                {:else if row.step.shot || (row.collapsedRun && run?.steps.some((step) => step.shot))}
                  <span class="row-state evidence" title="有录制时的截图"><Icon name="scan" size={14} /><span>截图</span></span>
                {/if}
              </button>
              {#if description}
                <span id={`step-list-${fitToken}-${row.origin}`} hidden>{description}</span>
              {/if}
              {#if expandable || controls}
                <div class="row-tools">
                  {#if controls}
                    <button type="button" aria-label="在后面加一步" title="在后面加一步"
                      on:click={() => onquickadd?.(row.path, 'after')}><Icon name="plus" size={15} /></button>
                  {/if}
                  {#if expandable}
                    <button type="button" class="expand" class:expanded aria-expanded={expanded}
                      aria-label={run ? (expanded ? '收起连续操作' : '展开连续操作') : (expanded ? '收起分支' : '展开分支')}
                      title={run ? (expanded ? '收起连续操作' : '展开连续操作') : (expanded ? '收起分支' : '展开分支')}
                      on:click={() => run ? ontogglerun(run.head) : toggleBranch(row)}>
                      <Icon name="chevron" size={15} />
                    </button>
                  {/if}
                </div>
              {/if}
            </li>
          {/if}
        {/each}
      </ul>
    {/if}
  </div>
</section>

<style>
  .step-list {
    container-type: inline-size;
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    min-width: 0;
    background: var(--kp-paper);
  }
  .list-head {
    display: flex;
    align-items: baseline;
    gap: 12px;
    padding: 12px clamp(14px, 4cqw, 36px) 9px;
    color: var(--kp-ink3);
    font-size: 12px;
  }
  .list-head h2 { margin: 0; color: var(--kp-ink); font-size: 15px; font-weight: 650; }
  .step-list-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    overflow-anchor: none;
    scrollbar-gutter: stable;
  }
  .sequence {
    margin: 0 clamp(14px, 4cqw, 36px) 18px;
    padding-inline: 0;
    border-block: 1px solid var(--kp-rule);
    list-style: none;
  }
  .step-entry, .branch-row {
    --indent: calc(var(--depth, 0) * clamp(10px, 3cqw, 21px));
    position: relative;
    padding-inline-start: var(--indent);
  }
  .step-entry { height: 50px; }
  .branch-row {
    display: flex;
    align-items: center;
    gap: 7px;
    height: 28px;
    color: var(--kp-ink2);
    font-size: 11px;
    font-weight: 550;
  }
  .branch-line {
    flex: 0 0 11px;
    height: 10px;
    align-self: flex-start;
    margin-top: 5px;
    border-inline-start: 1px solid var(--kp-rule-strong);
    border-bottom: 1px solid var(--kp-rule-strong);
    border-bottom-left-radius: 4px;
  }
  .branch-empty { color: var(--kp-ink3); font-weight: 400; }
  .step-list-row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    height: 49px;
    padding: 0 10px;
    border: 1px solid transparent;
    border-bottom-color: var(--kp-rule);
    color: var(--kp-ink);
    text-align: start;
    transition: background-color 140ms ease, border-color 140ms ease;
  }
  .step-list-row:hover { background: var(--kp-field); }
  .step-list-row:focus-visible { z-index: 1; outline-offset: -2px; }
  .is-selected .step-list-row {
    background: var(--kp-selected);
    border-color: var(--kp-rule);
    border-inline-start-color: var(--kp-signal);
  }
  .step-entry:has(.row-tools) .step-list-row { padding-inline-end: 42px; }
  .step-entry:has(.row-tools button:nth-child(2)) .step-list-row { padding-inline-end: 72px; }
  .step-number {
    flex: 0 0 56px;
    min-width: 0;
    color: var(--kp-ink3);
    font: 12px var(--kp-font-mono);
    text-align: end;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .contains-selection .step-list-row { border-inline-start-color: var(--kp-signal); }
  .is-selected .step-number, .contains-selection .step-number { color: var(--kp-signal); }
  .step-icon {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    flex: 0 0 28px;
    border: 1px solid var(--kp-rule);
    border-radius: var(--kp-radius-control);
    color: var(--kp-ink2);
    background: var(--kp-card);
  }
  .step-icon.structure { color: var(--kp-signal); background: var(--kp-signal-off); }
  .step-copy {
    display: flex;
    flex: 1;
    align-items: baseline;
    gap: 10px;
    min-width: 0;
    white-space: nowrap;
  }
  .step-copy strong, .step-copy span { overflow: hidden; text-overflow: ellipsis; }
  .step-copy strong { flex-shrink: 0; max-width: 100%; font-size: 13px; font-weight: 650; }
  .step-copy span { color: var(--kp-ink3); font-size: 12px; }
  .row-tools { position: absolute; inset: 0 6px 0 auto; display: flex; gap: 3px; align-items: center; z-index: 2; }
  .row-tools button {
    display: grid;
    place-items: center;
    width: 27px;
    height: 27px;
    border-radius: var(--kp-radius-control);
    color: var(--kp-ink2);
  }
  .row-tools button:hover { color: var(--kp-signal); background: var(--kp-card); }
  .expand :global(svg) { transform: rotate(-90deg); transition: transform 180ms cubic-bezier(.22,.78,.32,1); }
  .expand.expanded :global(svg) { transform: rotate(0deg); }
  .row-state {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 3px;
    color: var(--kp-signal);
    font-size: 11px;
    white-space: nowrap;
  }
  .row-state.failed { color: var(--kp-critical); }
  .row-state.warning, .row-state.evidence { color: var(--kp-ink3); }
  .list-empty {
    display: grid;
    justify-items: center;
    gap: 8px;
    margin: clamp(24px, 9cqw, 84px) 16px 24px;
    padding: 18px 10px;
    text-align: center;
  }
  .empty-icon {
    display: grid;
    place-items: center;
    height: 50px;
    width: 50px;
    border: 1px solid var(--kp-rule);
    border-radius: var(--kp-radius-panel);
    background: var(--kp-card);
    color: var(--kp-signal);
  }
  .list-empty h3 { margin: 4px 0 0; font-size: 17px; }
  .list-empty p { margin: 0; color: var(--kp-ink3); font-size: 13px; }
  .first-step {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    margin-top: 6px;
    padding: 0 10px;
    border: 1px solid var(--kp-rule);
    border-radius: var(--kp-radius-control);
    background: var(--kp-card);
    color: var(--kp-signal);
    font-size: 12px;
    font-weight: 600;
  }
  .first-step:hover { background: var(--kp-signal-off); }
  @container (max-width: 560px) {
    .step-list-row { gap: 8px; padding-inline-start: 5px; }
    .step-number { flex-basis: 38px; }
    .step-copy { flex-direction: column; align-items: flex-start; justify-content: center; gap: 0; }
    .step-copy span { max-width: 100%; }
  }
  @container (max-width: 340px) {
    .step-number { flex-basis: 30px; }
    .step-list-row { gap: 5px; }
    .step-icon { flex-basis: 23px; width: 23px; height: 23px; }
    .row-state.evidence span { display: none; }
  }
  @media (prefers-reduced-motion: reduce) {
    .step-list-row, .expand :global(svg) { transition: none; }
  }
</style>
