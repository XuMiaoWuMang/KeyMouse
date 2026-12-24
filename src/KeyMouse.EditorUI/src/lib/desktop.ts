// mockIPC supplies the same bridge in editor-session tests. A plain browser has no desktop capabilities.
export const desktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
