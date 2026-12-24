/** 图标名。`.svelte` 的实例 script 里不能 `export type`，所以单独放一个模块。 */
export type IconName =
  | 'settings'
  | 'flow'
  | 'play'
  | 'record'
  | 'bulb'
  | 'folder'
  | 'wrench'
  | 'keyboard'
  | 'info'
  | 'check'
  | 'close'
  | 'winMinimize' | 'winMaximize' | 'winRestore'
  | 'copy'
  | 'theme'
  | 'pulse'
  | 'graph' | 'crosshair' | 'plus' | 'file' | 'save' | 'saveAs'
  | 'undo' | 'redo' | 'chevron' | 'more' | 'arrow' | 'terminal' | 'history' | 'test' | 'scan' | 'layout';
