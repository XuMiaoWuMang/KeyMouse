import { invoke } from '@tauri-apps/api/core';
import { get, writable } from 'svelte/store';

export type CloseAction = 'tray' | 'exit';
export type ClosePreferences = { action: CloseAction; ask: boolean };
export const closePreferences = writable<ClosePreferences>({ action: 'tray', ask: true });
let pendingWrite: Promise<void> = Promise.resolve();

export async function readClosePreferences() {
  // 刚在设置中切换就点 × 时，等这次保存完成再决定是否询问。
  await pendingWrite;
  const preferences = await invoke<ClosePreferences>('close_preferences');
  closePreferences.set(preferences);
  return preferences;
}

export function saveClosePreferences(preferences: ClosePreferences) {
  const previous = get(closePreferences);
  closePreferences.set(preferences);
  const write = invoke<void>('save_close_preferences', { preferences }).catch(error => {
    closePreferences.set(previous);
    throw error;
  });
  pendingWrite = write.catch(() => {});
  return write;
}
