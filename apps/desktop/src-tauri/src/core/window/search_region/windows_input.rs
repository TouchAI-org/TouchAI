//! Keep the CSS shadow while routing input outside the solid surfaces to other apps.
//!
//! SetWindowRgn clips both paint and input; HTTRANSPARENT only searches windows on
//! the same thread. Tauri provides cross-process passthrough for the whole window.
//! This bounded native hook selects that existing facility before Windows routes
//! each pointer event. There is no renderer round-trip, polling or input forwarding.

use std::cell::{Cell, RefCell};
use std::rc::Rc;
use tauri::{Runtime, WebviewWindow};
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    Graphics::Gdi::{
        CombineRgn, CreateRectRgn, CreateRoundRectRgn, DeleteObject, PtInRegion, HGDIOBJ, HRGN,
        RGN_ERROR, RGN_OR,
    },
    System::Threading::GetCurrentThreadId,
    UI::{
        Input::KeyboardAndMouse::GetCapture,
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{
            CallNextHookEx, GetAncestor, GetCursorPos, GetWindowRect, GetWindowThreadProcessId,
            IsWindowVisible, SetWindowsHookExW, ShowWindow, UnhookWindowsHookEx, GA_ROOT, HHOOK,
            MSLLHOOKSTRUCT, SW_HIDE, WH_MOUSE_LL, WM_NCDESTROY, WM_SHOWWINDOW,
        },
    },
};

use super::{
    interactive_region, logical_rect_to_physical, translate_client_rect_to_window,
    SearchWindowRegion,
};

const INPUT_SUBCLASS: usize = 0x5349_4E50;

struct Region(HRGN);
impl Drop for Region {
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteObject(HGDIOBJ(self.0 .0));
        }
    }
}

struct InputGate {
    hwnd: HWND,
    hook: Cell<HHOOK>,
    region: RefCell<Region>,
    ignored: Cell<bool>,
    set_ignore: Box<dyn Fn(bool) -> Result<(), tauri::Error>>,
}

impl InputGate {
    fn refresh(&self, point: POINT) -> Result<(), tauri::Error> {
        unsafe {
            let capture = GetCapture();
            let captured = !capture.is_invalid() && GetAncestor(capture, GA_ROOT) == self.hwnd;
            let mut bounds = RECT::default();
            if GetWindowRect(self.hwnd, &mut bounds).is_err() {
                return Ok(());
            }
            let inside = PtInRegion(
                self.region.borrow().0,
                point.x - bounds.left,
                point.y - bounds.top,
            )
            .as_bool();
            let ignore = !captured && !inside;
            if self.ignored.get() != ignore {
                // This runs on the window's own thread, so Tauri applies the style
                // synchronously before CallNextHookEx lets Windows route the event.
                self.ignored.set(ignore);
                if let Err(error) = (self.set_ignore)(ignore) {
                    self.ignored.set(!ignore);
                    return Err(error);
                }
            }
        }
        Ok(())
    }

    fn refresh_cursor(&self) -> Result<(), tauri::Error> {
        let mut point = POINT::default();
        if unsafe { GetCursorPos(&mut point) }.is_ok() {
            self.refresh(point)?;
        }
        Ok(())
    }
}

impl Drop for InputGate {
    fn drop(&mut self) {
        unsafe {
            let _ = UnhookWindowsHookEx(self.hook.get());
            let _ = RemoveWindowSubclass(self.hwnd, Some(lifecycle), INPUT_SUBCLASS);
        }
    }
}

thread_local! {
    static GATE: RefCell<Option<Rc<InputGate>>> = const { RefCell::new(None) };
}

unsafe extern "system" fn mouse(code: i32, message: WPARAM, data: LPARAM) -> LRESULT {
    if code >= 0 {
        let gate = GATE.with(|gate| gate.borrow().clone());
        if let Some(gate) = gate.filter(|gate| IsWindowVisible(gate.hwnd).as_bool()) {
            let event = &*(data.0 as *const MSLLHOOKSTRUCT);
            if let Err(error) = gate.refresh(event.pt) {
                // A failed gate must not leave an invisible desktop input target.
                log::error!("Failed to route search window pointer input: {error}");
                let _ = ShowWindow(gate.hwnd, SW_HIDE);
            }
        }
    }
    CallNextHookEx(None, code, message, data)
}

unsafe extern "system" fn lifecycle(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    if message == WM_NCDESTROY {
        let previous = GATE.with(|gate| gate.borrow_mut().take());
        drop(previous);
    } else if message == WM_SHOWWINDOW && wparam.0 != 0 {
        let gate = GATE.with(|gate| gate.borrow().clone());
        if let Some(gate) = gate {
            if let Err(error) = gate.refresh_cursor() {
                log::error!("Failed to prepare search window pointer input: {error}");
                let _ = ShowWindow(gate.hwnd, SW_HIDE);
            }
        }
    }
    DefSubclassProc(hwnd, message, wparam, lparam)
}

pub(super) fn update<R: Runtime>(
    window: &WebviewWindow<R>,
    hwnd: HWND,
    regions: &[SearchWindowRegion],
    scale: f64,
    client_origin: (i32, i32),
    window_origin: (i32, i32),
) -> Result<(), String> {
    unsafe {
        if GetWindowThreadProcessId(hwnd, None) != GetCurrentThreadId() {
            return Err("Search input regions must be applied on the window thread".into());
        }
        let union = Region(CreateRectRgn(0, 0, 0, 0));
        if union.0.is_invalid() {
            return Err("Failed to create search input region".into());
        }
        for region in regions {
            let (left, top, right, bottom, diameter) =
                logical_rect_to_physical(&interactive_region(region), scale)
                    .ok_or("Invalid physical search input region")?;
            let (left, top, right, bottom) = translate_client_rect_to_window(
                (left, top, right, bottom),
                client_origin,
                window_origin,
            )
            .ok_or("Search input coordinate translation overflowed")?;
            let rounded = Region(CreateRoundRectRgn(
                left, top, right, bottom, diameter, diameter,
            ));
            if rounded.0.is_invalid()
                || CombineRgn(Some(union.0), Some(union.0), Some(rounded.0), RGN_OR) == RGN_ERROR
            {
                return Err("Failed to combine search input regions".into());
            }
        }
        let existing = GATE.with(|gate| gate.borrow().clone());
        let gate = if let Some(gate) = existing {
            if gate.hwnd != hwnd {
                return Err("Search input owner changed without disposal".into());
            }
            gate.region.replace(union);
            gate
        } else {
            let window = window.clone();
            let gate = Rc::new(InputGate {
                hwnd,
                hook: Cell::new(HHOOK::default()),
                region: RefCell::new(union),
                ignored: Cell::new(false),
                set_ignore: Box::new(move |ignore| window.set_ignore_cursor_events(ignore)),
            });
            gate.hook.set(
                SetWindowsHookExW(WH_MOUSE_LL, Some(mouse), None, 0)
                    .map_err(|error| format!("Failed to install search input hook: {error}"))?,
            );
            if !SetWindowSubclass(hwnd, Some(lifecycle), INPUT_SUBCLASS, 0).as_bool() {
                return Err("Failed to install search input lifecycle".into());
            }
            GATE.with(|slot| slot.replace(Some(Rc::clone(&gate))));
            gate
        };
        gate.refresh_cursor()
            .map_err(|error| format!("Failed to update search input passthrough: {error}"))
    }
}
