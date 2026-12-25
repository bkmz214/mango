//! Register against the actual top-level window. Explorer identifies this icon by (HWND, ID).
use super::{kill_children, log, show_main};
use std::{mem::size_of, ptr::null_mut, sync::OnceLock};
use tauri::{AppHandle, Manager};
use windows_sys::{
    core::w,
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
        UI::{Shell::*, WindowsAndMessaging::*},
    },
};

const ID: u32 = 0x4d47;
const NOTIFY: u32 = WM_APP + 0x347;
static APP: OnceLock<AppHandle> = OnceLock::new();

fn data(hwnd: HWND) -> NOTIFYICONDATAW {
    NOTIFYICONDATAW {
        cbSize: size_of::<NOTIFYICONDATAW>() as u32,
        hWnd: hwnd,
        uID: ID,
        ..Default::default()
    }
}

fn present(hwnd: HWND) -> bool {
    let key = NOTIFYICONIDENTIFIER {
        cbSize: size_of::<NOTIFYICONIDENTIFIER>() as u32,
        hWnd: hwnd,
        uID: ID,
        ..Default::default()
    };
    let mut r = RECT::default();
    let hr = unsafe { Shell_NotifyIconGetRect(&key, &mut r) };
    log(&format!(
        "tray: hwnd={hwnd:?} id={ID} hr={hr:x} rect={},{},{},{}",
        r.left, r.top, r.right, r.bottom
    ));
    hr >= 0 && r.right > r.left && r.bottom > r.top
}

fn register(hwnd: HWND) -> bool {
    // Borrow the window's icon; Shell copies it. Shared icons must not be destroyed.
    unsafe {
        let mut n = data(hwnd);
        n.uFlags = NIF_ICON | NIF_TIP | NIF_MESSAGE;
        n.uCallbackMessage = NOTIFY;
        n.hIcon = SendMessageW(hwnd, WM_GETICON, ICON_SMALL2 as _, 0) as HICON;
        if n.hIcon.is_null() {
            n.hIcon = GetClassLongPtrW(hwnd, GCLP_HICON) as HICON;
        }
        if n.hIcon.is_null() {
            n.hIcon = LoadIconW(null_mut(), IDI_APPLICATION);
        }
        for (d, c) in n
            .szTip
            .iter_mut()
            .zip("Mango Music — работает в фоне".encode_utf16())
        {
            *d = c;
        }
        if Shell_NotifyIconW(NIM_ADD, &n) == 0 {
            let err = std::io::Error::last_os_error();
            if Shell_NotifyIconW(NIM_MODIFY, &n) == 0 {
                log(&format!(
                    "tray: add={err}, modify={}",
                    std::io::Error::last_os_error()
                ));
                return false;
            }
        }
        present(hwnd)
    }
}

pub(super) fn tray_ready(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|w| w.hwnd().ok())
        .is_some_and(|h| present(h.0) || register(h.0))
}

pub(super) fn build_tray(app: &AppHandle) -> Result<(), String> {
    let hwnd = app
        .get_webview_window("main")
        .ok_or("no main window")?
        .hwnd()
        .map_err(|e| e.to_string())?
        .0;
    let _ = APP.set(app.clone());
    // Tauri setup runs on the window's UI thread. The subclass dies with this window.
    unsafe {
        let created = RegisterWindowMessageW(w!("TaskbarCreated"));
        if SetWindowSubclass(hwnd, Some(callback), ID as usize, created as usize) == 0 {
            return Err("SetWindowSubclass failed".into());
        }
    }
    if !register(hwnd) {
        log("tray: checking again on close");
    }
    Ok(())
}

unsafe extern "system" fn callback(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
    id: usize,
    created: usize,
) -> LRESULT {
    unsafe {
        if msg == WM_NCDESTROY {
            Shell_NotifyIconW(NIM_DELETE, &data(hwnd));
            RemoveWindowSubclass(hwnd, Some(callback), id);
        } else if let Some(app) = APP.get() {
            if created != 0 && msg as usize == created {
                if !register(hwnd) && IsWindowVisible(hwnd) == 0 {
                    show_main(app);
                }
            } else if msg == NOTIFY && wp == ID as usize {
                match lp as u32 {
                    WM_LBUTTONUP => show_main(app),
                    WM_RBUTTONUP => popup(hwnd, app),
                    _ => (),
                }
                return 0;
            }
        }
        DefSubclassProc(hwnd, msg, wp, lp)
    }
}

unsafe fn popup(hwnd: HWND, app: &AppHandle) {
    unsafe {
        let mut pt = POINT::default();
        if GetCursorPos(&mut pt) == 0 {
            return;
        }
        let menu = CreatePopupMenu();
        if menu.is_null() {
            return;
        }
        AppendMenuW(menu, MF_STRING, 1, w!("Открыть Mango Music"));
        AppendMenuW(menu, MF_STRING, 2, w!("Выход"));
        SetForegroundWindow(hwnd);
        let cmd = TrackPopupMenu(
            menu,
            TPM_RETURNCMD | TPM_RIGHTBUTTON,
            pt.x,
            pt.y,
            0,
            hwnd,
            null_mut(),
        );
        DestroyMenu(menu);
        PostMessageW(hwnd, WM_NULL, 0, 0);
        match cmd {
            1 => show_main(app),
            2 => {
                kill_children();
                app.exit(0);
            }
            _ => (),
        }
    }
}
