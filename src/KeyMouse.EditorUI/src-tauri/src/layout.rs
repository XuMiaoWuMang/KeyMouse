//! 环境判定：这是开发树还是安装版、命令行在哪、自己有没有提权。
//!
//! 开发产物的优先级与 `ProductLayout.CliCandidates()` 一致；编辑器会验证候选命令行能否启动。

use std::env;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    /// 找到的命令行；`None` 表示没找到（界面显示"没找到命令行"，不是错误弹窗）。
    pub cli_path: Option<String>,
    pub cli_error: Option<String>,
    /// `KeyMouse.exe --version` 的原样输出，例如 `KeyMouse 0.2.1（引擎 2.1.0）`。
    pub cli_version: Option<String>,
    /// `development` / `installed` / `unknown`。
    pub environment: String,
    /// 开发树的仓库根；安装版为 `None`。
    pub repo_root: Option<String>,
    pub editor_exe: String,
    pub elevated: bool,
    /// 启动时带进来的流程文件（keymouse-editor.exe 流程.json）；没有就是 None。
    /// 双击 .json 和从命令行传入路径都应直接打开流程。
    pub initial_path: Option<String>,
}

/// 跑一次 `KeyMouse doctor`，把它的输出整段拿回来。
///
/// 界面不自己判断环境——那套判断只在命令行里有一份（`ProductLayout` / `Doctor`）。
/// 这里只负责"跑它、把话带回来"，出问题的时候用户点一下就能把诊断贴给作者。
#[tauri::command]
pub fn run_doctor() -> Result<String, String> {
    let cli = crate::run::cli_path_of()?;
    let output = crate::process::cli_command(&cli)
        .arg("doctor")
        .env("KEYMOUSE_CLI", &cli)
        .env("KEYMOUSE_OUTPUT_ENCODING", "utf-8")
        .output()
        .map_err(|e| format!("起不来 {}：{e}", cli.display()))?;
    let mut text = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr);
    if !stderr.trim().is_empty() {
        text.push_str(&stderr);
    }
    Ok(text)
}

#[tauri::command]
pub fn runtime_info() -> RuntimeInfo {
    let exe = env::current_exe().unwrap_or_default();
    let here = exe.parent().map(Path::to_path_buf).unwrap_or_default();
    let repo = find_repo_root(&here);
    let cli = editor_cli();
    let version = cli.as_ref().ok().and_then(|path| {
        crate::process::cli_command(path)
            .arg("--version")
            .env("KEYMOUSE_OUTPUT_ENCODING", "utf-8")
            .output()
            .ok()
            .filter(|out| out.status.success())
            .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
            .filter(|text| !text.is_empty())
    });

    let environment = match &repo {
        Some(_) => "development",
        None => "installed",
    };

    RuntimeInfo {
        cli_path: cli.as_ref().ok().map(|p| p.display().to_string()),
        cli_error: cli.err(),
        cli_version: version,
        environment: environment.to_string(),
        repo_root: repo.map(|p| p.display().to_string()),
        editor_exe: exe.display().to_string(),
        elevated: crate::startup::is_elevated(),
        initial_path: initial_path(),
    }
}

/// 从 `start` 往上找同时有 `KeyMouse.sln` 与 `Directory.Build.props` 的目录。
pub fn find_repo_root(start: &Path) -> Option<PathBuf> {
    let mut dir = Some(start);
    for _ in 0..12 {
        let current = dir?;
        if current.join("KeyMouse.sln").is_file() && current.join("Directory.Build.props").is_file()
        {
            return Some(current.to_path_buf());
        }
        dir = current.parent();
    }
    None
}

/// Pin the first compatible executable for configuration, recording and playback.
/// Do not cache failure: a missing dependency or a stale build can be repaired while the editor is open.
pub(crate) fn editor_cli() -> Result<PathBuf, String> {
    static CLI: Mutex<Option<PathBuf>> = Mutex::new(None);
    let mut slot = CLI.lock().unwrap();
    if let Some(cli) = &*slot {
        return Ok(cli.clone());
    }
    let exe = env::current_exe().map_err(|e| e.to_string())?;
    let here = exe.parent().ok_or("无法确定编辑器目录")?;
    let explicit = env::var_os("KEYMOUSE_CLI")
        .filter(|p| !p.to_string_lossy().trim().is_empty())
        .map(PathBuf::from);
    // A bare relative filename must not be reinterpreted as a PATH search by Command::new.
    let explicit = match explicit {
        Some(p) if p.is_relative() => Some(env::current_dir().map_err(|e| e.to_string())?.join(p)),
        other => other,
    };
    let cli = resolve_cli(here, find_repo_root(here).as_deref(), explicit, |path| {
        path.is_file().then(|| cli_version(path))
    })?;
    Ok(slot.insert(cli).clone())
}

fn cli_version(cli: &Path) -> Result<String, String> {
    let out = crate::process::cli_command(cli)
        .arg("--version")
        .env("KEYMOUSE_OUTPUT_ENCODING", "utf-8")
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!("命令行无法启动（{}）", out.status));
    }
    let version = String::from_utf8(out.stdout).map_err(|_| "无效的 CLI 版本响应".to_owned())?;
    if version.trim().is_empty() {
        return Err("CLI 没有报告版本".into());
    }
    Ok(version)
}

