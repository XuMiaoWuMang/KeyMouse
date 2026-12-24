"""兼容旧的图标生成入口：从工作台共用的 K 矢量原稿生成桌面图标。"""

from pathlib import Path
import subprocess


if __name__ == "__main__":
    editor_ui = Path(__file__).resolve().parents[1] / "dev" / "editor-ui.ps1"
    raise SystemExit(subprocess.call(["pwsh", "-NoProfile", "-File", str(editor_ui), "icons"]))
