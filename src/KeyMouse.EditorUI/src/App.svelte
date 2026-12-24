<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { open, save } from '@tauri-apps/plugin-dialog';
  import { createDocumentStore, createSelectionStore, createHistory, type FlowDocument } from './lib/editorState';
  import StepIcon from './lib/StepIcon.svelte';
  import Icon from './lib/Icon.svelte';
  import Settings from './Settings.svelte';
  import FileToolbar from './lib/FileToolbar.svelte';
  import WindowClose from './lib/WindowClose.svelte';
  import WorkspaceHome from './lib/WorkspaceHome.svelte';
  import WorkspaceRail from './lib/WorkspaceRail.svelte';
  import example from '../../../samples/demo-flow.json';
  import schemaText from '../../KeyMouse.Core.Flow.Validation/flow.schema.json?raw';
  import { desktop } from './lib/desktop';
  import Inspector from './lib/Inspector.svelte';
  import ChildFlow from './lib/ChildFlow.svelte';
  import { discardChildSessions } from './lib/childflow';
  let childDirty: Record<string, boolean> = {};
  import { minimizeForRun, restoreAfterRun } from './lib/runWindow';
  let documentEpoch = 0;
  $: hasChildDirty = Object.values(childDirty).some(Boolean);
  function updateChildDirty(key: string, value: boolean, epoch = documentEpoch) { if (epoch === documentEpoch) childDirty = { ...childDirty, [key]: value }; }
  import { fieldsOf, schemaFrom, type FlowSchema } from './lib/schema';
  import {
  appendChild,
  duplicateAt,
  duplicateChildAt,
  insertAfter,
  moveChild,
  moveDown,
  moveTo,
  moveUp,
  removeAt,
  removeChildAt,
  selectionAfterRemove,
} from './lib/edit';
  import { parseRunProgress, progressText, type RunProgress } from './lib/progress';
  import { firstFailure, firstReportFailure, resultsFromReport, runConclusion, runHint, runIsBad, type ReportFailure, type StepResult } from './lib/run';
  import { pickSpaceLabel } from './lib/pick';
  import { applyPickedField, editStepField, type PickResult } from './lib/pickField';
  import { childVisible, filterSteps, matchesFilter } from './lib/filter';
  import type { NodePosition } from './lib/canvas';
  import { buildGraph, graphEdgeKey } from './lib/graph';
  import { isPortSide, type EdgePort, type EdgePorts } from './lib/routing';
  import {
    MIN_MOVE_RUN,
    MIN_WHEEL_RUN,
    displayNumbers,
    foldRuns as foldsOf,
    isFoldHead,
    isFoldMember,
    runKind,
    runSummary,
  } from './lib/fold';
  import {
    addSection,
    moveSection,
    normalizeSections,
    removeSection,
    shiftAfterDelete,
    shiftAfterInsert,
    spanOf,
    type Section,
  } from './lib/sections';
  import { isRunStep, MIN_RUN, runAtHead, runSelection } from './lib/runs';
  import { QUICK_TYPES, STEP_TEMPLATES, STEP_CATEGORY_LABELS, categoryOf, makeStep, missingHint, missingOf, templatesInCategory } from './lib/steps';
  import {
    branchesOf,
    normalizeKeySteps,
    stepSummary,
    stepTitle,
    type BranchKey,
    type FlowStep,
    type FlowTarget,
    type StepCategory,
    type StepType,
  } from './lib/model';
  import FlowCanvas from './lib/FlowCanvas.svelte';
  import StepList from './lib/StepList.svelte';
  import {
    allNodes,
    appendToBranch,
    copyNodes,
    duplicateAt as duplicateTreeNodeAt,
    insertAt,
    insertManyAt,
    moveAt,
    moveNodes,
    originOf as originOfPath,
    pathOfOrigin,
    pathKey,
    removeAt as removeNodeAt,
    removeNodes,
    replaceAt,
    sequenceOf,
    samePath,
    stepAt,
    type NodePath,
  } from './lib/tree';

  type RuntimeInfo = {
    cliPath: string | null;
    cliError?: string | null;
    cliVersion: string | null;
    environment: 'development' | 'installed' | 'unknown';
    repoRoot: string | null;
    editorExe: string;
    elevated: boolean;
    /** 启动时点名要打开的流程；双击 .json 或命令行直接给路径时才有。 */
    initialPath: string | null;
  };

  const documents = createDocumentStore();
  const selection = createSelectionStore();
  let runtime: RuntimeInfo | null = null;
  let path: string | null = null;
  let doc: FlowDocument | null = null;
  let steps: FlowStep[] = [];
  let selected = 0;
  /** 选中的是分组里第几个子步骤（「条件成立」与「条件不符」摊平后的下标）；null = 选中的是顶层那一行。 */
  let childSel: number | null = null;
  /** 画布上的选中节点；路径可以有多深，不再限制"顶层 + 一层子步骤"。 */
  let selectedPath: NodePath | null = null;
  /** Ctrl/⌘ 多选出来的路径；拖动其中任意一个会整组搬。 */
  let selectedPaths: NodePath[] = [];
  // subscribe synchronously: handlers may inspect the new tree before Svelte's next tick.
  onDestroy(documents.subscribe(value => { doc = value; steps = value?.steps ?? []; }));
  onDestroy(selection.subscribe(value => { selectedPath = value.primary; selectedPaths = value.paths; }));
  /**
   * 画布上已经展开的"连续操作"组，放组头真实路径的 pathKey。
   * 纯视图状态：不写进流程文件，换文件时清空；默认全收起。
   */
  let openRuns: string[] = [];
  /**
   * 自由布局：拖动节点只改画布坐标，不改流程顺序。
   * 关掉以后回到结构视图，拖动节点仍然是"挪到另一个分支/位置"。
   */
  let freeLayout = true;
  /**
   * 手工坐标记在步骤对象本身上，而不是记在路径上。
   * 这样在前面插入/删除步骤时，后面的节点不会因为路径下标变化而突然挪位；
   * 只有保存到本机时才按路径落盘。
   */
  let nodePositionByStep = new WeakMap<FlowStep, NodePosition>();
  let positionVersion = 0;
  /**
   * 手工接口按语义边的稳定键保存：键来自（起点路径、终点路径、边类型）。
   * 改结构后路径会变，旧键自然失效；这是视图数据，不影响流程语义。
   */
  let edgePorts: Record<string, EdgePorts> = {};
  /** Ctrl+C 复制出来的步骤；Ctrl+V 时再深拷贝一次，连续粘贴不会共享对象。 */
  let clipboardSteps: FlowStep[] = [];
  /** 换文件/录完一次时递增，让画布把整张图放回视野。 */
  let fitToken = 0;
  let paletteOpen = false;
  /**
   * 画布四向箭头点开的"待插入位置"：选完类型后插到目标节点的同一分支里，
   * 不再走「选中块就加进块里」的老规则。关掉面板即作废。
   */
  let quickAdd: { path: NodePath; position: 'before' | 'after' } | null = null;
  let dirty = false;
  /** 上一次保存（或刚打开）时的序列化快照：撤销回到这一刻就不该再显示未保存。 */
  let savedJson = '';
  let outputOpen = false;

  /**
   * 输出面板的"粘底"逻辑。
   *
   * 用户看日志永远是看最后一行，所以新内容来了要跟着滚；但一旦他自己往上翻，
   * 说明他在读某一段，此时再拽到底就是在跟人抢滚轮——所以只在"贴底"时才跟。
   */
  function onOutputScroll(): void {
    if (!outputBox) return;
    outputStick = outputBox.scrollHeight - outputBox.scrollTop - outputBox.clientHeight < 24;
  }

  /**
   * 什么时候才需要把"环境"摆到用户面前：命令行都没找到、被提权了、或者输出里已经有错误行。
   * 正常跑通的流程一条都不用看——这些信息在设置页和诊断包里都有。
   */
  $: trouble =
    lines.some((item) => item.stream === 'err') ||
    (runtime !== null && !runtime.cliPath);

  $: troubleText = !runtime
    ? '外壳没连上（浏览器预览时正常）。出问题请打包诊断信息。'
    : !runtime.cliPath
        ? runtime.cliError || '没找到命令行 KeyMouse.exe。打包诊断信息里有它找过的位置。'
        : '有步骤报错了。点右上角 ··· → 打包诊断信息（或按 Ctrl+Shift+D）。';
  async function followOutput(): Promise<void> {
    if (!outputStick) return;
    await tick();
    if (outputBox) outputBox.scrollTop = outputBox.scrollHeight;
  }

  $: if (outputOpen && lines.length) void followOutput();

  /** 当前选择是不是真的落在输出面板里：别把编辑器别处选中的字也复制走。 */
  function selectedOutputText(): string {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return '';
    const node = selection.anchorNode;
    if (!node || !outputBox?.contains(node)) return '';
    return selection.toString();
  }

  function refreshOutputSelection(): void {
    outputHasSelection = selectedOutputText().trim().length > 0;
  }

  async function copyOutputSelection(): Promise<void> {
    const text = selectedOutputText();
    if (!text.trim()) {
      note('先在运行输出里选中一段文字', true);
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      note(`已复制 ${text.length} 个字符`);
    } catch (error) {
      note(`复制失败：${error}`, true);
    }
  }
  /** 独立于运行状态：运行中也可导出点击时的内存快照。 */
  let savingRunLog = false;

  async function saveRunLog(): Promise<void> {
    if (savingRunLog || !lines.length) return;
    const text = lines.map((item) => item.line + '\n').join('');
    const name = path ? baseName(path).replace(/\.[^.]+$/, '') : '未命名流程';
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
    savingRunLog = true;
    try {
      const picked = await save({
        title: '保存运行日志',
        filters: [{ name: '日志', extensions: ['log'] }, { name: '文本', extensions: ['txt'] }],
        defaultPath: `${name}-运行日志-${stamp}.log`,
      });
      if (typeof picked !== 'string') return;
      await invoke('save_run_log', { path: picked, text });
      note(`已保存日志快照：${picked}`);
    } catch (error) {
      const message = typeof error === 'object' && error !== null && 'message' in error
        ? String(error.message) : String(error);
      note(message, true);
    } finally {
      savingRunLog = false;
    }
  }

  /** 输出面板的可滚动容器：新日志默认跟着最后一行走（除非用户自己往上翻过）。 */
  let outputBox: HTMLPreElement | null = null;
  let outputStick = true;
  /** 输出里有没有一段可复制的选中文字；按钮据此变亮/变灰。 */
  let outputHasSelection = false;

  let jsonOpen = false;
  let moreOpen = false;
  /** 当前页面：流程图 / 设置。设置是整页替换，不是弹窗——它内容多，弹窗装不下。 */
  type View = 'flow' | 'settings';
  type EditorView = 'list' | 'canvas';
  let editorView: EditorView = 'list';
  let canvasVisited = false;
  let stepList: StepList | undefined;
  let flowCanvas: FlowCanvas | undefined;
  async function switchEditorView(next: EditorView) {
    if (next === editorView) return;
    editorView = next;
    if (next === 'canvas') {
      canvasVisited = true;
      await tick();
      if (editorView === 'canvas' && selectedPath) await flowCanvas?.reveal(selectedPath);
    }
  }

  async function openSelectedChild() {
    const target = selectedPath;
    if (!target) return;
    await switchEditorView('canvas');
    if (editorView === 'canvas' && samePath(selectedPath, target)) flowCanvas?.openChild(target);
  }
  let view: View = 'flow';
  let previousView: View = 'flow';
  let returningFromSettings = false;
  $: if (view !== previousView) {
    returningFromSettings = previousView === 'settings';
    previousView = view;
  }
  let homeOpen = false;
  let settingsCategory = '外观';
  function navigate(target: typeof view, home = false) {
    closePopups();
    helpOpen = false;
    if (target === 'settings' && view !== 'settings') settingsCategory = '外观';
    if (target === 'flow') {
      homeOpen = home;
      if (home && desktop) void loadRecent();
    }
    view = target;
  }
  async function openRecentFile(file: string) {
    if (await confirmDiscard()) await loadFrom(file);
  }
  /** 列表过滤：按类型或摘要里的字找一步。空串表示不过滤。 */
  let filter = "";
  /** 过滤框的 DOM：Ctrl+F 要能把光标直接放进去。 */
  let filterBox: HTMLInputElement | undefined;
  let busy = false;
  /** 正在跑的那条子进程。停止按钮据此出现，播放按钮据此让位。 */
  let running = false;
  /** 正在录制的那个目标文件。非空就表示"这一轮是录制，不是播放"。 */
  let recordingPath: string | null = null;
  /** self = 当前权限录；levated = 管理员权限录（外壳停不了，只能用户按键）。 */
  let recordMode: 'self' | 'elevated' | null = null;
  type RecordingKind = 'key' | 'full';
  const recordingLabels = { key: '关键录制', full: '完全录制' };
  let recordingKind: RecordingKind = 'key';
  /** 「录制」旁边那个 ⌄ 的小菜单开着没有（两个录制方式选一个）。 */
  let recordMenuOpen = false;
  /** 工具栏最右那个 ··· 菜单（打开/保存/另存为/从屏幕取区域）。 */
  let opsOpen = false;
  /** 「键盘与版本」那张卡片：给不想翻文档的人一个就地答案。 */
  let helpOpen = false;
  /** 流程格式的契约；拿到之前检查器只显示"正在读契约"。 */
  let schema: FlowSchema | null = null;

  /** 哪些分组步是展开的。不在表里 = 收起。 */
  let expanded: Record<number, boolean> = {};

  /**
   * 纯界面的分组边界（父操作条）：只在编辑器里给长流程分段看，**不进流程 JSON**、
   * 不参与执行。存边界而不是成员列表——拖一个分组头就是搬走一段连续的行，
   * 组内相对顺序天然不变。规则都在 `lib/sections.ts` 里，这里只管摆和存。
   */
  let sections: Section[] = [];
  /** 长按识别阈值：按住一行超过这么久，就打开那一行的菜单。账本里存，帮助卡里能改。 */
  let longPressMs = 500;
  /** 正在拖哪个分组头、鼠标压在第几行之前（rAF 合并之后才更新）。 */
  let sectionDrag: { at: number; before: number | null } | null = null;
  /** 正在就地改名的分组边界；`null` = 没在改名。 */
  let renaming: number | null = null;
  let draftTitle = '';

  /** 最近打开过的流程（新在前，只含还存在的文件）。空状态里列出来，省一次"打开"对话框。 */
  let recent: string[] = [];
  // 录制期间主窗口缩成一条细带：那时候用户要操作的是别的窗口，
  // 编辑器那两栏只会挡路；而工具栏一旦被盖住，「停止」就摸不到了。
  let mini = false;
  /** 取点时暂时隐藏主窗口，以免遮挡目标。播放和录制只最小化。 */
  let windowAction: Promise<void> = Promise.resolve();
  let windowHidden = false;

  function hideEditorWindow(): Promise<void> {
    windowAction = windowAction.then(async () => {
      if (windowHidden) return;
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        await getCurrentWindow().hide();
        windowHidden = true;
      } catch (e) {
        note(`编辑器窗口藏不起来：${e}`, true);
      }
    });
    return windowAction;
  }

  function restoreEditorWindow(): Promise<void> {
    windowAction = windowAction.then(async () => {
      if (!windowHidden) return;
      windowHidden = false;
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const window = getCurrentWindow();
        await window.show();
        await window.unminimize();
        await window.setFocus();
      } catch {
        // 恢复失败不拦着收尾：下一次打开还能用。
      }
    });
    return windowAction;
  }
  let miniSince = 0;
  let miniElapsed = 0;
  let ticker: ReturnType<typeof setInterval> | null = null;
  /** 运行输出：命令行的每一行原样收下，错误的行标红。 */
  let lines: { stream: string; line: string }[] = [];
  /** 跑到第几步了；命令行没报编号时保持 null（不猜）。 */
  let progress: RunProgress | null = null;

  /** 报告用文档位置标记结果，同一步的执行次数不会改变它在编辑器的位置。 */
  let results: Record<string, StepResult> = {};
  type RunSnapshot = { sequence: number; epoch: number; steps: FlowStep[]; dry: boolean };
  let runSequence = 0;
  let playbackRun: RunSnapshot | null = null;
  let failedStep: { path: NodePath; failure: ReportFailure; dry: boolean } | null = null;
  $: selectedFailure = failedStep && samePath(selectedPath, failedStep.path) ? failedStep : null;

  function clearRunResults() {
    results = {};
    failedStep = null;
  }

  function finishRun(run: RunSnapshot, code: number | null, cancelled: boolean, report: string) {
    if (run.sequence !== runSequence || run.epoch !== documentEpoch) return;
    const fromReport = resultsFromReport(report, run.dry);
    const failure = !cancelled && code !== 0 ? firstReportFailure(report) : null;
    if (run.steps === steps) {
      const target = failure ? pathOfOrigin(steps, failure.origin) : null;
      if (failure && target) {
        failedStep = { path: target, failure, dry: run.dry };
        const label = `退出码 ${failure.code}`;
        fromReport[originOfPath(steps, target)] = {
          ok: false, dry: run.dry, text: failure.reason ? `${label}：${failure.reason}` : label,
        };
      }
      results = fromReport;
    }
    note(runConclusion(code, cancelled, run.dry, failure?.reason || firstFailure(fromReport)), runIsBad(code, cancelled));
  }

  async function revealStep(target: NodePath, focus = false) {
    const group = containingRunKey(target);
    if (group && !openRuns.includes(group)) openRuns = [...openRuns, group];
    selectPath(target);
    await tick();
    if (!samePath(selectedPath, target)) return;
    if (editorView === 'list') await stepList?.reveal(target, focus);
    else await flowCanvas?.reveal(target, focus);
  }

  function containingRunKey(target: NodePath): string | null {
    const last = target.at(-1);
    if (!last) return null;
    const parent = target.slice(0, -1);
    const sequence = sequenceOf(steps, parent, last.branch);
    if (!isRunStep(sequence[last.index])) return null;
    let head = last.index;
    while (head > 0 && isRunStep(sequence[head - 1])) head -= 1;
    const headPath = [...parent, { branch: last.branch, index: head }];
    return runAtHead(steps, headPath) ? pathKey(headPath) : null;
  }

  function locateFailure() {
    if (!failedStep) return;
    const target = failedStep.path;
    navigate('flow');
    void revealStep(target, true);
  }

  /** 右键菜单：在哪个行、屏幕上的哪个点。`null` 表示没开。 */
  let rowMenu: { index: number; x: number; y: number; child?: number } | null = null;

  /** 拖拽排序：正在拖第几行、鼠标当前压在第几行上（
ull = 没在拖）。 */
  let dragFrom: number | null = null;
  let dragOver: number | null = null;
  /** 这份流程里有没有分组步（repeat / foreach / call）。有的话行上就不能标编号结果。 */
  // 行在文档里的位置："1"、"2"、"6.1"——和命令行报告的 `origin` 是同一套写法。
