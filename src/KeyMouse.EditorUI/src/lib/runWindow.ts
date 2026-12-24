import { getCurrentWindow } from '@tauri-apps/api/window';

// Serialize a quick exit and the next start so a late restore cannot undo the next minimize.
let queue: Promise<void> = Promise.resolve();
let minimizedForRun = false;
export function minimizeForRun(): Promise<void> {
  const start = queue.then(async () => {
    await getCurrentWindow().minimize();
    minimizedForRun = true;
  });
  queue = start.catch(() => {});
  return start;
}

export function restoreAfterRun(): Promise<void> {
  queue = queue.then(async () => {
    if (!minimizedForRun) return;
    minimizedForRun = false;
    const window = getCurrentWindow();
    if (!(await window.isVisible())) return; // 用户已主动隐藏到托盘，不在运行结束时抢回焦点。
    await window.unminimize();
    await window.setFocus();
  }).catch(e => console.warn('无法还原编辑器窗口', e));
  return queue;
}
