//! Windows 연결부. 키가 눌린 시점, 앞에 있는 창, 비밀번호 칸, 녹음 장치를 다룬다.

use crate::{App, Audio, MicInfo, guard::{MicErr, Rect, Win, is_typing}, read_lines};
use std::cell::Cell;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering::Relaxed};
use std::sync::mpsc::channel;
use std::time::Duration;
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Dwm::{DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow};
use windows::Win32::Media::Audio::Endpoints::{IAudioEndpointVolume, IAudioMeterInformation};
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::System::Threading::*;
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::Input::*;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{HSTRING, PWSTR, Result, w};

const WM_LINE: u32 = WM_APP;
const WM_FRONT: u32 = WM_APP + 1;
const WM_PASSWORD: u32 = WM_APP + 2;
const TIMER: usize = 1;

struct WinAudio {
    devices: IMMDeviceEnumerator,
    open: HashMap<String, (IMMDevice, IAudioEndpointVolume)>,
    meter: Option<(String, IAudioMeterInformation)>,
}

pub fn audio() -> Box<dyn Audio> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let devices = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).expect("Windows 오디오 서비스에 연결하지 못했습니다");
        Box::new(WinAudio { devices, open: HashMap::new(), meter: None })
    }
}

impl WinAudio {
    fn volume(&mut self, id: &str) -> std::result::Result<IAudioEndpointVolume, MicErr> {
        unsafe {
            if !self.open.contains_key(id) {
                let device = self.devices.GetDevice(&HSTRING::from(id)).map_err(|_| MicErr::Missing)?;
                if device.GetState() != Ok(DEVICE_STATE_ACTIVE) {
                    return Err(MicErr::Missing);
                }
                let volume = device.Activate(CLSCTX_ALL, None).map_err(|_| MicErr::Failed)?;
                self.open.insert(id.into(), (device, volume));
            }
            let (device, volume) = &self.open[id];
            if device.GetState() == Ok(DEVICE_STATE_ACTIVE) {
                return Ok(volume.clone());
            }
            self.open.remove(id);
            Err(MicErr::Missing)
        }
    }

    /// 오류가 난 연결은 버리고 다음에 새로 연다.
    fn checked<T>(&mut self, id: &str, r: Result<T>) -> std::result::Result<T, MicErr> {
        r.map_err(|_| {
            self.open.remove(id);
            MicErr::Failed
        })
    }

    unsafe fn name(device: &IMMDevice) -> Result<String> {
        unsafe { Ok(device.OpenPropertyStore(STGM_READ)?.GetValue(&PKEY_Device_FriendlyName)?.to_string()) }
    }
}

unsafe fn take(p: PWSTR) -> String {
    unsafe {
        let s = p.to_string().unwrap_or_default();
        CoTaskMemFree(Some(p.0 as _));
        s
    }
}

impl Audio for WinAudio {
    fn muted(&mut self, id: &str) -> std::result::Result<bool, MicErr> {
        let r = unsafe { self.volume(id)?.GetMute() };
        self.checked(id, r).map(|b| b.as_bool())
    }

    fn set_muted(&mut self, id: &str, on: bool) -> std::result::Result<(), MicErr> {
        let r = unsafe { self.volume(id)?.SetMute(on, std::ptr::null()) };
        self.checked(id, r)
    }

    fn list(&mut self) -> Vec<MicInfo> {
        unsafe {
            // OBS와 디스코드의 '기본값'은 통신용 기본 장치를 따른다.
            let default = self.devices.GetDefaultAudioEndpoint(eCapture, eCommunications).and_then(|d| d.GetId()).map(|p| take(p)).ok();
            let Ok(all) = self.devices.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE) else { return vec![] };
            (0..all.GetCount().unwrap_or(0))
                .filter_map(|i| {
                    let device = all.Item(i).ok()?;
                    let id = take(device.GetId().ok()?);
                    Some(MicInfo { default: default.as_ref() == Some(&id), name: Self::name(&device).ok()?, id })
                })
                .collect()
        }
    }

    fn peak(&mut self, id: &str) -> f32 {
        unsafe {
            if self.meter.as_ref().is_none_or(|(open, _)| open != id) {
                let meter = self.devices.GetDevice(&HSTRING::from(id)).and_then(|d| d.Activate(CLSCTX_ALL, None));
                self.meter = meter.ok().map(|m| (id.into(), m));
            }
            let peak = self.meter.as_ref().and_then(|(_, m)| m.GetPeakValue().ok());
            if peak.is_none() {
                self.meter = None;
            }
            peak.unwrap_or(0.0)
        }
    }
}