fn resolve_cli(
    here: &Path,
    repo: Option<&Path>,
    explicit: Option<PathBuf>,
    probe: impl Fn(&Path) -> Option<Result<String, String>>,
) -> Result<PathBuf, String> {
    const NAME: &str = "KeyMouse.exe";
    let check = |path: &Path| -> Option<Result<PathBuf, String>> {
        probe(path).map(|result| {
            result.and_then(|version| {
                if version.trim().is_empty() {
                    Err("CLI 没有报告版本".into())
                } else {
                    Ok(path.to_owned())
                }
            })
        })
    };
    if let Some(path) = explicit {
        return check(&path)
            .unwrap_or_else(|| Err("文件不存在".into()))
            .map_err(|e| {
                format!(
                    "KEYMOUSE_CLI 指定的 {} 不可用：{e}。请更新该 CLI，或取消覆盖并重启编辑器。",
                    path.display()
                )
            });
    }

    let mut candidates = Vec::new();
    if let Some(root) = repo {
        candidates.push(root.join("artifacts/cli").join(NAME));
        let bin = root.join("src/KeyMouse.Cli/bin");
        for profile in ["Release", "Debug"] {
            let dir = bin.join(profile).join("net10.0-windows");
            candidates.extend([dir.join(NAME), dir.join("win-x64").join(NAME)]);
        }
    }
    candidates.extend([here.join(NAME), here.join("cli").join(NAME)]);
    if repo.is_none() && !candidates.iter().any(|p| p.is_file()) {
        candidates.extend(
            env::split_paths(&env::var_os("PATH").unwrap_or_default())
                .filter(|p| p.is_absolute())
                .map(|dir| dir.join(NAME)),
        );
    }
    let mut failures = Vec::new();
    for path in candidates {
        match check(&path) {
            Some(Ok(cli)) => return Ok(cli),
            Some(Err(e)) => failures.push(format!("{}：{e}", path.display())),
            None => (),
        }
    }
    let remedy = if repo.is_some() {
        "请运行 dotnet build src/KeyMouse.Cli -c Release"
    } else {
        "请安装与编辑器配套的 CLI"
    };
    Err(format!(
        "没有找到可启动的 KeyMouse.exe。{remedy}，或用 KEYMOUSE_CLI 指定。{}",
        failures.join("；")
    ))
}

/// 第一个命令行参数：存在的文件才算，别的（比如 --foo）一律忽略。
fn initial_path() -> Option<String> {
    let arg = env::args().nth(1)?;
    if arg.starts_with('-') {
        return None;
    }
    let path = PathBuf::from(&arg);
    let absolute = if path.is_absolute() {
        path
    } else {
        env::current_dir().ok()?.join(path)
    };
    absolute.is_file().then(|| absolute.display().to_string())
}

#[cfg(test)]
mod resolution_tests {
    use super::*;

    const VERSION: &str = "KeyMouse 3.0.0";

    #[test]
    fn skips_unstartable_artifact_and_release_cli() {
        let root = Path::new("checkout");
        let release = root.join("src/KeyMouse.Cli/bin/Release/net10.0-windows");
        let rid = release.join("win-x64/KeyMouse.exe");
        let cli = resolve_cli(&root.join("editor"), Some(root), None, |path| {
            if path == root.join("artifacts/cli/KeyMouse.exe") {
                Some(Err("runtime missing".into()))
            } else if path == release.join("KeyMouse.exe") {
                Some(Err("runtime missing".into()))
            } else if path == rid {
                Some(Ok(VERSION.into()))
            } else {
                panic!("unexpected candidate: {}", path.display())
            }
        })
        .unwrap();
        assert_eq!(cli, rid);
    }

    #[test]
    fn explicit_cli_without_a_version_is_an_actionable_error_not_a_fallback() {
        let path = Path::new("override/KeyMouse.exe");
        for result in [
            None,
            Some(Err("failed to start".to_owned())),
            Some(Ok("".to_owned())),
        ] {
            let error = resolve_cli(Path::new("here"), None, Some(path.into()), |p| {
                assert_eq!(p, path);
                result.clone()
            })
            .unwrap_err();
            assert!(error.contains("KEYMOUSE_CLI") && error.contains(&path.display().to_string()));
            assert!(error.contains("更新"));
        }
    }
}

#[cfg(test)]
#[test]
#[ignore = "requires the matching built CLI in the editor layout"]
fn editor_resolves_background_cli() {
    let cli = crate::run::cli_path_of().expect("editor CLI");
    let schema: serde_json::Value =
        serde_json::from_str(&crate::schema::read_schema(&cli).unwrap()).unwrap();
    assert_eq!(
        schema
            .pointer("/capabilities/backgroundClient")
            .and_then(|v| v.as_bool()),
        Some(true)
    );
    println!("verified editor CLI: {}", cli.display());
}
