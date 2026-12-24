//! 主窗关闭和托盘入口。只在需要隐藏时创建托盘；先确保有返回入口，再隐藏窗口。
use crate::store::{self, CloseAction, ClosePreferences};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Window};

const TRAY: &str = "editor-tray";
const OPEN: &str = "tray-open-editor";
const QUIT: &str = "tray-quit-editor";

pub fn restore(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("main") {
        window.show()?;
        if window.is_minimized()? {
            window.unminimize()?;
        }
        window.set_focus()?;
        if let Some(tray) = app.tray_by_id(TRAY) {
            tray.set_visible(false)?;
        }
    }
    Ok(())
}

fn show_tray(app: &AppHandle) -> tauri::Result<TrayIcon> {
    if let Some(tray) = app.tray_by_id(TRAY) {
        tray.set_visible(true)?;
        return Ok(tray);
    }
    let open = MenuItem::with_id(app, OPEN, "打开编辑器", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, QUIT, "退出 KeyMouse", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    TrayIconBuilder::with_id(TRAY)
        .icon(tauri::include_image!("icons/32x32.png"))
        .tooltip("KeyMouse 流程编辑器")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let _ = restore(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            OPEN => {
                let _ = restore(app);
            }
            QUIT => {
                // 菜单明确选了退出，不重走「隐藏到托盘」，也不跳过未保存确认。
                if restore(app).is_ok() {
                    let _ = app.emit_to("main", "shell://quit-requested", ());
                }
            }
            _ => {}
        })
        .build(app)
}

#[tauri::command]
pub async fn apply_window_close(
    window: Window,
    action: CloseAction,
    remember: bool,
) -> Result<(), String> {
    if !crate::is_document_window(window.label()) {
        return Err("只允许主窗口处理关闭操作".into());
    }
    let app = window.app_handle();
    if action == CloseAction::Tray {
        let tray = show_tray(app).map_err(|e| format!("无法创建托盘图标：{e}"))?;
        if let Err(e) = window.hide() {
            let _ = tray.set_visible(false);
            return Err(format!("无法隐藏窗口：{e}"));
        }
    }
    if remember {
        if let Err(e) = store::save_close_preferences(ClosePreferences { action, ask: false }) {
            if action == CloseAction::Tray {
                let _ = restore(app);
            }
            return Err(e);
        }
    }
    if action == CloseAction::Exit {
        store::remember_size(&window);
        app.exit(0); // 同时退出 HUD 和托盘，不再触发主窗的关闭询问。
    }
    Ok(())
}
