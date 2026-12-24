# 更新项目图标

工作台左上角和程序图标共用[深蓝底薄荷绿 K 的 SVG 原稿](../../src/KeyMouse.EditorUI/src/assets/keymouse.svg)。需要调整图形时只改这份矢量文件，不从截图裁切。

```powershell
pwsh tools/dev/editor-ui.ps1 icons
```

将 `src/KeyMouse.EditorUI/src-tauri/icons/` 下生成的图标与原稿一并提交。`icon.ico` 嵌入 Windows 编辑器，`32x32.png` 用于托盘和网页标签。重新运行 `pwsh tools/dev/editor-ui.ps1 package` 后，新构建的程序才会带上这些图标。