$: rowKeys = steps.map((_, index) => String(index + 1));

  /**
   * 连续的鼠标移动折成一组（**只折显示**，`steps` 一个字节都不改）。
   *
   * 过滤时一律不折：过滤是在找"某一步"，把命中的行塞进折叠组里会让人以为它们没了。
   */
  $: foldRuns = filter
    ? steps.map(() => ({ kind: 'move' as const, head: -1, offset: 0, count: 0 }))
    : foldsOf(steps as readonly { type?: string }[]);
  /** 显示编号：折起来的一组占一个号（结果落行仍按 `rowKeys`，两套编号各管各的）。 */
  $: displayNo = displayNumbers(foldRuns);
  /** 哪些折叠组被点开了。默认全收起——四十行轨迹不该默认铺开。 */
  let moveOpen: Record<number, boolean> = {};
  /** 选中的是不是某个折叠组的题头（那它没有可改的字段，检查器换成只读卡片）。 */
  $: foldHeadSelected = childSel === null && isFoldHead(foldRuns, selected);
  /** 当前这一行的所有子步骤，按"条件成立 → 条件不符 / 循环体"的顺序摊平；childSel 是这个数组的下标。 */
  $: current = selectedPath ? stepAt(steps, selectedPath) ?? null : null;
  $: quickAddHost = quickAdd ? stepAt(steps, quickAdd.path) ?? null : null;
  $: currentOrigin = selectedPath ? originOfPath(steps, selectedPath) : '';
  $: currentCategory = current ? categoryOf(current.type) : null;
  $: totalNodes = allNodes(steps).length;
  /** 手工坐标按步骤对象取；路径只用于落盘，不在编辑过程中当身份。 */
  $: nodePositions = (() => {
    positionVersion;
    const map: Record<string, NodePosition> = {};
    for (const node of allNodes(steps)) {
      const position = nodePositionByStep.get(node.step);
      if (position) map[pathKey(node.path)] = position;
    }
    return map;
  })();
  const CATEGORY_ORDER: StepCategory[] = ['flow', 'loop', 'action'];

  function toggleMoveRun(index: number) {
    moveOpen = { ...moveOpen, [index]: !moveOpen[index] };
  }

  $: visibleSteps = filterSteps(steps, filter);
  /** 第几行之前有分组头：模板里要按行号查。 */
  $: sectionAt = new Set(sections.map((section) => section.at));
/**
 * 一行在文档里的位置："3"、`"6.1"`、`"6.e1"`。命令行报告的 `origin` 用的同一套写法，
 * 所以结果能直接落到这一行上——分组步展开多少次都不影响。
 *
 * `if` 的否则分支用 `.e` 前缀：否则里的第 1 步是 `6.e1`，引擎也是这么写的。
 */
function originOf(index: number, childIndex: number | null): string {
  if (childIndex === null) return rowKeys[index];
  const child = childrenOf(steps[index])[childIndex];
  if (!child) return rowKeys[index];
  return child.branch === 'else'
    ? `${rowKeys[index]}.e${child.index + 1}`
    : `${rowKeys[index]}.${child.index + 1}`;
}

/** 一个块的子步骤（两条分支一起），带分支与分支内下标；顺序就是界面上的顺序。 */
function childrenOf(step: FlowStep | undefined): { branch: BranchKey; index: number; step: FlowStep }[] {
  if (!step) return [];
  return branchesOf(step).flatMap((branch) =>
    branch.steps.map((child, index) => ({ branch: branch.key, index, step: child })),
  );
}

/** 当前选中的子步骤；选的是顶层行时返回 null。 */
function selectedChild(): { branch: BranchKey; index: number; step: FlowStep } | null {
  return childSel === null ? null : childrenOf(steps[selected])[childSel] ?? null;
}

/** 点号编号里，一条分支在整块里的起始偏移：`if` 的两条分支共用一个 childSel。 */
function branchOffset(index: number, branchIndex: number): number {
  return branchesOf(steps[index])
    .slice(0, branchIndex)
    .reduce((count, branch) => count + branch.steps.length, 0);
}
  /** 底部输出里的最后一条人话消息；失败与成功都写这里，不弹对话框。 */
  let notice: { text: string; bad: boolean } | null = null;
  // 只保留当前预览的 Blob；换步骤、文件或卸载时都要释放它。
  let preview: { url?: string; error?: string } = {};
  let previewRequest = 0;
  onDestroy(clearPreview);

  const history = createHistory<{json:string; sections:Section[]}>();
  const historyEntry = () => ({json:JSON.stringify(doc), sections:sections.map(section => ({...section}))});

  onMount(async () => {
    if (!desktop) {
      schema = schemaFrom(schemaText);
      return;
    }
    void loadSchema();
    void loadRecent();
    void loadLongPress();
    // 主题先落地再谈别的：晚一步，用户会先看到一帧默认纸色。
    try {
      document.documentElement.dataset.theme = await invoke<string>('theme');
    } catch {
      document.documentElement.dataset.theme = 'paper';
    }

    try {
      runtime = await invoke<RuntimeInfo>('runtime_info');
    } catch (e) {
      runtime = null;
      note(String(e), true);
      return;
    }
    // 命令行/双击带进来的文件直接打开，省掉一次"再点一下打开"。
    if (runtime.initialPath) await loadFrom(runtime.initialPath);
  });

  // 设置页里点"最近"的一条：它不自己打开文件，只发个事件回来，打开流程只有一处实现。
  async function onOpenPathRequest(event: Event): Promise<void> {
    const detail = (event as CustomEvent<string>).detail;
    if (typeof detail === 'string' && detail && await confirmDiscard()) {
      view = 'flow';
      await loadFrom(detail);
    }
  }

  onMount(() => {
    window.addEventListener('keymouse:open-path', onOpenPathRequest);
    const stops: (() => void)[] = [() => window.removeEventListener('keymouse:open-path', onOpenPathRequest)];
    let mounted = true;
    const keep = (p: Promise<() => void>) =>
      void p.then((unlisten) => mounted ? stops.push(unlisten) : unlisten()).catch(() => undefined);

    // 第二次启动（双击另一个流程文件）会被外壳拦下，转成这个事件：
    // 有未保存的改动就先问一句，问完再打开——和点「打开」走同一条路。
    keep(
      listen<string>('shell://open-external', async (event) => {
        if (!(await confirmDiscard())) return;
        await loadFrom(event.payload);
      }),
    );

    // 命令行的输出是一行一行来的：每行都收进面板，不在这里做解释。
    keep(
      listen<{ stream: string; line: string }>('shell://run-output', (event) => {
        // “执行中”是给 HUD 的开始行；主输出面板只保留完成行，免得每一步都出现两遍。
        const live = event.payload.line.startsWith('@keymouse-hud/v1 ') ||
          /^\s*\[\s*\d+(?:\s*\/\s*\d+)?\s*\]\s*执行中\s/.test(event.payload.line);
        if (!live) {
          lines = [...lines, event.payload];
          // 进度只从输出里读，不问命令行走别的通道：一条命令、一份事实。
          progress = parseRunProgress(event.payload.line) ?? progress;
        }
      }),
    );

    keep(
      listen<{ code: number | null; cancelled: boolean }>('shell://run-exit', (event) => {
        running = false;
        paused = false;
        progress = null;
        const { code, cancelled } = event.payload;
        void restoreAfterRun();
        void invoke('hide_hud').catch(() => undefined);

        // 录制共用同一条子进程通道：结束时该做的是"把刚录出来的文件打开"，
        // 而不是用播放的结论去解释一次录制。
        if (recordingPath) {
          const target = recordingPath;
          const elevated = recordMode === 'elevated';
          recordingPath = null;
          recordMode = null;
          void exitMini();
          // 提权录制时我们只拿到"启动器"的退出码：UAC 被拒是 1223，录制本身出错是 1/2/3。
          if (cancelled) note('这次录制被掐掉了，没有落盘', true);
          else if (elevated && code === 1223) note('UAC 被拒绝了，这一轮什么都没录', true);
          else if (code !== 0) note(`录制失败（退出码 ${code ?? '未知'}），未打开输出文件`, true);
          else void adoptRecording(target);
          return;
        }

        const run = playbackRun;
        playbackRun = null;
        if (!run) return;
        if (!cancelled && code === 1223) { note('管理员播放已取消。'); return; }

        // 结果从报告里读：报告按文档结构给出每一行的 origin，分组步展开多少次都落回同一行。
        // 读不到报告（老版本命令行、临时目录不可写）就保留空结果，比编一个更诚实。
        // 结论里那句"为什么"要用报告里第一步失败自己的说法，所以先读报告再下结论。
        void invoke<string>('read_run_report')
          .catch(() => '')
          .then((report) => finishRun(run, code, cancelled, report));
      }),
    );

    return () => { mounted = false; stops.forEach((stop) => stop()); };
  });

  // 界面里没接住的异常不该只留在 DevTools 里：推给外壳记进 editor-crash.log，
  // 用户报"它崩了"时至少有一条时间线可看。
  onMount(() => {
    const push = (what: string, detail: string) =>
      void invoke('log_error', { message: `${what}: ${detail}` }).catch(() => undefined);

    const onError = (event: ErrorEvent) => push('error', `${event.message} @ ${event.filename}:${event.lineno}`);
    const onRejection = (event: PromiseRejectionEvent) => push('unhandled', String(event.reason));


    /*
      右键菜单：WebView2 自带一张"返回/刷新/打印"的原生菜单，不拦住就会盖在
      我们的菜单上面。应用里没有需要浏览器原生菜单的地方（粘贴走 Ctrl+V）。
    */
    const blockNativeMenu = (event: MouseEvent) => event.preventDefault();
    document.addEventListener('contextmenu', blockNativeMenu);
    document.addEventListener('selectionchange', refreshOutputSelection);
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      document.removeEventListener('contextmenu', blockNativeMenu);
      document.removeEventListener('selectionchange', refreshOutputSelection);
    };
  });


/**
 * 窗口标题跟着文件和脏标记走：任务栏上光看「KeyMouse 流程编辑器」分不出开的是哪一份，
 * 切换窗口时更要紧。标题里不放完整路径——路径已经在上方那一行显示着。
 */