fn rect(r: RECT) -> Rect {
    Rect { x: r.left, y: r.top, w: r.right - r.left, h: r.bottom - r.top }
}

unsafe fn front(owner: u32) -> Option<Win> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_invalid() {
            return None;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));

        let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
        if !GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut info).as_bool() {
            return None;
        }
        let mut frame = RECT::default();
        if DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &mut frame as *mut _ as _, size_of::<RECT>() as u32).is_err() {
            let _ = GetWindowRect(hwnd, &mut frame);
        }

        let mut buf = [0u16; 512];
        let len = GetWindowTextW(hwnd, &mut buf) as usize;
        let title = String::from_utf16_lossy(&buf[..len]);

        let mut exe = String::new();
        if let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            let mut len = buf.len() as u32;
            if QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok() {
                let path = String::from_utf16_lossy(&buf[..len as usize]);
                exe = path.rsplit('\\').next().unwrap_or_default().to_lowercase();
            }
            let _ = CloseHandle(process);
        }
        Some(Win { id: hwnd.0 as u64, exe, title, rect: rect(frame), monitor: rect(info.rcMonitor), own: pid == owner })
    }
}

const SHORTCUT_KEYS: [VIRTUAL_KEY; 4] = [VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN];
thread_local!(static HELD: Cell<u8> = const { Cell::new(0) });

/// 글자 키가 눌렸는지만 답한다. 키 번호는 이 함수 밖으로 나가지 않는다.
unsafe fn typed(input: LPARAM) -> bool {
    unsafe {
        let mut raw = RAWINPUT::default();
        let mut size = size_of::<RAWINPUT>() as u32;
        let read = GetRawInputData(HRAWINPUT(input.0 as _), RID_INPUT, Some(&mut raw as *mut _ as _), &mut size, size_of::<RAWINPUTHEADER>() as u32);
        if read == u32::MAX || raw.header.dwType != RIM_TYPEKEYBOARD.0 {
            return false;
        }
        let key = raw.data.keyboard;
        let released = key.Flags as u32 & RI_KEY_BREAK != 0;
        // 입력은 조금 늦게 도착하므로 지금 상태를 물으면 이미 뗀 Ctrl을 놓친다. 도착한 순서대로 센다.
        if let Some(i) = SHORTCUT_KEYS.iter().position(|vk| vk.0 == key.VKey) {
            HELD.with(|h| h.set(if released { h.get() & !(1 << i) } else { h.get() | 1 << i }));
        }
        !released && is_typing(key.VKey, HELD.get() != 0)
    }
}

/// 보호할 창이 앞에 있을 때만 켠다. 게임 중에는 키 입력을 아예 받지 않는다.
unsafe fn listen(hwnd: HWND, on: bool) -> bool {
    let device = RAWINPUTDEVICE {
        usUsagePage: 0x01,
        usUsage: 0x06,
        dwFlags: if on { RIDEV_INPUTSINK } else { RIDEV_REMOVE },
        hwndTarget: if on { hwnd } else { HWND::default() },
    };
    // 듣지 않는 동안 누르거나 뗀 것은 모르므로 시작할 때의 상태에서 센다.
    let held = SHORTCUT_KEYS.iter().enumerate().filter(|(_, vk)| unsafe { GetAsyncKeyState(vk.0 as i32) } < 0);
    HELD.set(held.fold(0, |bits, (i, _)| bits | 1 << i));
    unsafe { RegisterRawInputDevices(&[device], size_of::<RAWINPUTDEVICE>() as u32).is_ok() }
}