$: syncTitle(doc, path, dirty || hasChildDirty);

  // 右侧检查器的内容跟着选中的行走；分组步骤选中的是它自己，不是子步骤。
  $: currentShot = current?.shot ?? null;
  // 选中带证据的步骤时才去读那张图；没存过盘就没有可比对的相对路径。
  $: void loadPreview(currentShot, path, documentEpoch);
  $: fileLabel = path ? baseName(path) : '未命名流程';
  $: canSave = doc !== null && dirty;

  /** 记一条"刚才发生了什么"。成功的消息只落到底部那行，失败了才把输出面板展开——
   *  轻提醒优先：打开一个文件不该在屏幕上多出一块面板。 */
  function note(text: string, bad = false) {
    notice = { text, bad };
    if (bad) outputOpen = true;
  }

  function clearPreview() {
    ++previewRequest;
    if (preview.url) URL.revokeObjectURL(preview.url);
    preview = {};
  }

  async function loadPreview(shot: string | null, flowPath: string | null, epoch: number) {
    clearPreview();
    if (!shot || !flowPath) return;
    const request = previewRequest;
    try {
      const bytes = await invoke<ArrayBuffer>('read_shot', { flowPath, shot });
      if (request !== previewRequest || epoch !== documentEpoch) return;
      preview = { url: URL.createObjectURL(new Blob([bytes], { type: 'image/png' })) };
    } catch (e) {
      if (request === previewRequest && epoch === documentEpoch) preview = { error: String(e) };
    }
  }

  /** 用系统看图程序打开 / 在资源管理器里定位。路径由外壳算，这里不拼。 */
  async function openShot(shot: string, reveal: boolean) {
    try {
      const { openPath, revealItemInDir } = await import('@tauri-apps/plugin-opener');
      const full = await invoke<string>('shot_file', { flowPath: path, shot });
      if (reveal) await revealItemInDir(full);
      else await openPath(full);
    } catch (e) {
      note(`打不开证据图：${String(e)}`, true);
    }
  }

  function baseName(full: string): string {
    const cut = Math.max(full.lastIndexOf('\\'), full.lastIndexOf('/'));
    return cut >= 0 ? full.slice(cut + 1) : full;
  }

  function emptyDocument(): FlowDocument {
    return {
      format: 'keymouse-flow',
      version: 1,
      recordedAt: new Date().toISOString(),
      steps: [],
    };
  }

  /** 只认 steps 是数组；别的字段原样留着，保存时一起写回去。 */
  function adopt(json: unknown): FlowDocument {
    if (!json || typeof json !== 'object') throw new Error('文件里不是 JSON 对象');
    const candidate = json as FlowDocument;
    if (!Array.isArray(candidate.steps)) throw new Error('这份文件没有 steps 数组，不像是流程');
    return candidate;
  }

  // ---------------------------------------------------------------- 自由布局
  //
  // 坐标是"编辑器视图"的一部分，不写进流程 JSON：流程文件仍然只有语义步骤，
  // 命令行/回放不会因为换一台机器而改变。这里把坐标按文件路径存在浏览器本机，
  // 打开同一份文件时恢复；拖节点本身不会把文档标成未保存。

  function layoutStorageKey(filePath: string | null): string {
    return `keymouse.layout.v1:${filePath ?? '<untitled>'}`;
  }

  function readStoredPositions(filePath: string | null): Record<string, NodePosition> {
    try {
      if (typeof localStorage === 'undefined') return {};
      const raw = localStorage.getItem(layoutStorageKey(filePath));
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const result: Record<string, NodePosition> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (!value || typeof value !== 'object') continue;
        const candidate = value as { x?: unknown; y?: unknown };
        if (typeof candidate.x !== 'number' || typeof candidate.y !== 'number') continue;
        if (!Number.isFinite(candidate.x) || !Number.isFinite(candidate.y)) continue;
        result[key] = { x: candidate.x, y: candidate.y };
      }
      return result;
    } catch {
      return {};
    }
  }

  /** 换文件时把本机坐标挂回当前步骤对象；路径下标只是落盘时的键，不是编辑时的身份。 */
  function seedStoredPositions(filePath: string | null, nextSteps: FlowStep[]) {
    nodePositionByStep = new WeakMap();
    const stored = readStoredPositions(filePath);
    for (const node of allNodes(nextSteps)) {
      const position = stored[pathKey(node.path)];
      if (position) nodePositionByStep.set(node.step, position);
    }
    positionVersion += 1;
  }

  function persistPositions() {
    try {
      if (typeof localStorage === 'undefined') return;
      const map: Record<string, NodePosition> = {};
      for (const node of allNodes(steps)) {
        const position = nodePositionByStep.get(node.step);
        if (position) map[pathKey(node.path)] = position;
      }
      const key = layoutStorageKey(path);
      if (Object.keys(map).length === 0) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(map));
    } catch {
      // 本机布局坏了不该挡住保存流程本身。
    }
  }

  function handleFreeMove(moves: { path: NodePath; x: number; y: number }[]) {
    for (const move of moves) {
      const step = stepAt(steps, move.path);
      if (!step) continue;
      nodePositionByStep.set(step, { x: move.x, y: move.y });
    }
    positionVersion += 1;
    persistPositions();
  }

  function resetNodeLayout() {
    nodePositionByStep = new WeakMap();
    positionVersion += 1;
    edgePorts = {};
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(layoutStorageKey(path));
        localStorage.removeItem(portsStorageKey(path));
      }
    } catch {
      // 同 persistPositions：读不到就算了。
    }
    fitToken += 1;
    note('已按自动布局整理，连线接口恢复自动');
  }

  function toggleFreeLayout() {
    freeLayout = !freeLayout;
    fitToken += 1;
    note(freeLayout ? '自由布局：拖动节点只改位置' : '结构视图：拖动节点改顺序');
  }

  // ---------------------------------------------------------------- 连线接口
  //
  // 端点位置也只是编辑器视图：不写进流程 JSON，按文件路径存在本机。
  // 自动接口由两个节点的夹角决定；用户拖过的一端才写进 edgePorts。

  function portsStorageKey(filePath: string | null): string {
    return `keymouse.ports.v1:${filePath ?? '<untitled>'}`;
  }

  function readStoredPorts(filePath: string | null): Record<string, EdgePorts> {
    try {
      if (typeof localStorage === 'undefined') return {};
      const raw = localStorage.getItem(portsStorageKey(filePath));
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const result: Record<string, EdgePorts> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (!value || typeof value !== 'object') continue;
        const ports: EdgePorts = {};
        for (const end of ['from', 'to'] as const) {
          const candidate = (value as Record<string, unknown>)[end];
          if (!candidate || typeof candidate !== 'object') continue;
          const port = candidate as { side?: unknown; t?: unknown };
          if (!isPortSide(port.side) || typeof port.t !== 'number' || !Number.isFinite(port.t)) continue;
          ports[end] = { side: port.side, t: Math.min(0.92, Math.max(0.08, port.t)) };
        }
        if (ports.from || ports.to) result[key] = ports;
      }
      return result;
    } catch {
      return {};
    }
  }

  /** 结构编辑会让路径键过期；只保留当前图里真实存在的边。 */
  function prunePorts(ports: Record<string, EdgePorts>, nextSteps: FlowStep[]): Record<string, EdgePorts> {
    const live = new Set(buildGraph(nextSteps).map(graphEdgeKey));
    const result: Record<string, EdgePorts> = {};
    for (const [key, value] of Object.entries(ports)) {
      if (!live.has(key)) continue;
      if (!value.from && !value.to) continue;
      result[key] = value;
    }
    return result;
  }

  function seedStoredPorts(filePath: string | null, nextSteps: FlowStep[]) {
    edgePorts = prunePorts(readStoredPorts(filePath), nextSteps);
  }

  function persistPorts() {
    try {
      if (typeof localStorage === 'undefined') return;
      const current = prunePorts(edgePorts, steps);
      const key = portsStorageKey(path);
      if (Object.keys(current).length === 0) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(current));
      // 内存里也顺手清掉过期键，避免反复编辑后越积越多。
      edgePorts = current;
    } catch {
      // 本机视图数据坏了不该挡住流程本身。
    }
  }

  function handlePortChange(key: string, end: 'from' | 'to', port: EdgePort) {
    const previous = edgePorts[key] ?? {};
    edgePorts = { ...edgePorts, [key]: { ...previous, [end]: port } };
    persistPorts();
    note(`已改${end === 'from' ? '起点' : '终点'}接口（${port.side}）`);
  }

  function handlePortReset(key: string) {
    if (!(key in edgePorts)) return;
    const next = { ...edgePorts };
    delete next[key];
    edgePorts = next;
    persistPorts();
    note('已恢复自动接口');
  }

  function useDocument(next: FlowDocument, filePath: string | null) {
    documentEpoch += 1;
    homeOpen = false;
    editorView = 'list';
    canvasVisited = false;
    discardChildSessions();
    childDirty = {};
    normalizeKeySteps(next.steps);
    documents.open(next);
    history.reset();
    path = filePath;
    seedStoredPositions(filePath, next.steps);
    seedStoredPorts(filePath, next.steps);
    selected = 0;
    childSel = null;
    selection.clear();
    openRuns = [];
    fitToken += 1;
    paletteOpen = false;
    // 换文件时把上一份的运行痕迹清掉；否则新画布会挂着旧报告的 ✓/✗。
    clearRunResults();
    progress = null;
    dirty = filePath === null;
    savedJson = JSON.stringify(next);
    // 分组是跟着文件走的：换了一份文件就换一套分组头。异步捞，捞不到就先空着。
    void loadSections();
  }

  /** 把路径记进"最近打开"，失败就算了——记不住不该挡住干活。 */
  /** 读一次"最近打开"。外壳打不开账本时安静地空着，空状态里就不显示这一块。 */
  async function loadRecent() {
    try {
      recent = await invoke<string[]>('recent_files');
    } catch {
      recent = [];
    }
  }

  /** 长按阈值存在账本里；外壳读不到就用缺省值，别让界面因此起不来。 */
  async function loadLongPress() {
    try {
      longPressMs = await invoke<number>('long_press_ms');
    } catch {
      longPressMs = 500;
    }
  }

  /** 改长按阈值：外壳会把越界的值夹回 [150, 3000]，然后用它的返回值覆盖本地。 */
  async function saveLongPress(ms: number) {
    try {
      longPressMs = await invoke<number>('save_long_press_ms', { ms });
      note(`长按识别改成 ${longPressMs} 毫秒`);
    } catch (e) {
      note(String(e), true);
    }
  }


  async function rememberPath(filePath: string) {
    try {
      recent = await invoke<string[]>('remember_recent', { path: filePath });
    } catch {
      /* 账本写不进去不是用户的问题 */
    }
  }

  async function loadFrom(filePath: string) {
    busy = true;
    try {
      const file = await invoke<{ path: string; text: string; json: unknown }>('open_flow', { path: filePath });
      useDocument(adopt(file.json), file.path);
      note(`打开 ${file.path}`);
      void rememberPath(file.path);
    } catch (e) {
      note(String(e), true);
    } finally {
      busy = false;
    }
  }

  async function newFlow() {
    if (!(await confirmDiscard())) return;
    useDocument(emptyDocument(), null);
    dirty = true;
    note('新建了一份空流程：先加一步，再保存');
  }

  async function openFlow() {
    if (!(await confirmDiscard())) return;
    try {
      const picked = await open({ filters: [{ name: '流程', extensions: ['json'] }], multiple: false });
      if (typeof picked === 'string') await loadFrom(picked);
    } catch (e) {
      note(String(e), true);
    }
  }

  async function openSample() {
    if (!(await confirmDiscard())) return;
    const base = runtime?.repoRoot;
    if (!base) {
      useDocument(adopt(structuredClone(example)), null);
      note(desktop ? '已打开示例副本；保存可保留这份流程。' : '已打开示例副本，可以查看和编辑步骤。');
      return;
    }
    await loadFrom(`${base}\\samples\\demo-flow.json`);
  }

  async function saveFlow(): Promise<void> {
    if (!doc) return;
    if (!path) {
      await saveAs();
      return;
    }
    busy = true;
    try {
      await invoke('save_flow', { path, text: serialize() });
      dirty = false;
      savedJson = JSON.stringify(doc);
      note(`已保存 ${path}`);
    } catch (e) {
      note(String(e), true);
    } finally {
      busy = false;
    }
  }

  async function saveAs(): Promise<void> {
    if (hasChildDirty) { note('请先保存展开的子流程，再另存父流程', true); return; }
    if (!doc) return;
    try {
      const picked = await save({
        filters: [{ name: '流程', extensions: ['json'] }],
        defaultPath: path ?? 'flow.json',
      });
      if (typeof picked !== 'string') return;
      await invoke('save_flow', { path: picked, text: serialize() });
      path = picked;
      dirty = false;
      savedJson = JSON.stringify(doc);
      // 刚换了落盘位置：把这一套分组头和画布坐标记到新路径名下。
      persistSections();
      persistPositions();
      persistPorts();
      note(`已保存 ${picked}`);
    } catch (e) {
      note(String(e), true);
    }
  }

  /** 写盘用的文本：2 空格缩进 + 末尾换行，与命令行读写的格式一致。 */
  function serialize(): string {
    return JSON.stringify(doc, null, 2) + '\n';
  }

  /** 会丢东西的动作才问一句；别的一律写进底部输出。 */
  async function confirmDiscard(): Promise<boolean> {
    if (!dirty && !hasChildDirty) return true;
    if (!desktop) return window.confirm('这份流程还没保存，继续会丢掉改动。');
    const { ask } = await import('@tauri-apps/plugin-dialog');
    return await ask(hasChildDirty ? '展开的子流程还有改动未保存，继续会丢掉这些改动。请在子流程区域保存。' : '这份流程还没保存，继续会丢掉改动。', {
      title: '还没保存',
      kind: 'warning',
      okLabel: '丢掉改动',
      cancelLabel: '回去保存',
    });
  }

  /**
   * 试运行与播放。
   *
   * 两条路都要求"已经存成文件"：命令行读的是磁盘上的 JSON，界面里改到一半的东西
   * 它看不见。与其在后台偷偷写一份临时文件、让报错里的行号对不上界面，不如直接说清楚。
   */
  async function startRun(dryRun: boolean, elevated = false): Promise<void> {
    if (!desktop || (homeOpen && doc)) return;
  /**
   * 第一条缺必填项的步骤（顶层与分组里的都算）。播放前用它拦一下，别让命令行去报错。
   * 判据是 missingOf（lib/steps.ts），与抽屉顶部那句「还缺 …」同源。
   */
  function firstIncomplete(): {
    path: NodePath;
    label: string;
    missing: string[];
    origin: string;
  } | null {
    for (const node of allNodes(steps)) {
      const lack = missingOf(node.step);
      if (lack.length > 0) {
        return {
          path: node.path,
          label: stepTitle(node.step.type),
          missing: lack,
          origin: originOfPath(steps, node.path),
        };
      }
    }
    return null;
  }

    if (!doc) {
      note('先打开或新建一个流程', true);
      return;
    }
    if (busy || running) return;
    if (hasChildDirty) {
      note('展开的子流程尚未保存：请先在子流程区域保存，再运行父流程', true);
      return;
    }

    // 缺必填项时播放必然中途失败，先在这里说清楚，并把那一行选中。
    // 试运行不拦——它就是拿来试的，命令行会把缺哪一项原样报出来。
    if (!dryRun) {
      const incomplete = firstIncomplete();
      if (incomplete) {
        note(
          `第 ${incomplete.origin} 步（${incomplete.label}）还缺 ${incomplete.missing.join('、')}：补齐再播放，或者先按 Ctrl+Enter 试运行看看`,
          true,
        );
        void revealStep(incomplete.path);
        return;
      }
    }

    // 命令行只认文件，但"加两步试试"不该被逼着先存盘：没路径或改过没保存时，
    // 把当前编辑内容写成临时副本去跑，绝不覆盖正在编辑的文件。
    let target = path;
    const scratch = !path || dirty;
    // call 路径相对于父文件；临时副本会改变其目录，不能悄悄换到临时目录查找。
    if (scratch && allNodes(steps).some((node) => node.step.type === 'call')) {
      note('包含子流程调用：请先保存父流程，再试运行或播放，以保留相对路径', true);
      return;
    }
    const run: RunSnapshot = { sequence: ++runSequence, epoch: documentEpoch, steps, dry: dryRun };
    if (scratch) {
      try {
        target = await invoke<string>('write_scratch_flow', { text: serialize() });
      } catch (e) {
        note(`写不了临时副本：${e}`, true);
        return;
      }
    }
    if (run.sequence !== runSequence || run.epoch !== documentEpoch || run.steps !== steps) return;

    lines = [];
    clearRunResults();
    progress = null;
    outputOpen = true;

    if (dryRun) {
      busy = true;
      note(runHint(true) + (scratch ? '（跑的是临时副本，磁盘上的文件没动）' : ''));
      try {
        const result = await invoke<{ code: number | null; cancelled: boolean }>('validate_flow', {
          path: target,
        });
        // 试运行也是 `run --dry-run --report`，报告一样会写出来；不读它的话，
        // 行上没有结果，结论里也只有"退出码 3"这种没有下文的话。
        const report = await invoke<string>('read_run_report').catch(() => '');
        finishRun(run, result.code, result.cancelled, report);
      } catch (e) {
        note(`试运行没起来：${e}`, true);
      } finally {
        busy = false;
      }
      return;
    }

    try {
      // 先准备日志窗并最小化主窗口，再启动命令行：流程可能 100ms 就失败退出，
      // 反过来做会出现“退出了以后日志窗才冒出来”的鬼影。
      playbackRun = run;
      running = true;
      paused = false;
      await invoke('show_hud').catch((e) => note(`日志窗没起来：${e}`, true));
      await minimizeForRun();
      await invoke('run_flow', { path: target, elevated });
      if (playbackRun === run) note(runHint(false) + (scratch ? '（跑的是临时副本，磁盘上的文件没动）' : ''));
    } catch (e) {
      playbackRun = null;
      running = false;
      note(`播放没起来：${e}`, true);
      await restoreAfterRun();
      void invoke('hide_hud').catch(() => undefined);
    }
  }

  /** 暂停中：命令行停在下一步之前（命名事件 `Local\KeyMouse-pause-<pid>`），按钮因此变成「继续」。 */
  let paused = false;

  /** 暂停/继续。真正的停点在命令行那边，这里只按一下那个开关。 */
  async function togglePause(): Promise<void> {
    try {
      await invoke('pause_flow', { paused: !paused });
      paused = !paused;
      note(paused ? '已暂停：下一步还没发出去。' : '继续。');
    } catch (e) {
      note(`暂停不了：${e}`, true);
    }
  }

  async function stopRun(): Promise<void> {
    // 录制不是"杀进程"能收尾的：得让它自己走到写文件那一步，所以先发停止键，
    // 外壳里 3 秒还没退才兜底杀（见 record.rs）。
    void exitMini();
    // 提权录制：那个进程的权限比外壳高，UIPI 不许我们往里送键，也杀不掉它。
    // 这里只能如实告诉用户按什么，别假装停下来了。
    if (recordingPath && recordMode === 'elevated') {
      note('提权录制只能你自己停：按 Ctrl+Alt+Q，或连按两次 Esc。', true);
      return;
    }
    try {
      if (recordingPath) await invoke('record_stop');
      else await invoke('run_cancel');
    } catch (e) {
      note(`停不下来：${e}`, true);
    }
  }

  /**
   * 录制。
   *
   * 默认不自我提权：钩子看得见与自己同级或更低权限的窗口，提权窗口上的点击录不到，
   * 要录那些窗口，需要用户显式选择提权录制。
   *
   * 普通录制由外壳注册 Ctrl+Alt+Q，走命名事件通知命令行写盘，
   * 不依赖前台焦点或注入的停止键。
   */
  async function startRecord(kind: RecordingKind, elevated = false): Promise<void> {
    recordMenuOpen = false;
    if (!runtime?.cliPath) {
      note('这台机器上没找到命令行 KeyMouse.exe', true);
      return;
    }
    if (busy || running) {
      note('正在跑一条流程，先停止再录', true);
      return;
    }

    if (!(await confirmDiscard())) return;
    recordingKind = kind;
    const label = recordingLabels[kind];
    const { save } = await import('@tauri-apps/plugin-dialog');
    const target = await save({
      title: `保存${elevated ? '管理员' : ''}${label}`,
      defaultPath: path ? path.replace(/\.json$/i, `-${label}.json`) : `${label}.json`,
      filters: [{ name: '流程', extensions: ['json'] }],
    });
    if (!target) return;

    lines = [];
    runSequence += 1;
    clearRunResults();
    progress = null;
    outputOpen = true;
    recordingPath = target;
    recordMode = elevated ? 'elevated' : 'self';
    running = true;
    try {
      await minimizeForRun(); // 确认保存位置后、安装录制钩子前让开主窗口。
      await invoke(elevated ? 'record_flow_elevated' : 'record_flow', { outPath: target, durationMs: 0, mode: kind });
      if (recordingPath === target) note(`${label}：${elevated ? 'UAC 确认后开始，' : ''}按 Ctrl+Alt+Q 停止`);
    } catch (e) {
      running = false;
      recordingPath = null;
      recordMode = null;
      await restoreAfterRun();
      void invoke('hide_hud').catch(() => undefined);
      note(`录制没起来：${e}`, true);
    }
  }

  /**
   * 缩成一条细带（外壳负责改窗口，界面只负责换一屏）。
   *
   * 收不起来不算录制失败：那条带子是本轮的"顺手"，录制本身还在跑，
   * 所以只写一行提示。
   */
  /** 缩成一条细带（旧路径）。录制 HUD 接管后不再用，保留给老版本外壳的说明。 */
  async function enterMini(): Promise<void> {
    miniSince = Date.now();
    miniElapsed = 0;
    mini = true;
    if (ticker) clearInterval(ticker);
    ticker = setInterval(() => {
      miniElapsed = Math.floor((Date.now() - miniSince) / 1000);
    }, 500);
    try {
      await invoke('enter_mini');
    } catch (e) {
      note(`窗口缩不小：${e}（「停止」还在工具栏上）`, true);
    }
  }

  /** 拖动细带：交给外壳挪窗口，界面自己不改位置。 */
  async function dragMini(event: PointerEvent): Promise<void> {
    event.preventDefault();
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().startDragging();
  }

  /** 还原成两栏。录制结束、用户主动停止、或录制进程自己退出时都要走一遍。 */
  async function exitMini(): Promise<void> {
    if (!mini) return;
    mini = false;
    if (ticker) {
      clearInterval(ticker);
      ticker = null;
    }
    try {
      await invoke('leave_mini');
    } catch {
      // 还原失败（极少数：窗口已被关掉）不算问题，下次进入时会重新记原样。
    }
  }

  /** 录制结束后把文件读进来；读不出来就把原因摆出来，别让人对着一份空流程猜。 */
  async function adoptRecording(target: string): Promise<void> {
    busy = true;
    try {
      const file = await invoke<{ path: string; text: string; json: unknown }>('open_flow', {
        path: target,
      });
      useDocument(adopt(file.json), file.path);
      // 刚录出来的文件就是它本来的样子，没有未保存的改动。
      dirty = false;
      if (!file.json || !doc?.steps.length) { note('本次没有录到动作，已打开原稿'); return; }
    } catch (e) {
      note(`录制结束了，但没读到文件：${e}`, true);
    } finally { busy = false; }
  }

  function rowNumber(index: number): string {
    // 折起来的移动组占一个号，后面的行跟着前移；没有折叠时就是 1、2、3。
    return String(displayNo[index] ?? index + 1);
  }

  function targetOf(step: FlowStep): FlowTarget {
    return step.target ?? {};
  }

  /**
   * 「+ 更多」里按用途分组列出剩下的步骤种类。
   *
   * 判据是"这个类型在不在工具栏上"，**不是"这个组叫不叫常用"**：早先按组名排除，
   * `切换窗口`（`focus`，组是常用）就既不在工具栏、也不在「+ 更多」里，
   * 整个界面上根本没有地方能加它。以后往 `常用` 组里再加类型也不会再漏。
   */
  $: quickTypes = new Set<string>(QUICK_TYPES);
  $: moreGroups = [...new Set(STEP_TEMPLATES.map((t) => t.group))].filter((g) =>
    STEP_TEMPLATES.some((t) => t.group === g && !quickTypes.has(t.type))
  );

  // ── 撤销 / 重做 ────────────────────────────────────────

  /** 记一份"改之前的文档"。任何会改 steps 的动作都先调它。 */
  function snapshot() {
    if (doc) history.record(historyEntry);
  }

  function snapshotEdit(key: string) {
    if (doc) history.record(historyEntry,key);
  }

  function restore(json: string) {
    const next = JSON.parse(json) as FlowDocument;
    normalizeKeySteps(next.steps ?? []);
    documents.open(next);
    clearRunResults();
    selected = Math.min(selected, Math.max(steps.length - 1, 0));
    const invalidPrimary = selectedPath && !stepAt(steps, selectedPath);
    selection.retain(steps);
    if (invalidPrimary) {
      selected = selectedPath?.[0]?.index ?? 0;
      childSel = selectedPath && selectedPath.length > 1 ? selectedPath[1].index : null;
    }
    // 撤销回到保存那一刻，脏标记就该跟着消失——否则用户明明回到了存盘状态，
    // 关窗还要被问一句要不要保存。
    dirty = json !== savedJson;
  }

  function undo() {
    if (hasChildDirty) { note('请先保存展开的子流程，再撤销父流程', true); return; }
    if (!doc) return;
    const previous = history.undo(historyEntry);
    if (!previous) return;
    restore(previous.json); sections = previous.sections; persistSections(); note('撤销了一步');
  }

  function redo() {
    if (hasChildDirty) { note('请先保存展开的子流程，再重做父流程', true); return; }
    if (!doc) return;
    const next = history.redo(historyEntry);
    if (!next) return;
    restore(next.json); sections = next.sections; persistSections(); note('重做了一步');
  }

  $: ({canUndo, canRedo} = $history);

  // ── 步骤的增删与排序 ───────────────────────────────────

  function applySteps(next: FlowStep[], shift?: { kind: 'insert' | 'delete'; at: number }) {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    if (!doc) return;
    snapshot();
    documents.replaceSteps(next);
    // 插入/删除一行时，它后面的分组头要跟着挪一格，否则分组会自己"吞"掉一行。
    if (shift?.kind === 'insert') sections = shiftAfterInsert(sections, shift.at);
    if (shift?.kind === 'delete') sections = shiftAfterDelete(sections, shift.at);
    persistSections();
    touch();
  }

  // ── 分组（纯界面，不进 JSON）────────────────────────────

  /** 换文件时把这份文件的分组捞回来；没有文件（还没保存）就空着。 */
  let sectionsRevision = 0;
  async function loadSections() {
    const revision = ++sectionsRevision;
    sections = [];
    if (!path) return;
    try {
      const list = (await invoke('load_sections', { path })) as Section[];
      if (revision === sectionsRevision) sections = normalizeSections(list, steps.length);
    } catch {
      // No ledger is valid; retain the current document’s state.
    }
  }

  /** 把当前分组写回账本。没有文件路径时只留在内存里——存不了就别假装存了。 */
  function persistSections() {
    const revision = ++sectionsRevision;
    sections = normalizeSections(sections, steps.length);
    if (!path) return;
    void invoke<Section[]>('save_sections', { path, sections })
      .then((next) => {
        if (revision === sectionsRevision) sections = normalizeSections(next, steps.length);
      })
      .catch(() => undefined);
  }

  /** 在选中这一行前面开一组。已经有头就不再重复开（只改名）。 */
  function makeSection(index: number) {
    sections = normalizeSections(addSection(sections, index, `分组 ${sections.length + 1}`), steps.length);
    persistSections();
    note('从这一行开始分了一组：双击组名可以改');
  }

  /** 取消这一组：只去掉那条分隔线，步骤一个都不动。 */
  function dropSection(index: number) {
    sections = removeSection(sections, index);
    persistSections();
    note('去掉了这一组的分隔线，步骤没动');
  }

  function beginRename(index: number) {
    renaming = index;
    draftTitle = sections.find((section) => section.at === index)?.title ?? '';
  }

  function commitRename() {
    if (renaming === null) return;
    const at = renaming;
    const title = draftTitle.trim();
    renaming = null;
    if (!title) return;
    sections = sections.map((section) => (section.at === at ? { ...section, title } : section));
    persistSections();
  }

  function renameKey(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitRename();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      renaming = null;
      draftTitle = '';
    }
  }

  // ── 拖分组头：整段移动（pointermove 按帧合并）──────────────

  /**
   * 高频 `pointermove` 直接改状态会把整棵树每帧画好几遍。这里只记最新坐标，
   * 真正算"压到第几行"放到下一帧做，一帧最多一次。
   */
  let dragFrame = 0;
  let dragPoint: { x: number; y: number } | null = null;

  function startSectionDrag(at: number, event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    sectionDrag = { at, before: at };
    window.addEventListener('pointermove', onSectionDragMove);
    window.addEventListener('pointerup', endSectionDrag, { once: true });
    window.addEventListener('pointercancel', endSectionDrag, { once: true });
  }

  function onSectionDragMove(event: PointerEvent) {
    dragPoint = { x: event.clientX, y: event.clientY };
    if (dragFrame) return;
    dragFrame = requestAnimationFrame(() => {
      dragFrame = 0;
      if (!dragPoint || !sectionDrag) return;
      sectionDrag = { at: sectionDrag.at, before: rowAtPoint(dragPoint) };
    });
  }

  /** 鼠标底下是第几行（用行元素上的 data-row-index，不猜坐标）。 */
  function rowAtPoint(point: { x: number; y: number }): number | null {
    const element = document.elementFromPoint(point.x, point.y);
    const holder = element?.closest('[data-row-index]');
    const raw = holder?.getAttribute('data-row-index');
    return raw === null || raw === undefined ? null : Number(raw);
  }

  function endSectionDrag() {
    window.removeEventListener('pointermove', onSectionDragMove);
    if (dragFrame) {
      cancelAnimationFrame(dragFrame);
      dragFrame = 0;
    }
    const drag = sectionDrag;
    sectionDrag = null;
    dragPoint = null;
    if (!drag || drag.before === null || !doc) return;
    const moved = moveSection(steps, sections, drag.at, drag.before);
    if (moved.steps === steps) return;
    snapshot();
    documents.replaceSteps(moved.steps);
    if (moved.sections !== sections) sections = moved.sections;
    persistSections();
    touch();
    note('把这一组挪过去了：组里的步骤跟着一起走');
  }

  // ── 长按 ──────────────────────────────────────────────

  /**
   * 长按识别：按住一行超过 `longPressMs` 就打开这一行的菜单。
   * 鼠标和 `Enter` 共用一套计时器——短按仍然是"选中/展开"，长按才出菜单。
   */
  let pressTimer: ReturnType<typeof setTimeout> | null = null;
  let pressOrigin = { x: 0, y: 0 };

  function cancelPress() {
    if (pressTimer !== null) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
  }

  function startPress(index: number, event: PointerEvent, keyboard = false) {
    if (!keyboard && event.button !== 0) return;
    cancelPress();
    pressOrigin = keyboard ? { x: 0, y: 0 } : { x: event.clientX, y: event.clientY };
    pressTimer = setTimeout(() => {
      pressTimer = null;
      openRowMenuAt(index, pressOrigin);
    }, longPressMs);
  }

  /** 键盘长按：按住 Enter 超过阈值，同样打开这一行的菜单。 */
  function startKeyboardPress(index: number) {
    cancelPress();
    pressOrigin = { x: 0, y: 0 };
    pressTimer = setTimeout(() => {
      pressTimer = null;
      openRowMenuAt(index, pressOrigin);
    }, longPressMs);
  }

  function onKeyUp(event: KeyboardEvent) {
    if (event.key === 'Enter') cancelPress();
  }

  /** 手指/鼠标挪开一点就当没按过——拖拽排序和长按不能互相抢。 */
  function maybeCancelPress(event: PointerEvent) {
    if (pressTimer === null) return;
    if (Math.abs(event.clientX - pressOrigin.x) > 6 || Math.abs(event.clientY - pressOrigin.y) > 6) cancelPress();
  }


  /**
   * 点中"连续操作"卡片时要选中整段：删除、复制、拖动因此天然按组生效，
   * 不需要给画布再加一套"组"的编辑原语。已经展开的组头是普通节点，只选它自己。
   */
  function groupAt(path: NodePath): NodePath[] {
    if (openRuns.includes(pathKey(path))) return [path];
    const run = runAtHead(steps, path);
    return run ? run.paths : [path];
  }

  /** 展开一段连续操作：组里每一步都铺回自己的卡片；收起时选中只剩组头。 */
  function toggleRun(head: NodePath) {
    const key = pathKey(head);
    const run = runAtHead(steps, head);
    const closing = openRuns.includes(key);
    openRuns = closing ? openRuns.filter((item) => item !== key) : [...openRuns, key];
    applySelection([head], head);
    note(closing
      ? '已收起连续操作'
      : `已展开连续操作：${run ? run.paths.length : 0} 步`);
  }

  /** 选中一个画布节点；路径失效时收起抽屉，不指向空气。 */
  function selectPath(path: NodePath | null, additive = false, range = false) {
    paletteOpen = false;
    quickAdd = null;
    if (!path) {
      applySelection([], null);
      return;
    }
    if (range && selectedPath) {
      const nodes = allNodes(steps);
      const from = nodes.findIndex((node) => samePath(node.path, selectedPath));
      const to = nodes.findIndex((node) => samePath(node.path, path));
      if (from >= 0 && to >= 0) {
        const [start, end] = from < to ? [from, to] : [to, from];
        const paths: NodePath[] = [];
        for (const node of nodes.slice(start, end + 1)) {
          for (const member of groupAt(node.path)) {
            if (!paths.some((item) => samePath(item, member))) paths.push(member);
          }
        }
        applySelection(paths, path);
        return;
      }
    }
    if (!additive) {
      applySelection(groupAt(path), path);
      return;
    }
    const group = groupAt(path);
    const exists = group.every((member) => selectedPaths.some((item) => samePath(item, member)));
    if (exists) {
      const paths = selectedPaths.filter((item) => !group.some((member) => samePath(member, item)));
      const primary = selectedPath && !group.some((member) => samePath(member, selectedPath))
        ? selectedPath
        : paths[paths.length - 1] ?? null;
      applySelection(paths, primary);
      return;
    }
    const paths = [...selectedPaths];
    for (const member of group) {
      if (!paths.some((item) => samePath(item, member))) paths.push(member);
    }
    applySelection(paths, path);
  }

  function applySelection(paths: NodePath[], primary: NodePath | null) {
    selection.select(paths, primary);
    selected = primary?.[0]?.index ?? 0;
    childSel = primary && primary.length > 1 ? primary[1].index : null;
  }

  /** 多选恰好是一段连续操作时，抽屉用一句人话代替"已选 N 个节点"。 */
  $: selectedRun = selectedPaths.length >= MIN_RUN ? runSelection(steps, selectedPaths) : null;

  /** 画布四向入口：记下待插入位置，再打开同一个添加面板。 */
  function openQuickAdd(path: NodePath, position: 'before' | 'after') {
    selectPath(path);
    quickAdd = { path, position };
    paletteOpen = true;
  }

  function togglePalette() {
    paletteOpen = !paletteOpen;
    if (!paletteOpen) quickAdd = null;
  }

  /** 在选中节点之后插一步；选中块节点时进它的第一条分支（条件成立/循环体）。 */
  async function addStep(type: StepType) {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    if (!doc) await newFlow();
    if (!doc) return;
    const fresh = makeStep(type);
    const host = current;
    const hostPath = selectedPath;
    let next = steps;
    let target: NodePath;

    if (quickAdd && stepAt(steps, quickAdd.path)) {
      // 四向箭头永远插成同父、同分支的兄弟节点：它表达的是"加在下一步"，
      // 不是"进这个块"。选中块时普通的 ＋ 添加仍然走下面的分支逻辑。
      const anchor = quickAdd.path;
      const parent = anchor.slice(0, -1);
      const last = anchor[anchor.length - 1];
      const index = last.index + (quickAdd.position === 'after' ? 1 : 0);
      const anchorStep = stepAt(steps, anchor);
      next = insertAt(steps, parent, last.branch, index, fresh);
      target = [...parent, { branch: last.branch, index }];
      note(`在「${anchorStep ? stepTitle(anchorStep.type) : '这一步'}」${quickAdd.position === 'before' ? '前面' : '后面'}加了一步${missingOf(fresh).length > 0 ? '：抽屉里补齐还没填的项' : ''}`);
      quickAdd = null;
    } else if (host && hostPath && branchesOf(host).length > 0) {
      const branch = branchesOf(host)[0].key;
      const childCount = branchesOf(host)[0].steps.length;
      next = appendToBranch(steps, hostPath, branch, fresh);
      target = [...hostPath, { branch, index: childCount }];
      note(`往「${stepTitle(host.type)}」里加了一步${missingOf(fresh).length > 0 ? '：抽屉里补齐还没填的项' : ''}`);
    } else if (hostPath && hostPath.length > 0) {
      const parent = hostPath.slice(0, -1);
      const last = hostPath[hostPath.length - 1];
      next = insertAt(steps, parent, last.branch, last.index + 1, fresh);
      target = [...parent, { branch: last.branch, index: last.index + 1 }];
      note(`加了「${stepTitle(type)}」${missingOf(fresh).length > 0 ? '：抽屉里补齐还没填的项' : ''}`);
    } else {
      next = insertAt(steps, [], 'steps', steps.length, fresh);
      target = [{ branch: 'steps', index: steps.length }];
      note(`加了「${stepTitle(type)}」${missingOf(fresh).length > 0 ? '：抽屉里补齐还没填的项' : ''}`);
    }

    applySteps(next);
    selectPath(target);
    paletteOpen = false;
  }

  /** 检查器「分支 · 添加」：在指定分支末尾塞一个等待步骤，随后就能在抽屉里改。 */
  function addEmptyBranchPath(parent: NodePath, branch: BranchKey) {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    if (!doc) return;
    const host = stepAt(steps, parent);
    if (!host) return;
    const fresh = makeStep('sleep');
    const count = sequenceOf(steps, parent, branch).length;
    const next = appendToBranch(steps, parent, branch, fresh);
    applySteps(next);
    selectPath([...parent, { branch, index: count }]);
    note('已加一步');
  }

  function deleteSelected() {
    if (hasChildDirty) { note('请先保存展开的子流程，再删除父流程节点', true); return; }
    if (!doc) return;
    const paths = selectedPaths.length > 0 ? selectedPaths : selectedPath ? [selectedPath] : [];
    if (paths.length === 0) return;
    if (paths.length > 1) {
      const count = paths.length;
      applySteps(removeNodes(steps, paths));
      applySelection([], null);
      note(`删了 ${count} 步（Ctrl+Z 可以反悔）`);
      return;
    }
    const path = paths[0];
    const last = path[path.length - 1];
    const parent = path.slice(0, -1);
    const siblings = sequenceOf(steps, parent, last.branch);
    const next = removeNodeAt(steps, path);
    applySteps(next);
    if (siblings.length <= 1) selectPath(parent.length > 0 ? parent : null);
    else {
      selectPath([...parent, { branch: last.branch, index: Math.min(last.index, siblings.length - 2) }]);
    }
    note('删了这一步（Ctrl+Z 可以反悔）');
  }

  function duplicateSelected() {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    if (!doc || !selectedPath) return;
    const path = selectedPath;
    const last = path[path.length - 1];
    const parent = path.slice(0, -1);
    applySteps(duplicateTreeNodeAt(steps, path));
    selectPath([...parent, { branch: last.branch, index: last.index + 1 }]);
    note('复制了一步');
  }

  function copySelected() {
    if (!doc) return;
    const paths = selectedPaths.length > 0 ? selectedPaths : selectedPath ? [selectedPath] : [];
    const copies = copyNodes(steps, paths);
    if (copies.length === 0) {
      note('先在画布上选中要复制的操作', true);
      return;
    }
    clipboardSteps = copies;
    note(`已复制 ${copies.length} 步`);
  }

  function pasteAfterSelected() {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    if (!doc) return;
    if (clipboardSteps.length === 0) {
      note('还没有复制操作', true);
      return;
    }
    const anchor = selectedPath;
    const parent = anchor ? anchor.slice(0, -1) : [];
    const branch: BranchKey = anchor ? anchor[anchor.length - 1].branch : 'steps';
    const index = anchor ? anchor[anchor.length - 1].index + 1 : steps.length;
    const next = insertManyAt(steps, parent, branch, index, clipboardSteps);
    const pasted: NodePath[] = clipboardSteps.map((_, offset) => [
      ...parent,
      { branch, index: index + offset },
    ]);
    applySteps(next);
    applySelection(pasted, pasted[0] ?? null);
    note(
      clipboardSteps.length > 1
        ? `粘贴了 ${clipboardSteps.length} 步，已全部选中`
        : '粘贴了一步',
    );
  }

  function moveSelected(delta: -1 | 1) {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    if (!doc || !selectedPath) return;
    const path = selectedPath;
    const last = path[path.length - 1];
    const parent = path.slice(0, -1);
    const siblings = sequenceOf(steps, parent, last.branch);
    const target = delta < 0 ? last.index - 1 : last.index + 2;
    if (target < 0 || target > siblings.length) return;
    applySteps(moveAt(steps, path, parent, last.branch, target));
    selectPath([...parent, { branch: last.branch, index: delta < 0 ? last.index - 1 : last.index + 1 }]);
  }

  function canMove(delta: -1 | 1): boolean {
    if (!selectedPath) return false;
    const last = selectedPath[selectedPath.length - 1];
    const siblings = sequenceOf(steps, selectedPath.slice(0, -1), last.branch);
    return delta < 0 ? last.index > 0 : last.index < siblings.length - 1;
  }

  /** 画布拖拽落点：可以换父节点/分支；被搬的一组节点保持文档顺序。 */
  function handleMove(from: NodePath[], parent: NodePath, branch: BranchKey, index: number) {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    if (!doc || from.length === 0) return;
    // 拖的是收起的合并卡片时，搬整段：只搬组头会把这一组拆散。
    const head = from[0];
    const run = from.length === 1 && head && !openRuns.includes(pathKey(head))
      ? runAtHead(steps, head)
      : null;
    const result = moveNodes(steps, run ? run.paths : from, parent, branch, index);
    if (result.moved.length === 0) return;
    applySteps(result.steps);
    applySelection(result.moved, result.moved[0]);
    if (result.moved.length > 1) note(`一起移动了 ${result.moved.length} 步`);
  }

  /** 框选落点：框中合并卡片时把它整段纳入选择。 */
  function selectRange(paths: NodePath[]) {
    const out: NodePath[] = [];
    for (const path of paths) {
      for (const member of groupAt(path)) {
        if (!out.some((item) => samePath(item, member))) out.push(member);
      }
    }
    applySelection(out, out[0] ?? null);
  }

  /** ↑ / ↓ 在画布的可读顺序里换一个节点（父 → 条件成立 → 条件不符）。 */
  function selectRelative(delta: -1 | 1) {
    const nodes = allNodes(steps);
    if (nodes.length === 0) return;
    const at = selectedPath ? nodes.findIndex((node) => samePath(node.path, selectedPath)) : -1;
    const next = Math.max(0, Math.min(nodes.length - 1, at < 0 ? (delta > 0 ? 0 : nodes.length - 1) : at + delta));
    selectPath(nodes[next].path);
  }

  /** 复制这一步（右键菜单里的一项）。副本插在原件后面，并选中副本。 */
  function duplicateStep(index: number) {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    const next = duplicateAt(steps, index);
    if (next.length === steps.length) return;
    applySteps(next, { kind: 'insert', at: index + 1 });
    selected = index + 1;
    note('复制了一步');
  }

  /**
  /**
   * 菜单里的四件事。写成无参函数是因为模板里写 `rowMenu!.index` 过不了编译
   * （Svelte 的模板不是 TypeScript），而且这几个动作都要"先收起菜单再动手"。
   *
   * 右键点在分组里的一行上时，`child` 有值：这时四个动作都只作用在那个子步骤上，
   * 不要顺手动到外层那一组——用户点的是里面那一行。
   */
  /** 菜单里的"上移/下移"能不能点：作用在子步骤上时看组内位置，否则看顶层位置。 */
  function canMenuUp(): boolean {
    if (!rowMenu) return false;
    const { index, child } = rowMenu;
    if (child === undefined) return index > 0;
    const ref = childrenOf(steps[index])[child];
    return ref !== undefined && ref.index > 0;
  }

  function canMenuDown(): boolean {
    if (!rowMenu) return false;
    const { index, child } = rowMenu;
    if (child === undefined) return index < steps.length - 1;
    const ref = childrenOf(steps[index])[child];
    if (!ref) return false;
    const branch = branchesOf(steps[index]).find((item) => item.key === ref.branch);
    return (branch?.steps.length ?? 0) > ref.index + 1;
  }
  function menuDuplicate() {
    if (!rowMenu) return;
    const { index, child } = rowMenu;
    rowMenu = null;
    if (child === undefined) duplicateStep(index);
    else duplicateChildStep(index, child);
  }

  function menuUp() {
    if (!rowMenu) return;
    const { index, child } = rowMenu;
    rowMenu = null;
    if (child === undefined) stepUp(index);
    else moveChildStep(index, child, -1);
  }

  function menuDown() {
    if (!rowMenu) return;
    const { index, child } = rowMenu;
    rowMenu = null;
    if (child === undefined) stepDown(index);
    else moveChildStep(index, child, 1);
  }

  function menuDelete() {
    if (!rowMenu) return;
    const { index, child } = rowMenu;
    rowMenu = null;
    if (child === undefined) deleteStep(index);
    else deleteChildStep(index, child);
  }

  /** 菜单里的分组两项：先收起菜单再动手，和别的项一个规矩。 */
  function menuMakeSection() {
    if (!rowMenu) return;
    const { index } = rowMenu;
    rowMenu = null;
    makeSection(index);
  }

  function menuDropSection() {
    if (!rowMenu) return;
    const { index } = rowMenu;
    rowMenu = null;
    dropSection(index);
  }
  /** 拖起一行。用 HTML5 的拖放：行是按钮，但拖放事件挂在外面那层 row-wrap 上。 */
  function startDrag(index: number, event: DragEvent) {
    dragFrom = index;
    rowMenu = null;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      // 有些浏览器不给 dataTransfer 设点东西就不发 drop。
      event.dataTransfer.setData('text/plain', String(index));
    }
  }

  /** 模板里不能写类型标注：用函数工厂给每一行造一个 dragstart 处理器。 */
  function dragStarter(index: number) {
    return (event: DragEvent) => startDrag(index, event);
  }

  function dropOn(index: number) {
    const from = dragFrom;
    dragFrom = null;
    dragOver = null;
    if (from === null || from === index) return;
    const next = moveTo(steps, from, index);
    if (next === steps) return;
    applySteps(next);
    selected = index;
    note(`把第 ${from + 1} 步挪到了第 ${index + 1} 位`);
  }
  /** 右键一行：选中它，然后在鼠标位置开一张小菜单。 */
  function openRowMenu(index: number, event: MouseEvent, child?: number) {
    event.preventDefault();
    selected = index;
    moreOpen = false;
    rowMenu = null;
    rowMenu = { index, x: event.clientX, y: event.clientY, child };
  }

  /**
   * 长按出来的菜单没有真的鼠标事件：给一个假事件只为了复用同一条路。
   * 点坐标优先用按下去的位置；键盘长按没有坐标，就落在那一行的左上角。
   */
  function openRowMenuAt(index: number, point: { x: number; y: number }) {
    const keyboard = point.x === 0 && point.y === 0;
    const box = keyboard ? document.querySelector(`[data-row-index="${index}"]`)?.getBoundingClientRect() : null;
    const x = box ? box.left + 12 : point.x;
    const y = box ? box.top + 12 : point.y;
    selected = index;
    childSel = null;
    moreOpen = false;
    rowMenu = { index, x, y };
    note('长按呼出了菜单；短按只是选中');
  }

  /**
   * 右键菜单专用的三个子步骤动作。
   *
   * 和 `deleteStep`/`stepUp` 分开写：那几个函数吃 `childSel`（"当前选中的子步骤"），
   * 而右键点的行不一定已经被选中——用参数把"点的是谁"说清楚，别去改选中状态再动手。
   */
  function deleteChildStep(index: number, child: number) {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    if (!doc) return;
    const ref = childrenOf(steps[index])[child];
    if (!ref) return;
    const next = removeChildAt(steps, index, ref.index, ref.branch);
    applySteps(next);
    if (selected === index && childSel !== null) {
      if (childSel === child) childSel = null;
      else if (childSel > child) childSel -= 1;
    }
    note('删了组里的一步（Ctrl+Z 可以反悔）');
  }

  function moveChildStep(index: number, child: number, delta: number) {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    if (!doc) return;
    const ref = childrenOf(steps[index])[child];
    if (!ref) return;
    applySteps(moveChild(steps, index, ref.index, ref.index + delta, ref.branch));
    if (selected === index && childSel !== null) {
      if (childSel === child) childSel += delta;
      else if (childSel === child + delta) childSel = child;
    }
  }

  function duplicateChildStep(index: number, child: number) {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    if (!doc) return;
    const ref = childrenOf(steps[index])[child];
    if (!ref) return;
    const before = childrenOf(steps[index]).length;
    applySteps(duplicateChildAt(steps, index, ref.index, ref.branch));
    expanded = { ...expanded, [index]: true };
    selected = index;
    childSel = Math.min(child + 1, before);
    note('复制了组里的一步');
  }
  /** 删掉选中的那一步：选的是组里的子步骤就只删它，不动整组。 */
  function deleteStep(index = selected) {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    if (!doc || steps.length === 0) return;
    if (childSel !== null && index === selected) {
      const ref = childrenOf(steps[index])[childSel];
      if (!ref) return;
      const next = removeChildAt(steps, index, ref.index, ref.branch);
      applySteps(next);
      const after = childrenOf(next[index]).length;
      childSel = after === 0 ? null : Math.min(childSel, after - 1);
      note('删了组里的一步（Ctrl+Z 可以反悔）');
      return;
    }
    const next = removeAt(steps, index);
    applySteps(next, { kind: 'delete', at: index });
    selected = selectionAfterRemove(index, next.length);
    note('删了一步（Ctrl+Z 可以反悔）');
  }

  function stepUp(index = selected) {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    if (!doc) return;
    if (childSel !== null && index === selected) {
      const ref = childrenOf(steps[index])[childSel];
      if (!ref || ref.index <= 0) return;
      applySteps(moveChild(steps, index, ref.index, ref.index - 1, ref.branch));
      childSel -= 1;
      return;
    }
    if (index <= 0) return;
    applySteps(moveUp(steps, index));
    selected = index - 1;
  }

  function stepDown(index = selected) {
    if (hasChildDirty) { note('请先保存展开的子流程，再调整父流程结构', true); return; }
    if (!doc) return;
    if (childSel !== null && index === selected) {
      const ref = childrenOf(steps[index])[childSel];
      if (!ref) return;
      const branch = branchesOf(steps[index]).find((item) => item.key === ref.branch);
      if (!branch || ref.index >= branch.steps.length - 1) return;
      applySteps(moveChild(steps, index, ref.index, ref.index + 1, ref.branch));
      childSel += 1;
      return;
    }
    if (index >= steps.length - 1) return;
    applySteps(moveDown(steps, index));
    selected = index + 1;
  }

  /**
   * ↑/↓ 走"看得见的顺序"：分组行 → 它的子步骤 → 下一行。
   * 收起的分组直接跳到下一行——和眼睛看到的列表一致。
   */
  function moveSelection(delta: number) {
    if (steps.length === 0) return;
    if (delta > 0) {
      if (childSel === null) {
        const kids = childrenOf(steps[selected]);
        if (kids.length > 0 && expanded[selected]) {
          childSel = 0;
          return;
        }
        selected = Math.min(selected + 1, steps.length - 1);
        // 往下走时别停在折起来的组员上：它没画出来，选中了也看不见。
        if (isFoldMember(foldRuns, selected)) {
          selected = Math.min(foldRuns[selected].head + foldRuns[selected].count, steps.length - 1);
        }
        return;
      }
      const kids = childrenOf(steps[selected]);
      if (childSel + 1 < kids.length) {
        childSel += 1;
        return;
      }
      selected = Math.min(selected + 1, steps.length - 1);
      childSel = null;
      return;
    }

    if (childSel !== null) {
      if (childSel > 0) {
        childSel -= 1;
        return;
      }
      childSel = null;
      return;
    }
    selected = Math.max(selected - 1, 0);
    // 往上走时落在组员上就退回题头：题头才是看得见的那一行。
    if (isFoldMember(foldRuns, selected)) selected = foldRuns[selected].head;
    const kids = childrenOf(steps[selected]);
    childSel = kids.length > 0 && expanded[selected] ? kids.length - 1 : null;
  }

  /**
   * 折起来的那一段里谁出了问题就报谁：先找第一个失败的，没有就找第一个"检查"，
   * 都成功就用第一条的结果。全都没跑过返回 null（行上什么都不画）。
   */
  function foldRunResult(index: number): StepResult | null {
    const run = foldRuns[index];
    if (!run || run.count === 0) return null;
    const rows: StepResult[] = [];
    for (let k = 0; k < run.count; k += 1) {
      const row = results[rowKeys[index + k]];
      if (row) rows.push(row);
    }
    if (rows.length === 0) return null;
    return rows.find((row) => !row.ok) ?? rows.find((row) => row.dry) ?? rows[0];
  }

  /** 快捷键。输入框里只认 Ctrl+S / Ctrl+O / Ctrl+N / Ctrl+Z，别抢打字。 */
  /**
   * 点空白处收起弹窗。
   *
   * 菜单、下拉这些东西只靠 Esc 关不掉所有人的直觉——手上拿着鼠标的人会去点别处，
   * 然后那个菜单还挂在那儿压着列表。这里统一处理：任何一处 pointerdown 落在
   * 弹窗（或它的触发按钮）之外，就把开着的那个收起来。
   *
   * 触发按钮和菜单本身共用同一个 `data-popup` 值，所以点触发按钮不算"外面"——
   * 那种情况由按钮自己的 toggle 负责开/关，免得 pointerdown 先关掉、click 又打开。
   */
  function closePopups(except?: string) {
    if (except !== 'more') moreOpen = false;
    if (except !== 'palette') {
      paletteOpen = false;
      quickAdd = null;
    }
    if (except !== 'record') recordMenuOpen = false;
    if (except !== 'ops') opsOpen = false;
    if (except !== 'row') rowMenu = null;
  }

  function onWindowPointerDown(event: PointerEvent) {
    if (!moreOpen && !paletteOpen && !recordMenuOpen && !opsOpen && !rowMenu) return;
    const element = event.target as Element | null;
    const owner = element?.closest?.('[data-popup]');
    closePopups(owner?.getAttribute('data-popup') ?? undefined);
  }

  function onKeydown(event: KeyboardEvent) {
    const element = event.target as HTMLElement | null;
    if (element?.closest('.child-panel')) return;
    const typing = element?.tagName === 'INPUT' || element?.tagName === 'TEXTAREA';
    const mod = event.ctrlKey || event.metaKey;
    const shift = event.shiftKey;
    const key = event.key.toLowerCase();

    // A modal owns its input (including Esc, Tab and undo); never run a canvas shortcut behind it.
    if (element?.closest('dialog[open]')) {
      if (key === 'f5' || (mod && ['s', 'o', 'n', ',', 'enter'].includes(key))) event.preventDefault();
      return;
    }

    if (view !== 'flow') {
      if (key === 'escape' || (mod && key === ',')) { event.preventDefault(); view = 'flow'; }
      return;
    }
    if (mod && key === 's') {
      event.preventDefault();
      if (desktop && !busy && !homeOpen) { if (shift) void saveAs(); else void saveFlow(); }
      return;
    }
    if (mod && key === 'o') {
      event.preventDefault();
      if (desktop && !busy) void openFlow();
      return;
    }
    if (mod && key === 'n') {
      event.preventDefault();
      void newFlow();
      return;
    }
    if (mod && key === 'z') {
      event.preventDefault();
      if (!homeOpen) { if (shift) redo(); else undo(); }
      return;
    }
    if (mod && key === 'y') {
      event.preventDefault();
      if (!homeOpen) redo();
      return;
    }
    // F5 跑一遍；试运行是 Ctrl+Enter。
    // 跑着的时候什么都不做，免得把正在跑的那条顶掉。
    //
    // 为什么试运行不跟 Ctrl+F5：WebView2 把 Ctrl+F5 当"强制刷新"自己吃掉了，
    // 页面会重载、文档跟着没了（实测过一次，界面回到"还没有打开流程"）。
    if (key === 'f5') {
      event.preventDefault();
      if (running || !doc || homeOpen) return;
      void startRun(false);
      return;
    }
    if (mod && key === 'enter') {
      event.preventDefault();
      if (running || !doc || homeOpen) return;
      void startRun(true);
      return;
    }

    // Ctrl+Shift+A：打开画布的添加面板（和旧版「更多」同一个手势）。
    if (event.ctrlKey && event.shiftKey && key === 'a') {
      event.preventDefault();
      if (!doc) { void newFlow().then(() => { paletteOpen = true; }); return; }
      homeOpen = false;
      paletteOpen = true;
      return;
    }

    // Ctrl+,：设置页（和大多数编辑器一致，不占别的组合）。
    if (mod && key === ',') {
      event.preventDefault();
      navigate('settings');
      return;
    }

    // Ctrl+Shift+D：把诊断信息打包出来。报问题时给用户一个不用翻菜单的入口。
    if (mod && shift && key === 'd') {
      event.preventDefault();
      if (desktop && !busy) void collectDiagnostics();
      return;
    }

    if (key === 'escape') {
      if (recordMenuOpen) { recordMenuOpen = false; return; }
      if (helpOpen) {
        helpOpen = false;
        return;
      }
      if (opsOpen) {
        opsOpen = false;
        return;
      }
      if (paletteOpen) {
        paletteOpen = false;
        quickAdd = null;
        return;
      }
      if (current && !homeOpen) {
        selectPath(null);
        return;
      }
      if (running) void stopRun();
      recordMenuOpen = false;
      return;
    }

    if (typing || !doc || homeOpen) return;

    // Ctrl+C / Ctrl+V：复制选中的一组步骤，粘贴到主选节点后面。
    if (mod && key === 'c') {
      event.preventDefault();
      copySelected();
      return;
    }
    if (mod && key === 'v') {
      event.preventDefault();
      pasteAfterSelected();
      return;
    }
    // Ctrl+A：把画布上的节点全选，之后可以整组拖到另一条分支里。
    if (mod && key === 'a' && !shift) {
      event.preventDefault();
      const all = allNodes(steps);
      if (all.length > 0) applySelection(all.map((node) => node.path), all[0].path);
      return;
    }
    if (event.altKey && event.key === 'ArrowUp') {
      event.preventDefault();
      moveSelected(-1);
      return;
    }
    if (event.altKey && event.key === 'ArrowDown') {
      event.preventDefault();
      moveSelected(1);
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      deleteSelected();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      selectRelative(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      selectRelative(-1);
    }
  }

  /** 改目标窗口的某个字段：空字符串就删掉这个键，别留一个空串在文件里。
   *  收的是下标而不是步骤对象：模板里只写 `(e) => setTargetField(selected, …)`，
   *  再把下标换成对象，模板里就不用做非空断言（模板表达式是纯 JS，没有 `!` 可用）。 */
  function setTargetField(index: number, key: keyof FlowTarget, raw: string) {
    const step = steps[index];
    if (!step) return;
    snapshotEdit(`target:${index}:${key}`);
    const value = raw.trim();
    const next: FlowTarget = { ...(step.target ?? {}) };
    if (value) (next as Record<string, unknown>)[key] = value;
    else delete (next as Record<string, unknown>)[key];
    if (Object.keys(next).length === 0) delete step.target;
    else step.target = next;
    touch();
  }

  function setNote(index: number, raw: string) {
    const step = steps[index];
    if (!step) return;
    snapshotEdit(`note:${index}`);
    const text = raw.trim();
    if (text) step.note = text;
    else delete step.note;
    touch();
  }

  function touch() {
    dirty = true;
    clearRunResults();
    documents.notifyEdit();
  }

  /**
   * 把"当前选中的那一步"换成 `next`。选中的可能是顶层一行，也可能是某一行里的子步骤——
   * 后者要顺着 `steps[parent].steps[child]` 换，别把整棵树摊平（摊平会把分组丢掉）。
   */
  /**
   * 「体检（doctor）」：跑一次命令行的环境自检，把它的输出原样贴进输出面板。
   *
   * 界面不自己判断环境——那套判断只在命令行里有一份。用户遇到"找不到命令行""编辑器开错版本"
   * 之类的问题时，点这一下就能把一段可以整段粘给作者的诊断拿出来。
   */
  async function runDoctor() {
    outputOpen = true;
    lines = [...lines, { stream: 'err', line: '— 体检（KeyMouse doctor）—' }];
    try {
      const text = await invoke<string>('run_doctor');
      const extra = text.replace(/\r/g, '').split('\n').filter((line) => line.length > 0);
      lines = [...lines, ...extra.map((line) => ({ stream: 'out' as const, line }))];
      note('体检跑完了，结果在下面的输出里');
    } catch (e) {
      note(`体检没跑起来：${String(e)}`, true);
    }
  }

  /** 「看崩溃日志」：文件通常不存在，先问外壳拿路径再交给系统打开。 */
  async function openCrashLog() {
    try {
      const target = await invoke<string>('crash_log_path');
      const { openPath } = await import('@tauri-apps/plugin-opener');
      await openPath(target);
    } catch (e) {
      note(`打不开崩溃日志：${String(e)}`, true);
    }
  }

  /**
   * 打包诊断信息：环境 + 体检 + 崩溃日志尾部 + 设置账本，落到一个文件夹里再打开它。
   *
   * 报问题时最花时间的是问清环境，这份东西就是答案。全程本地，不联网、不上传。
   */
  async function collectDiagnostics() {
    busy = true;
    try {
      const dir = await invoke<string>('collect_diagnostics');
      note(`诊断信息已打包：${dir}`);
      const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
      await revealItemInDir(dir);
    } catch (e) {
      note(`打包失败：${String(e)}`, true);
    } finally {
      busy = false;
    }
  }

  /** 在资源管理器里定位当前流程文件（`···` 菜单里那一项）。 */
  async function revealFlow() {
    if (!path) {
      note('还没保存到文件，先存一次', true);
      return;
    }
    try {
      const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
      await revealItemInDir(path);
    } catch (e) {
      note(`打不开文件夹：${String(e)}`, true);
    }
  }

  /** 选中分组里的第 `childIndex` 个子步骤（检查器随之换成它）。 */
  function selectChild(index: number, childIndex: number) {
    selected = index;
    childSel = childIndex;
    moreOpen = false;
    rowMenu = null;
  }

  /** 把标题写成「文件名 · KeyMouse 流程编辑器」，未保存时前面加个 `•`。 */
  function syncTitle(document: FlowDocument | null, filePath: string | null, unsaved: boolean) {
    if (!desktop) return;
    const name = filePath ? (filePath.split(/[\\/]/).pop() ?? '') : document ? '未命名流程' : '';
    const title = name
      ? `${unsaved ? '• ' : ''}${name} · KeyMouse 流程编辑器`
      : 'KeyMouse 流程编辑器';
    void import('@tauri-apps/api/window')
      .then(({ getCurrentWindow }) => getCurrentWindow().setTitle(title))
      .catch(() => {
        // 设不了标题不该影响编辑：浏览器里跑（vite 单开）时本来就没有窗口可设。
      });
  }

  function replaceCurrent(next: FlowStep) {
    if (!doc || !selectedPath) return;
    const top = replaceAt(steps, selectedPath, next);
    documents.replaceSteps(top);
    touch();
  }

  /** 检查器推来的一次改动：路径是点号写法（`when.timeoutMs`），值已经按契约的类型转好。
   *  走 `writePath` 而不是就地赋值——空值要删键、删空的嵌套对象要连父键一起删，
   *  这些规矩写在一处（lib/fieldpath.ts），模板里就不用各个记得。 */
  function applyField(path: string, value: unknown) {
    if (path === 'flow' && hasChildDirty) { note('请先保存展开的子流程，再修改调用路径', true); return; }
    const step = current;
    if (!step) return;
    snapshotEdit(`field:${selected}:${childSel ?? ''}:${path}`);
    // 必须换一份数组/对象：Svelte 只认赋值，原地改字段列表那行不会重画——
    // 表现就是"我改了输入文字，左边还显示旧的"（用户报过这个）。
    replaceCurrent(editStepField(step, path, value));
  }

  /** 「取点」「取一块」：命令行同时给屏幕与相对坐标，纯映射按字段空间选用；
   *  新拖动默认跟着取点落点走——窗口里取就是客户区，桌面上取就是屏幕；显式空间与用户目标保留。 */
  async function pickField(kind: 'point' | 'region', path: string) {
    const step = current;
    if (!step) return;
    const wasHidden = windowHidden;
    try {
      // 取点/取区域时先藏主窗口：否则十字线和选区浮层会压在编辑器上，
      // 用户想选的目标窗口也被挡住。默认就是藏；取消或失败都会在 finally 里还回来。
      await hideEditorWindow();
      const picked = await invoke<PickResult | null>('pick_region', { point: kind === 'point' });
      if (!picked) {
        note('取点取消了');
        return;
      }
      const result = applyPickedField(step, kind, path, picked);
      snapshotEdit(`pick:${selected}:${childSel ?? ''}:${path}`);
      replaceCurrent(result.step);
      const where = pickSpaceLabel(result.coordinates.space);
      note(
        '取了 ' + where + '上的 ' + result.coordinates.x + ',' + result.coordinates.y +
          (result.attachedProcess ? '（' + result.attachedProcess + '）' : ''),
      );
    } catch (e) {
      note(`取点失败：${String(e)}`, true);
    } finally {
      if (!wasHidden) await restoreEditorWindow();
    }
  }

  /**
   * 工具栏「从屏幕取区域…」：不看用户点了哪个字段，直接问契约这一步吃不吃坐标。
   *
   * 这一步有 `region` 就写区域，否则写 `at` 这个点。两者都没有
   * （比如「等待时间」）就如实说，别默默什么都不做。
   */
  async function pickForSelected() {
    const step = current;
    if (!step) {
      note('先在画布上选中一步', true);
      return;
    }
    if (!schema) {
      note('还没读到流程格式的契约，先试运行一次', true);
      return;
    }
    const fields = [...fieldsOf(schema, String(step.type)), ...(schema.common ?? [])];
    const region = fields.find((field) => field.name === 'region' && field.kind === 'region');
    if (region) {
      await pickField('region', 'region');
      return;
    }
    const point = fields.find((field) => field.name === 'at' && field.kind === 'point');
    if (point) {
      await pickField('point', 'at');
      return;
    }
    note('这一步没有坐标可填（它不需要屏幕上的位置）', true);
  }

  /** 拿一次契约：命令行是唯一的真相，界面只照它渲染。 */
  async function loadSchema() {
    try {
      const payload = await invoke<{ json: string }>('flow_schema');
      schema = schemaFrom(payload.json);
    } catch (e) {
      note(`读不到流程格式的契约：${String(e)}（检查器先只显示目标窗口）`, true);
    }
  }
</script>

<svelte:window on:keydown={onKeydown} on:keyup={onKeyUp} on:pointerdown={onWindowPointerDown} />
{#if desktop}<WindowClose {confirmDiscard} />{/if}

{#if mini}
  <!-- 录制期间的一屏：只留"正在录 + 多久 + 停止"。
       窗口本身被外壳缩成一条细带并置顶，所以这一屏就是那条细带的内容。 -->
  <div class="mini" role="region" aria-label="正在录制">
    <span
      class="mini-drag"
      role="presentation"
      title="按住可以拖动窗口"
      on:pointerdown={dragMini}
    />
    <span class="rec-dot on" aria-hidden="true" />
    <span class="mini-title">正在录制</span>
    <span class="mini-clock">已录 {miniElapsed} 秒</span>
    <span class="mini-hint">Ctrl+Alt+Q 停止</span>
    <button class="mini-stop" on:click={() => void stopRun()}>
      <span class="square" aria-hidden="true" />
      停止
    </button>
  </div>
{:else}
<div class="shell">
  <WorkspaceRail {view} executing={busy || running}
    onhome={() => navigate('flow', true)} onnavigate={(target) => navigate(target)} />
  <div class="workbench">
    <FileToolbar section={view === 'settings' ? '设置' : '流程编辑器'}
      on:error={(event) => note(event.detail, true)}
      fileLabel={view === 'flow' && doc && !homeOpen ? fileLabel : null}
      path={view === 'flow' && !homeOpen ? path : null} dirty={view === 'flow' && !homeOpen && (dirty || hasChildDirty)}>
      {#if view === 'flow'}
        <div class="actions" role="group" aria-label="录制与运行">
          <div class="record-group">
            <button
              class="ghost"
              class:on={recordingPath !== null}
              on:click={() => startRecord(recordingKind)}
              disabled={busy || running || !desktop}
              title="录制键鼠操作"
            >
              <span class="rec-dot" aria-hidden="true"></span>{recordingPath ? '录制中' : recordingLabels[recordingKind]}
            </button>
            <button
              class="ghost rec-caret"
              data-popup="record"
              on:click={() => (recordMenuOpen = !recordMenuOpen)}
              disabled={busy || running || !desktop}
              aria-label="更多录制方式"
              aria-expanded={recordMenuOpen}
              title="更多录制方式"
            >
              <Icon name="chevron" size={12} />
            </button>
            {#if recordMenuOpen}
              <div class="record-menu" role="menu" data-popup="record">
                <button role="menuitem" on:click={() => startRecord('key')} title="保留任务动作，每步默认等待 1000 毫秒">关键录制</button>
                <button role="menuitem" on:click={() => startRecord('full')} title="保留鼠标轨迹和每步实际等待">完全录制</button>
                <button role="menuitem" on:click={() => startRecord('key', true)}>管理员关键录制</button>
                <button role="menuitem" on:click={() => startRecord('full', true)}>管理员完全录制</button>
                <p class="record-tip">提权窗口上的点击只有提权录制才录得到；那一轮要自己按 Ctrl+Alt+Q 结束。</p>
              </div>
            {/if}
          </div>
          <button class="outline" on:click={() => startRun(true)} disabled={busy || running || !desktop || !doc || homeOpen} title="检查流程，不发送输入（Ctrl+Enter）"><Icon name="test" size={15} />试运行</button>
          {#if running}
            {#if !recordingPath}
              <button class="ghost" on:click={() => void togglePause()} disabled={busy}>
                {paused ? '继续' : '暂停'}
              </button>
            {/if}
            <button class="stop" on:click={stopRun}>
              <svg viewBox="0 0 16 16" aria-hidden="true" class="play"><rect x="4.5" y="4.5" width="7" height="7" rx="1" /></svg>
              停止
            </button>
          {:else}
            <button class="primary" on:click={() => startRun(false)} disabled={busy || !desktop || !doc || homeOpen}>
              <svg viewBox="0 0 16 16" aria-hidden="true" class="play"><path d="M5 3.5 12 8l-7 4.5z" /></svg>
              播放
            </button>
          {/if}
          <div class="ops-group">
            <button
              class="ghost icon-only"
              aria-label="更多操作"
              aria-expanded={opsOpen}
              title="更多操作"
              data-popup="ops"
              on:click={() => (opsOpen = !opsOpen)}
            >
              <Icon name="more" size={18} />
            </button>
            {#if opsOpen}
              <div class="ops-menu" role="menu" data-popup="ops">
                <button role="menuitem" disabled={busy || running || !doc || !desktop || (homeOpen && !!doc)} on:click={() => { opsOpen = false; void startRun(false, true); }}>管理员播放…</button>
                <button role="menuitem" disabled={busy || !desktop} on:click={() => { opsOpen = false; void openFlow(); }}>打开…</button>
                <button role="menuitem" disabled={busy || !doc || !dirty || !desktop} on:click={() => { opsOpen = false; void saveFlow(); }}>保存</button>
                <button role="menuitem" disabled={busy || !doc || !desktop} on:click={() => { opsOpen = false; void saveAs(); }}>另存为…</button>
                <hr />
                <button role="menuitem" disabled={busy || running || !current || !desktop || homeOpen} on:click={() => { opsOpen = false; void pickForSelected(); }}>
                  从屏幕取区域…
                </button>
                <hr />
                <button role="menuitem" disabled={!path} on:click={() => { opsOpen = false; void revealFlow(); }}>
                  在文件夹里看这个流程
                </button>
                <button role="menuitem" on:click={() => { opsOpen = false; helpOpen = true; }}>
                  键盘与版本…
                </button>

                <hr />
                <button role="menuitem" disabled={busy || !desktop} on:click={() => { opsOpen = false; void runDoctor(); }}>
                  体检（doctor）
                </button>
                <button role="menuitem" disabled={!desktop} on:click={() => { opsOpen = false; void openCrashLog(); }}>
                  看崩溃日志
                </button>
                <button role="menuitem" disabled={busy || !desktop} on:click={() => { opsOpen = false; void collectDiagnostics(); }}>
                  打包诊断信息…
                </button>
              </div>
            {/if}
          </div>
        </div>
      {/if}
    </FileToolbar>
    {#if view === 'flow' && doc && !homeOpen}
      <nav class="toolbar" aria-label="流程编辑工具">
        <div class="palette">
          <button
            class="palette-add"
            class:open={paletteOpen}
            data-popup="palette"
            on:click={togglePalette}
            aria-expanded={paletteOpen}
          >
            <Icon name="plus" size={16} />添加
          </button>

          {#if paletteOpen}
            <div class="add-panel" role="menu" data-popup="palette">
              {#each CATEGORY_ORDER as category}
                <section class="add-group {category}">
                  <header>
                    <span class="swatch swatch-{category}" aria-hidden="true"></span>
                    {STEP_CATEGORY_LABELS[category]}
                  </header>
                  <div class="add-items">
                    {#each templatesInCategory(category) as item}
                      <button class="add-item" role="menuitem" on:click={() => void addStep(item.type)}>
                        <StepIcon name={item.type} size={14} />
                        <span>{stepTitle(item.type)}</span>
                        <small>{item.required.length > 0 ? item.required.length + ' 项必填' : '即插即用'}</small>
                      </button>
                    {/each}
                  </div>
                </section>
              {/each}
              {#if quickAddHost}
                <p class="add-tip quick-tip">
                  <span class="quick-tip-mark" aria-hidden="true">→</span>
                  在「{stepTitle(quickAddHost.type)}」{quickAdd?.position === 'before' ? '前面' : '后面'}插入一步
                </p>
              {:else}
                <p class="add-tip">选中块时加到块里；选中普通步骤时加在它后面。</p>
              {/if}
            </div>
          {/if}
        </div>

        <div class="canvas-meta">
          <div class="editor-views" role="group" aria-label="编辑视图" class:canvas-active={editorView === 'canvas'}>
            <button class="view-choice" type="button" aria-pressed={editorView === 'list'} on:click={() => void switchEditorView('list')}>
              <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M8 6h12M8 12h12M8 18h12M4 6h.1M4 12h.1M4 18h.1" /></svg>步骤列表
            </button>
            <button class="view-choice" type="button" aria-pressed={editorView === 'canvas'} on:click={() => void switchEditorView('canvas')}>
              <Icon name="graph" size={15} />流程画布
            </button>
          </div>
          {#if editorView === 'canvas'}
            <span class="meta-count">{totalNodes} 个节点</span>
            <button
              class="layout-toggle"
              class:active={freeLayout} aria-pressed={freeLayout}
              on:click={toggleFreeLayout}
              title={freeLayout ? '拖动节点只改位置；切回结构视图可按顺序挪动' : '拖动节点改变排序；切到自由布局可自由摆放'}
            >
              {freeLayout ? '自由布局' : '结构视图'}
            </button>
            {#if freeLayout}
              <button class="layout-reset" on:click={resetNodeLayout} title="清除手工坐标与连线接口，恢复自动布局">整理</button>
            {/if}
          {/if}
        </div>

        <div class="edit-actions" role="group" aria-label="文件与编辑">
          <button class="ghost icon-only" on:click={undo} disabled={!canUndo} aria-label="撤销" title="撤销（Ctrl+Z）"><Icon name="undo" /></button>
          <button class="ghost icon-only" on:click={redo} disabled={!canRedo} aria-label="重做" title="重做（Ctrl+Shift+Z）"><Icon name="redo" /></button>
          <span class="sep" aria-hidden="true"></span>
          <button class="ghost" on:click={newFlow} disabled={busy} aria-label="新建" title="新建（Ctrl+N）"><Icon name="file" /><span>新建</span></button>
          <button class="ghost" on:click={openFlow} disabled={busy || !desktop} aria-label="打开" title="打开（Ctrl+O）"><Icon name="folder" /><span>打开</span></button>
          <button class="ghost" on:click={saveFlow} disabled={!canSave || busy || !desktop} aria-label="保存" title="保存（Ctrl+S）"><Icon name="save" /><span>保存</span></button>
          <button class="ghost" on:click={saveAs} disabled={busy || !desktop} aria-label="另存为" title="另存为（Ctrl+Shift+S）"><Icon name="saveAs" /><span>另存为</span></button>
        </div>
      </nav>
    {/if}

    {#if view === 'settings'}
      <main class="body settings-body">
        <Settings bind:category={settingsCategory}
          runtime={runtime}
          on:close={() => (view = 'flow')}
          on:theme={() => {}}
        />
      </main>
    {:else}
      <main class="body canvas-body" class:returning-from-settings={returningFromSettings}>
        {#if !doc || homeOpen}
          <WorkspaceHome {recent} {desktop} busy={busy || running} currentFile={doc ? fileLabel : null}
            onnew={newFlow} onopen={openFlow} onsample={openSample} onrecent={openRecentFile} onresume={() => navigate('flow')} />
        {:else}
          <div class="canvas-stage">
            {#each [documentEpoch] as epoch (epoch)}
              <div class="editor-surface" hidden={editorView !== 'list'}>
                <StepList bind:this={stepList} {steps} selected={selectedPath} {selectedPaths} {results} {fitToken} {openRuns}
                  visible={editorView === 'list'} onselect={selectPath} ontogglerun={toggleRun}
                  onstartadd={togglePalette} onquickadd={openQuickAdd} />
              </div>
              {#if canvasVisited}
                <div class="editor-surface" hidden={editorView !== 'canvas'}>
                  <FlowCanvas bind:this={flowCanvas} {steps} selected={selectedPath} {selectedPaths} {results}
                    {fitToken} {freeLayout} {openRuns} positions={nodePositions} ports={edgePorts}
                    onstartadd={togglePalette} onselect={selectPath} ontogglerun={toggleRun}
                    onmove={handleMove} onmovefree={handleFreeMove} onquickadd={openQuickAdd}
                    onportchange={handlePortChange} onportreset={handlePortReset} onrange={selectRange}>
                    <svelte:fragment slot="child" let:node>
                      <ChildFlow identity={`document-${epoch}:${pathKey(node.path)}`} parentPath={path} flow={node.step.flow ?? ''} ancestorPaths={path ? [path] : []} ondirty={(key, value) => updateChildDirty(key, value, epoch)} />
                    </svelte:fragment>
                  </FlowCanvas>
                </div>
              {/if}
            {/each}
          </div>

          {#if current}
            <aside class="drawer" aria-label="步骤详情">
              <header class="drawer-head">
                <div class="drawer-heading">
                  <div class="drawer-meta"><span>第 {currentOrigin} 步</span><span>{currentCategory ? STEP_CATEGORY_LABELS[currentCategory] : ''}</span></div>
                  <h2><span class="step-symbol"><StepIcon name={current.type} size={17} /></span>{stepTitle(current.type)}</h2>
                </div>
                <button class="drawer-x" on:click={() => selectPath(null)} aria-label="收起详情" title="收起详情（Esc）"><Icon name="close" /></button>
              </header>

              <div class="drawer-body">
                {#if selectedRun}
                  <p class="drawer-multi">
                    连续操作 <strong>{selectedRun.paths.length}</strong> 步
                    <span class="drawer-multi-origins">（{selectedRun.fromOrigin}–{selectedRun.toOrigin}）</span>
                    · 整段移动；「展开」可逐步改。
                  </p>
                {:else if selectedPaths.length > 1}
                  <p class="drawer-multi">
                    已选 <strong>{selectedPaths.length}</strong> 步
                    <span class="drawer-multi-origins">（{selectedPaths.slice(0, 6).map((item) => originOfPath(steps, item)).join('、')}{selectedPaths.length > 6 ? '…' : ''}）</span>
                    {editorView === 'canvas' ? '· 拖动整组移动。' : ''}
                  </p>
                {/if}
                {#if selectedFailure}
                  <div class="drawer-failure">
                    <strong>{selectedFailure.dry ? '试运行失败' : '播放失败'} · 退出码 {selectedFailure.failure.code}</strong>
                    {#if selectedFailure.failure.origin !== currentOrigin}<span>子流程步骤 {selectedFailure.failure.origin}</span>{/if}
                    {#if selectedFailure.failure.reason}<span>{selectedFailure.failure.reason}</span>{/if}
                  </div>
                {/if}
                {#if missingOf(current).length > 0}
                  <p class="drawer-warn">{missingHint(current)}；补齐后可播放。</p>
                {/if}
                {#if current.type === 'call' && current.flow && editorView === 'list'}
                  <button class="ghost drawer-canvas-link" on:click={() => void openSelectedChild()}>在画布中查看子流程 <Icon name="arrow" size={14} /></button>
                {/if}

                {#key selectedPath}
                  <Inspector
                    {schema}
                    step={current}
                    path={selectedPath ?? []}
                    onchange={applyField}
                    onpick={pickField}
                    onaddbranch={addEmptyBranchPath}
                  />
                {/key}

                {#if currentShot}
                  <h2 class="section">证据</h2>
                  <figure class="shot">
                    {#if preview.url}
                      <button class="shot-frame" on:click={() => openShot(currentShot, false)} title="用系统看图程序打开">
                        <img loading="lazy" decoding="async" src={preview.url} alt="这一步当时的样子" />
                      </button>
                    {:else if preview.error}
                      <p class="shot-hint">读不到这张图：{preview.error}</p>
                    {:else}
                      <p class="shot-hint">正在读…</p>
                    {/if}
                    <figcaption>
                      <span class="shot-name">{currentShot.split(/[\\/]/).pop()}</span>
                      <span class="shot-actions">
                        <button class="linkish" on:click={() => openShot(currentShot, false)}>看大图</button>
                        <button class="linkish" on:click={() => openShot(currentShot, true)}>在文件夹里看</button>
                      </span>
                    </figcaption>
                  </figure>
                {/if}

                <button class="disclosure" on:click={() => (jsonOpen = !jsonOpen)} aria-expanded={jsonOpen}>
                  JSON <span aria-hidden="true">{jsonOpen ? '⌃' : '⌄'}</span>
                </button>
                {#if jsonOpen}
                  <pre class="json">{JSON.stringify(current, null, 2)}</pre>
                {/if}
              </div>

              <footer class="drawer-foot">
                <button class="ghost" on:click={duplicateSelected}>复制</button>
                <button class="ghost" on:click={() => moveSelected(-1)} disabled={!canMove(-1)}>上移</button>
                <button class="ghost" on:click={() => moveSelected(1)} disabled={!canMove(1)}>下移</button>
                <button class="ghost danger" on:click={deleteSelected}>删除</button>
              </footer>
            </aside>
          {/if}
        {/if}
      </main>
    {/if}

    {#if outputOpen}
      <section id="run-output" class="output" aria-label="运行输出">
        <header>
          <h2>运行输出</h2>
          <div class="output-actions">
            {#if failedStep}
              <button class="ghost small locate-failure" on:click={locateFailure}>
                <Icon name="crosshair" size={14} />定位失败步骤
              </button>
            {/if}
            <button
              class="ghost small"
              disabled={!lines.length || savingRunLog}
              title="保存当前保留的输出；运行中保存点击时的快照"
              on:click={() => void saveRunLog()}
            >{savingRunLog ? '保存中…' : '保存日志…'}</button>
            {#if lines.length}
              <button
                class="ghost small"
                disabled={!outputHasSelection}
                title="复制在输出里选中的文字"
                on:click={() => void copyOutputSelection()}
              >
                复制选中
              </button>
              <button class="ghost small" on:click={() => (lines = [])}>清空</button>
            {/if}
            <button class="ghost small" on:click={() => (outputOpen = false)}>收起</button>
          </div>
        </header>
        {#if lines.length}
          <pre
            class="run"
            bind:this={outputBox}
            on:scroll={onOutputScroll}
          >{#each lines as item}<span class:err={item.stream === 'err'}>{item.line}{'\n'}</span>{/each}</pre>
        {:else}
          <p class="output-empty">还没有输出。跑一次流程或录一段，这里会跟着往下滚。</p>
        {/if}
        {#if trouble}
          <!-- 平时不摆环境信息：正常使用时它只是占地方。出状况才冒出来，并指路去打包。 -->
          <div class="trouble">
            <span>{troubleText}</span>
            <button class="ghost small" on:click={() => void collectDiagnostics()}>打包诊断信息</button>
          </div>
        {/if}
      </section>
    {/if}
    <footer class="foot">
      <div class="status">
        {#if runtime}
          <span class="status-dot" class:warn={!runtime.cliPath}></span>
          {#if runtime.cliPath}
            <span class="mono">{runtime.cliVersion || '命令行已连接'}</span>
            <span class="dim">· {runtime.environment === 'development' ? '开发树' : '安装版'}{runtime.elevated ? ' · 管理员' : ''}</span>
          {:else}
            <span class="dim" title={runtime.cliError ?? undefined}>未找到兼容的 KeyMouse.exe</span>
          {/if}
        {:else}
          <span class="status-dot offline" aria-hidden="true"></span><span class="dim">{desktop ? '桌面服务未连接' : '浏览器预览 · 桌面操作不可用'}</span>
        {/if}
        {#if running && progressText(progress)}
          <span class="dim">· 跑到 {progressText(progress)}</span>
        {/if}
        {#if notice}
          <span class="notice" class:bad={notice.bad} title={notice.text} role="status">{notice.text}</span>
        {/if}
      </div>
      <button class="output-pill" aria-controls="run-output" aria-expanded={outputOpen} on:click={() => { outputOpen = !outputOpen; outputStick = true; void followOutput(); }}>
        <Icon name="terminal" size={15} />
        输出
      </button>
    </footer>

  </div>
  {#if helpOpen}
    <div class="help-card" role="dialog" aria-label="键盘与版本">
      <header>
        <h3>编辑手势</h3>
        <button class="linkish" on:click={() => (helpOpen = false)}>收起</button>
      </header>
      <dl>
        {#if editorView === 'canvas'}
        <dt>滚轮</dt><dd>以鼠标为中心缩放</dd>
        <dt>拖空白</dt><dd>左键框选 · 右键平移画布</dd>
        <dt>拖节点</dt><dd>{freeLayout ? '自由移动位置；切到结构视图后拖动排序' : '拖动所选节点；可落进任意分支'}</dd>
        <dt>长按节点</dt><dd>把节点加入选择，再拖可整组搬</dd>
        <dt>连续操作</dt><dd>相邻 ≥3 步的移动/滚轮并成一张卡；点「展开」逐步改。</dd>
        <dt>Ctrl/⌘+点</dt><dd>追加或取消一个节点</dd>
        <dt>Shift+点</dt><dd>从主选扩展到目标节点</dd>
        <dt>Ctrl+A</dt><dd>全选节点，再拖可整组搬</dd>
        <dt>Ctrl+C / Ctrl+V</dt><dd>复制选中项 / 粘到主选后面</dd>
        <dt>节点四边箭头</dt><dd>上/左前插一步 · 下/右后插一步</dd>
        <dt>点连线 / 拖端点</dt><dd>选中线后拖两端的圆点改接口 · 双击线恢复自动</dd>
        {:else}
        <dt>点步骤</dt><dd>编辑右侧详情</dd>
        <dt>点箭头</dt><dd>展开或收起分支、连续操作</dd>
        <dt>Ctrl/⌘+点</dt><dd>追加或取消一个步骤</dd>
        <dt>Shift+点</dt><dd>从主选扩展到目标步骤</dd>
        <dt>Ctrl+A</dt><dd>全选步骤</dd>
        <dt>Ctrl+C / Ctrl+V</dt><dd>复制选中项 / 粘到主选后面</dd>
        {/if}
        <dt>Ctrl+Shift+A</dt><dd>打开添加面板</dd>
        <dt>↑ / ↓</dt><dd>上一步 / 下一步</dd>
        <dt>Alt+↑ / Alt+↓</dt><dd>把当前步骤上移 / 下移</dd>
        <dt>Delete</dt><dd>删除选中的步骤</dd>
      </dl>
      <h3>这一份在哪</h3>
      <p class="help-env">
        命令行：<code>{runtime?.cliPath ?? '还没找到'}</code><br />
        版本：{runtime ? `${runtime.cliVersion} · ${runtime.environment === 'development' ? '开发树' : '安装版'}` : '未知'}<br />
        文件：<code>{path ?? '还没有保存'}</code>
      </p>
    </div>
  {/if}

</div>
{/if}

<style>
  .shell { display: grid; grid-template-columns: var(--kp-rail-width) minmax(0,1fr); height: 100%; position: relative; }
  .workbench { display: flex; min-width: 0; min-height: 0; flex-direction: column; }
  .workbench > :global(*) { flex-shrink: 0; }
  .workbench > .body { flex: 1 1 0; position: relative; min-height: 0; min-width: 0; overflow: hidden; }
  @media (prefers-reduced-motion: no-preference) {
    .returning-from-settings { animation: settings-return 180ms ease-out; }
    @keyframes settings-return { from { opacity: .55; } to { opacity: 1; } }
  }
  .actions, .toolbar, .edit-actions, .canvas-meta, .output-actions, .drawer-foot { display: flex; align-items: center; }
  .actions { gap: 7px; }
  .toolbar { gap: 12px; padding: 7px clamp(12px, 2vw, 28px); border-bottom: 1px solid var(--kp-rule); background: var(--kp-card); }
  .edit-actions { gap: 2px; margin-left: auto; }
  .ghost, .outline, .primary, .stop, .palette-add, .layout-toggle, .layout-reset, .output-pill, .drawer-x { display: inline-flex; justify-content: center; align-items: center; gap: 6px; min-height: 31px; padding: 0 9px; border: 1px solid transparent; border-radius: var(--kp-radius-control); font-size: 12px; font-weight: 550; color: var(--kp-ink2); white-space: nowrap; }
  .ghost:hover:not(:disabled), .layout-reset:hover, .output-pill:hover, .drawer-x:hover { color: var(--kp-ink); background: var(--kp-field); }
  .outline, .palette-add, .record-group { border: 1px solid var(--kp-rule); background: var(--kp-card); }
  .outline:hover:not(:disabled), .palette-add:hover, .palette-add.open { color: var(--kp-signal); border-color: var(--kp-signal); }
  .primary, .palette-add { color: var(--kp-on-signal); background: var(--kp-signal); border-color: var(--kp-signal); }
  .primary, .stop { padding: 0 14px; }
  .primary:hover:not(:disabled), .palette-add:hover, .palette-add.open { color: var(--kp-on-signal); background: var(--kp-signal-hover); }
  .primary:active:not(:disabled), .palette-add:active { background: var(--kp-signal-pressed); }
  .play { width: 14px; height: 14px; fill: currentColor; }
  button:disabled { opacity: .48; }
  .actions .primary:disabled { color: var(--kp-ink3); background: var(--kp-card-2); border-color: var(--kp-rule); opacity: .75; }
  .stop, .mini-stop { color: var(--kp-critical); background: var(--kp-card); border: 1px solid currentColor; }
  .icon-only, .drawer-x { width: 31px; padding: 0; }
  .sep { height: 17px; width: 1px; margin: 0 4px; background: var(--kp-rule); }
  .record-group, .ops-group, .palette { position: relative; display: flex; align-items: center; }
  .record-group { gap: 0; border-radius: var(--kp-radius-control); }
  .record-group .ghost { min-height: 29px; border: 0; }
  .record-group .rec-caret { width: 23px; padding: 0; border-left: 1px solid var(--kp-rule); border-radius: 0 var(--kp-radius-control) var(--kp-radius-control) 0; }
  .rec-dot { display: inline-block; flex: none; width: 10px; height: 10px; border: 2px solid var(--kp-critical); border-radius: 50%; }
  .rec-dot.on, .ghost.on .rec-dot { background: var(--kp-critical); }
  .canvas-meta { min-width: 0; gap: 7px; }
  .editor-views { position: relative; display: grid; grid-template-columns: 1fr 1fr; flex: none; padding: 2px; isolation: isolate; border: 1px solid var(--kp-rule); border-radius: var(--kp-radius-control); background: var(--kp-field); }
  .editor-views::before { content: ''; position: absolute; z-index: -1; inset: 2px auto 2px 2px; width: calc(50% - 2px); border: 1px solid var(--kp-rule); border-radius: 4px; background: var(--kp-card); box-shadow: 0 1px 2px rgb(0 0 0 / .09); }
  .editor-views.canvas-active::before { transform: translateX(100%); }
  .view-choice { display: inline-flex; justify-content: center; align-items: center; gap: 5px; min-height: 26px; padding: 0 7px; font-size: 12px; font-weight: 550; white-space: nowrap; color: var(--kp-ink2); border-radius: 4px; }
  .view-choice[aria-pressed='true'] { color: var(--kp-signal); }
  .view-choice:hover { color: var(--kp-signal); }
  .view-choice:focus-visible { outline: 2px solid var(--kp-cue); outline-offset: -1px; }
  .meta-count { white-space: nowrap; font: 12px/1.4 var(--kp-font-mono); color: var(--kp-ink3); }
  .layout-toggle, .layout-reset { min-height: 27px; padding: 0 7px; }
  .layout-toggle { background: var(--kp-field); }
  .layout-toggle.active { background: var(--kp-signal-off); color: var(--kp-signal); }
  .layout-reset { font-weight: 400; }
  .ops-menu, .record-menu, .add-panel, .help-card { z-index: 45; position: absolute; background: var(--kp-card); border: 1px solid var(--kp-rule); border-radius: var(--kp-radius-panel); box-shadow: 0 8px 24px rgb(12 36 46 / .14); overflow: auto; }
  .ops-menu, .record-menu { right: 0; top: calc(100% + 7px); width: 214px; max-height: calc(100vh - 90px); padding: 5px; }
  .record-menu { width: 228px; }
  .ops-menu button, .record-menu button { width: 100%; padding: 7px 9px; text-align: left; border-radius: 4px; font-size: 13px; }
  .ops-menu button:hover:not(:disabled), .record-menu button:hover { background: var(--kp-field); }
  .ops-menu hr { margin: 4px; border: 0; border-top: 1px solid var(--kp-rule); }
  .record-tip, .add-tip { color: var(--kp-ink3); border-top: 1px solid var(--kp-rule); font-size: 12px; line-height: 1.55; }
  .record-tip { padding: 8px 6px 4px; margin: 3px 0 0; }
  .add-panel { left: 0; top: calc(100% + 7px); display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); width: min(740px, calc(100vw - var(--kp-rail-width) - 45px)); max-height: calc(100vh - 150px); }
  .add-group { min-width: 0; padding: 13px 8px 8px; }
  .add-group + .add-group { border-left: 1px solid var(--kp-rule); }
  .add-group header { display: flex; align-items: center; gap: 7px; margin: 0 6px 8px; font-size: 13px; font-weight: 650; }
  .swatch { width: 11px; height: 10px; background: var(--kp-ink2); }
  .swatch-flow { background: var(--kp-signal); clip-path: polygon(20% 0,80% 0,100% 50%,80% 100%,20% 100%,0 50%); }
  .swatch-loop { width: 14px; border-radius: 999px; }
  .swatch-action { border-radius: 2px; }
  .add-item { display: grid; grid-template-columns: 15px 1fr auto; align-items: center; gap: 7px; width: 100%; padding: 6px; text-align: left; border-radius: 4px; font-size: 12px; }
  .add-item small { font-size: 10px; color: var(--kp-ink3); }
  .add-item:hover, .add-item:focus-visible { background: var(--kp-signal-off); }
  .add-tip { grid-column: 1/-1; margin: 0; padding: 8px 14px; }
  .add-tip.quick-tip { color: var(--kp-signal); }
  .canvas-body { display: flex; }
  .canvas-body > :global(.home) { flex: 1; min-width: 0; }
  .canvas-stage { flex: 1; position: relative; min-height: 0; min-width: 0; }
  .editor-surface { position: absolute; inset: 0; }
  .editor-surface[hidden] { display: none; }
  @media (prefers-reduced-motion: no-preference) {
    .editor-views::before { transition: transform 170ms cubic-bezier(.2,.75,.2,1); }
    .view-choice { transition: color 140ms ease; }
    .editor-surface:not([hidden]) { animation: editor-view-in 150ms ease-out both; }
    @keyframes editor-view-in { from { opacity: .55; } to { opacity: 1; } }
  }
  .drawer { flex: 0 0 clamp(300px, 29vw, 396px); display: flex; flex-direction: column; min-height: 0; min-width: 0; border-left: 1px solid var(--kp-rule); background: var(--kp-card); }
  .drawer-head { display: flex; justify-content: space-between; gap: 8px; padding: 14px 15px 12px; border-bottom: 1px solid var(--kp-rule); }
  .drawer-heading { min-width: 0; }
  .drawer-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 11px; color: var(--kp-ink3); }
  .drawer-meta span + span { padding-left: 8px; border-left: 1px solid var(--kp-rule); }
  .drawer-head h2 { display: flex; align-items: center; gap: 9px; margin: 7px 0 0; font-size: 18px; line-height: 1.4; }
  .step-symbol { display: grid; place-items: center; width: 29px; height: 29px; border-radius: 6px; background: var(--kp-signal-off); color: var(--kp-signal); }
  .drawer-x { align-self: flex-start; }
  .drawer-body { flex: 1; min-height: 0; overflow: auto; padding: 0 16px 20px; }
  .drawer-warn, .drawer-multi { padding: 8px 10px; margin: 12px 0 0; border-radius: 5px; background: var(--kp-signal-off); color: var(--kp-ink2); font-size: 12px; }
  .drawer-failure { display: grid; gap: 4px; padding: 9px 10px; margin: 12px 0 0; border-radius: 5px; border-left: 2px solid var(--kp-critical); background: color-mix(in srgb, var(--kp-critical) 9%, var(--kp-card)); color: var(--kp-ink); font-size: 12px; overflow-wrap: anywhere; }
  .drawer-failure strong, .locate-failure { color: var(--kp-critical); }
  .drawer-canvas-link { margin-top: 8px; color: var(--kp-signal); }
  .drawer-multi-origins, .shot-name, .mono, .json, .run, .help-env code { font-family: var(--kp-font-mono); }
  .drawer-foot { gap: 3px; padding: 7px 10px; border-top: 1px solid var(--kp-rule); }
  .drawer-foot .danger { color: var(--kp-critical); margin-left: auto; }
  .section, .output h2 { font-size: 14px; margin: 12px 0 7px; }
  .shot { margin: 0 0 12px; }
  .shot-frame { display: grid; place-items: center; width: 100%; border-radius: 6px; background: var(--kp-field); }
  .shot-frame img { display: block; max-width: 100%; max-height: 145px; }
  .shot figcaption, .shot-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; }
  .shot figcaption { justify-content: space-between; margin-top: 6px; }
  .shot-name, .shot-hint { color: var(--kp-ink3); overflow-wrap: anywhere; }
  .linkish, .disclosure { color: var(--kp-signal); font-size: 12px; }
  .disclosure { padding: 5px 0; margin-top: 8px; }
  .json, .run { user-select: text; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; }
  .json { padding: 8px; background: var(--kp-field); }
  .foot { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 32px; padding: 2px clamp(10px, 1.6vw, 24px); border-top: 1px solid var(--kp-rule); background: var(--kp-card-2); }
  .status { min-width: 0; display: flex; align-items: center; gap: 6px; color: var(--kp-ink2); font-size: 11px; }
  .status .dim, .status .mono, .notice { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .status-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--kp-signal); }
  .status-dot.warn { background: var(--kp-critical); }
  .status-dot.offline { border: 1px solid var(--kp-ink3); background: transparent; }
  .notice { min-width: 0; margin-left: 4px; user-select: text; }
  .notice.bad, .err, .trouble { color: var(--kp-critical); }
  .output-pill { min-height: 25px; flex: none; }
  .output-pill[aria-expanded='true'] { background: var(--kp-card); color: var(--kp-signal); }
  .output { display: flex; flex-direction: column; max-height: min(32vh, 250px); min-height: 0; overflow: auto; padding: 5px 18px 8px; border-top: 1px solid var(--kp-rule); background: var(--kp-card); }
  .output header, .trouble { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; justify-content: space-between; }
  .output header { flex: none; }
  .output h2 { margin: 0; }
  .output .small { min-height: 26px; }
  .output p, .trouble { font-size: 12px; }
  .output-empty { margin: 5px 0; color: var(--kp-ink3); }
  .run { overflow: auto; min-height: 0; margin: 4px 0; padding: 7px 10px; background: var(--kp-field); }
  .help-card { top: 56px; right: 14px; width: min(405px, calc(100vw - 28px)); max-height: calc(100% - 76px); padding: 15px 18px; }
  .help-card header { display: flex; justify-content: space-between; align-items: center; }
  .help-card h3 { margin: 0; font-size: 15px; }
  .help-card dl { display: grid; grid-template-columns: max-content minmax(0,1fr); gap: 5px 12px; margin: 13px 0; font-size: 12px; }
  .help-card dt { font-weight: 600; }
  .help-card dd { margin: 0; color: var(--kp-ink2); }
  .help-env { font-size: 12px; user-select: text; overflow-wrap: anywhere; }
  .mini { display: flex; align-items: center; gap: 10px; height: 100%; padding: 0 8px 0 4px; background: var(--kp-card); border: 1px solid var(--kp-rule); }
  .mini-drag { width: 14px; align-self: stretch; background: radial-gradient(var(--kp-rule-strong) 1px, transparent 1px) 50% / 4px 4px repeat-y; cursor: grab; }
  .mini-title, .mini-clock, .mini-stop { flex: none; font-size: 13px; }
  .mini-title { font-weight: 650; } .mini-clock { font-family: var(--kp-font-mono); }
  .mini-hint { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--kp-ink3); }
  .mini-stop { display: flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: var(--kp-radius-control); }
  .square { width: 9px; height: 9px; border-radius: 2px; background: currentColor; }
  @media (max-width: 950px) { .edit-actions .ghost { gap: 4px; padding: 0 6px; } .toolbar { gap: 9px; } }
  @media (max-width: 800px) { .edit-actions .ghost span { display: none; } .edit-actions .ghost { width: 30px; } .add-item { grid-template-columns: 15px minmax(0,1fr); } .add-item small { display: none; } }
  @media (max-width: 650px) { .canvas-body { flex-direction: column; } .drawer { flex-basis: 48%; border-left: none; border-top: 1px solid var(--kp-rule); } .drawer-head { padding: 7px 14px; } .drawer-head h2 { margin-top: 2px; } }
  @media (max-width: 600px) {
    .shell { grid-template: 44px minmax(0,1fr) / minmax(0,1fr); }
    .toolbar { flex-wrap: wrap; gap: 4px 8px; padding: 5px 10px; }
    .canvas-meta { gap: 3px; } .edit-actions { flex-wrap: wrap; } .record-menu { left: 0; right: auto; }
    .add-panel { width: calc(100vw - 22px); max-height: 55vh; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .status { flex-wrap: nowrap; } .status .dim:nth-child(3) { display: none; }
    .output { padding-inline: 11px; } .actions { gap: 5px; }
    .output-actions { flex-wrap: wrap; }
  }
</style>