unsafe fn idle() -> u64 {
    let mut last = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    unsafe {
        let _ = GetLastInputInfo(&mut last);
        GetTickCount().wrapping_sub(last.dwTime) as u64
    }
}

static WINDOW: AtomicIsize = AtomicIsize::new(0);
static CHECK_PASSWORD: AtomicBool = AtomicBool::new(false);

fn post(msg: u32, value: usize) {
    unsafe {
        let _ = PostMessageW(Some(HWND(WINDOW.load(Relaxed) as _)), msg, WPARAM(value), LPARAM(0));
    }
}

unsafe extern "system" fn on_front(_: HWINEVENTHOOK, _: u32, _: HWND, _: i32, _: i32, _: u32, _: u32) {
    post(WM_FRONT, 0);
}

/// 응답 없는 앱에 물으면 오래 멈출 수 있어 별도 스레드에서 확인한다.
fn check_passwords() {
    std::thread::spawn(|| unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(uia) = CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_ALL) else { return };
        let mut last = false;
        loop {
            std::thread::sleep(Duration::from_millis(250));
            let on = CHECK_PASSWORD.load(Relaxed) && uia.GetFocusedElement().and_then(|e| e.CurrentIsPassword()).is_ok_and(|b| b.as_bool());
            // 켜져 있는 동안에는 반복해 알려, 창이 바뀌어 잊은 상태를 바로잡는다.
            if on || last {
                post(WM_PASSWORD, on as usize);
            }
            last = on;
        }
    });
}

unsafe extern "system" fn proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe { DefWindowProcW(hwnd, msg, w, l) }
}

pub fn run(mut app: App, owner: u32) {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let instance = GetModuleHandleW(None).unwrap().into();
        let class = WNDCLASSW { lpfnWndProc: Some(proc), hInstance: instance, lpszClassName: w!("ShhGuard"), ..Default::default() };
        RegisterClassW(&class);
        let hwnd = CreateWindowExW(WINDOW_EX_STYLE(0), w!("ShhGuard"), w!(""), WINDOW_STYLE(0), 0, 0, 0, 0, Some(HWND_MESSAGE), None, Some(instance), None)
            .expect("메시지 창을 만들지 못했습니다");
        WINDOW.store(hwnd.0 as isize, Relaxed);

        let (tx, rx) = channel();
        read_lines(tx, || post(WM_LINE, 0));
        check_passwords();
        let _hook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(on_front), 0, 0, WINEVENT_OUTOFCONTEXT);

        let mut listening = false;
        let mut interval = 0;
        app.window(front(owner));
        app.tick(idle());
        loop {
            let want = app.guard.listening();
            if want != listening && listen(hwnd, want) {
                listening = want;
            }
            CHECK_PASSWORD.store(app.guard.wants_password_check(), Relaxed);
            let next = if app.guard.busy() { 50 } else { 200 };
            if next != interval {
                SetTimer(Some(hwnd), TIMER, next, None);
                interval = next;
            }

            let mut msg = MSG::default();
            if GetMessageW(&mut msg, None, 0, 0).0 <= 0 {
                return;
            }
            match msg.message {
                WM_INPUT => {
                    if typed(msg.lParam) {
                        app.key();
                    }
                }
                WM_FRONT => app.window(front(owner)),
                WM_PASSWORD => app.password(msg.wParam.0 == 1),
                WM_TIMER => {
                    // 창을 다른 모니터로 옮기거나 제목이 바뀐 것도 여기서 알아챈다.
                    app.window(front(owner));
                    app.tick(idle());
                }
                WM_LINE => {
                    while let Ok(line) = rx.try_recv() {
                        if !app.line(line) {
                            return;
                        }
                    }
                }
                _ => {}
            }
            DispatchMessageW(&msg);
        }
    }
}
