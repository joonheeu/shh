//! 언제 마이크를 끄고 언제 되살릴지 정하는 규칙. 운영체제를 부르지 않는다.

use serde::{Deserialize, Serialize};

pub const HOLD: u64 = 700;
/// 단축키를 누른 직후에는 치기 시작할 시간을 더 준다.
const MANUAL_HOLD: u64 = 3000;
/// 비밀번호 칸을 열어 둔 채 다른 일을 하면 이만큼 뒤에 되살린다.
const PASSWORD_IDLE: u64 = 4000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MicErr {
    Missing,
    Failed,
}

pub trait Mics {
    fn muted(&mut self, id: &str) -> Result<bool, MicErr>;
    fn set_muted(&mut self, id: &str, on: bool) -> Result<(), MicErr>;
    /// 되살려야 할 마이크 목록이 바뀔 때마다, 실제로 끄기 전에 부른다.
    fn owe(&mut self, ids: &[String]);
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Rect {
    fn has_center_of(&self, o: &Rect) -> bool {
        let (cx, cy) = (o.x + o.w / 2, o.y + o.h / 2);
        cx >= self.x && cx < self.x + self.w && cy >= self.y && cy < self.y + self.h
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Win {
    pub id: u64,
    pub exe: String,
    pub title: String,
    pub rect: Rect,
    /// 창이 놓인 모니터
    pub monitor: Rect,
    #[serde(default)]
    pub own: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct Exempt {
    pub exe: String,
    pub title: String,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub mic: Option<String>,
    pub broadcast: Option<Rect>,
    pub exempt: Vec<Exempt>,
    pub paused: bool,
    pub voice_first: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Reason {
    Window,
    Password,
    Manual,
    Test,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Problem {
    NoMic,
    MicMissing,
    MuteFailed,
    UnmuteFailed,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub muted: bool,
    pub leaking: bool,
    pub user_muted: bool,
    pub reason: Option<Reason>,
    pub problem: Option<Problem>,
    pub win: Option<Win>,
}

#[derive(Default)]
pub struct Guard {
    cfg: Config,
    win: Option<Win>,
    password: bool,
    test: bool,
    manual: Option<u64>,
    hold_until: u64,
    /// 우리가 끈 마이크
    held: Option<String>,
    /// 우리가 껐고 아직 되살리지 못한 마이크. held도 들어 있다.
    owed: Vec<String>,
    leaking: bool,
    user_muted: bool,
    mute_failed: bool,
    unmute_failed: bool,
    missing: bool,
    voice: Voice,
}

impl Guard {
    /// 지난 실행이 되살리지 못한 마이크 목록으로 시작한다.
    pub fn new(owed: Vec<String>) -> Self {
        Self { owed, ..Default::default() }
    }

    fn reason(&self) -> Option<Reason> {
        if self.test {
            return Some(Reason::Test);
        }
        let win = self.win.as_ref().filter(|w| !w.own)?;
        if self.manual == Some(win.id) {
            return Some(Reason::Manual);
        }
        if self.cfg.paused {
            return None;
        }
        if self.password {
            return Some(Reason::Password);
        }
        let on_air = self.cfg.broadcast.as_ref()?.has_center_of(&win.monitor);
        let exempt = self.cfg.exempt.iter().any(|e| e.exe == win.exe && e.title == win.title);
        (!on_air && !exempt).then_some(Reason::Window)
    }

    /// 이 값이 참일 때만 키 입력 시점을 듣는다.
    pub fn listening(&self) -> bool {
        self.reason().is_some()
    }

    /// 비밀번호 칸 확인은 방송 모니터의 창에서만 필요하다.
    pub fn wants_password_check(&self) -> bool {
        let on_air = |w: &Win| self.cfg.broadcast.as_ref().is_some_and(|b| b.has_center_of(&w.monitor));
        // 화면을 꽉 채운 창은 거의 게임이라 건드리지 않는다.
        !self.cfg.paused && self.win.as_ref().is_some_and(|w| !w.own && on_air(w) && w.rect != w.monitor)
    }

    pub fn voice_first(&self) -> bool {
        self.cfg.voice_first
    }

    pub fn busy(&self) -> bool {
        self.held.is_some() || self.leaking || self.cfg.voice_first
    }

    pub fn mic(&self) -> Option<&str> {
        self.cfg.mic.as_deref()
    }

    pub fn configure(&mut self, cfg: Config, mics: &mut dyn Mics) {
        if cfg.mic != self.cfg.mic || (cfg.paused && !self.cfg.paused) {
            self.manual = None;
            self.release(mics);
            self.mute_failed = false;
        }
        self.cfg = cfg;
        self.poll(mics);
    }

    pub fn set_window(&mut self, win: Option<Win>) {
        if self.win.as_ref().map(|w| w.id) != win.as_ref().map(|w| w.id) {
            self.password = false;
            if win.as_ref().map(|w| w.id) != self.manual {
                self.manual = None;
            }
        }
        self.win = win;
    }

    pub fn set_password(&mut self, on: bool, now: u64, mics: &mut dyn Mics) {
        let on = on && self.wants_password_check();
        if on && !self.password {
            self.password = true;
            self.mute(now, HOLD, mics);
        }
        self.password = on;
    }

    pub fn set_test(&mut self, on: bool, mics: &mut dyn Mics) {
        self.test = on;
        if !on {
            self.release(mics);
        }
    }

    /// 단축키: 지금 앞에 있는 창을 떠날 때까지 보호한다. 다시 누르면 푼다.
    pub fn toggle_manual(&mut self, now: u64, mics: &mut dyn Mics) {
        let Some(id) = self.win.as_ref().filter(|w| !w.own).map(|w| w.id) else { return };
        if self.manual == Some(id) {
            self.manual = None;
            self.release(mics);
        } else {
            self.manual = Some(id);
            self.mute(now, MANUAL_HOLD, mics);
        }
    }

    pub fn key(&mut self, now: u64, mics: &mut dyn Mics) {
        let Some(reason) = self.reason() else { return };
        // shortcut: 말하는지는 치기 시작할 때만 본다. 장치를 끈 뒤에는 앱도 목소리를 들을 수 없다.
        // 치는 중에 시작한 말까지 살리려면 가상 마이크가 필요하다.
        if reason == Reason::Window && self.cfg.voice_first && self.held.is_none() && (self.leaking || self.voice.talking()) {
            self.leaking = true;
            self.hold_until = now + HOLD;
            return;
        }
        self.mute(now, HOLD, mics);
    }

    fn mute(&mut self, now: u64, hold: u64, mics: &mut dyn Mics) {
        self.hold_until = self.hold_until.max(now + hold);
        self.leaking = false;
        if self.held.is_some() {
            return;
        }
        let Some(id) = self.cfg.mic.clone() else { return };
        match mics.muted(&id) {
            // 사용자가 꺼 둔 마이크는 우리 것이 아니므로 나중에 켜지도 않는다.
            Ok(true) if !self.owed.contains(&id) => {
                self.user_muted = true;
                return;
            }
            Err(MicErr::Missing) => {
                self.missing = true;
                return;
            }
            _ => {}
        }
        self.owe(&id, true, mics);
        let done = mics.set_muted(&id, true).is_ok() && mics.muted(&id) == Ok(true);
        self.mute_failed = !done;
        if done {
            self.held = Some(id);
        } else {
            // 늦게 꺼지는 장치일 수 있으니, 꺼진 게 안 보여도 켜라는 명령을 꼭 뒤에 보낸다.
            let _ = mics.set_muted(&id, false);
            self.settle(&id, mics);
        }
    }

    fn owe(&mut self, id: &str, on: bool, mics: &mut dyn Mics) {
        let before = self.owed.len();
        self.owed.retain(|o| o != id);
        if on {
            self.owed.push(id.into());
        }
        if self.owed.len() != before {
            mics.owe(&self.owed);
        }
    }

    /// 마이크 하나를 되살린다. 성공을 확인하기 전에는 목록에서 빼지 않는다.
    fn settle(&mut self, id: &str, mics: &mut dyn Mics) -> bool {
        let live = match mics.muted(id) {
            // 그사이 사용자가 직접 켰거나 이미 되살아났다.
            Ok(false) => true,
            Ok(true) => mics.set_muted(id, false).is_ok() && mics.muted(id) == Ok(false),
            // 뽑힌 장치도 음소거 상태를 기억하므로 다시 꽂힐 때까지 남겨 둔다.
            Err(_) => false,
        };
        if live {
            self.owe(id, false, mics);
        }
        live
    }

    pub fn release(&mut self, mics: &mut dyn Mics) {
        self.held = None;
        self.leaking = false;
        self.hold_until = 0;
        self.unmute_failed = false;
        for id in self.owed.clone() {
            if !self.settle(&id, mics) && mics.muted(&id) != Err(MicErr::Missing) {
                self.unmute_failed = true;
            }
        }
    }

    fn poll(&mut self, mics: &mut dyn Mics) {
        let state = self.cfg.mic.clone().map(|id| mics.muted(&id));
        self.missing = state == Some(Err(MicErr::Missing));
        self.user_muted = state == Some(Ok(true)) && !self.owed.iter().any(|o| Some(o) == self.cfg.mic.as_ref());
        if self.held.is_some() && state == Some(Ok(false)) {
            // 치는 도중 사용자가 직접 켰다. 다음 키에서 다시 끈다.
            let id = self.held.take().unwrap();
            self.owe(&id, false, mics);
        }
    }

    /// 짧은 간격으로 부른다. idle은 마지막 키보드·마우스 입력 뒤 지난 시간이다.
    pub fn tick(&mut self, now: u64, idle: u64, mics: &mut dyn Mics) {
        if self.reason() == Some(Reason::Password) && idle < PASSWORD_IDLE {
            self.mute(now, HOLD, mics);
        }
        if now >= self.hold_until && (self.held.is_some() || self.leaking || !self.owed.is_empty()) {
            self.release(mics);
        }
        self.poll(mics);
    }

    pub fn hear(&mut self, peak: f32) {
        if self.held.is_none() {
            self.voice.push(peak);
        }
    }

    pub fn state(&self) -> State {
        let problem = if self.unmute_failed {
            Some(Problem::UnmuteFailed)
        } else if self.cfg.mic.is_none() {
            Some(Problem::NoMic)
        } else if self.missing {
            Some(Problem::MicMissing)
        } else if self.mute_failed {
            Some(Problem::MuteFailed)
        } else {
            None
        };
        State {
            muted: self.held.is_some(),
            leaking: self.leaking,
            user_muted: self.user_muted,
            reason: self.reason(),
            problem,
            win: self.win.clone().filter(|w| !w.own),
        }
    }
}

/// 50ms마다 들어오는 소리 크기로 말하는 중인지 어림한다. 녹음하지 않는다.
#[derive(Default)]
struct Voice {
    recent: [f32; 10],
    at: usize,
    floor: f32,
}

impl Voice {
    fn push(&mut self, peak: f32) {
        self.recent[self.at] = peak;
        self.at = (self.at + 1) % self.recent.len();
        // 주변 소음은 바로 내려가고 천천히 올라간다.
        self.floor = if peak < self.floor || self.floor == 0.0 { peak } else { self.floor * 1.01 };
    }

    // shortcut: 기준값은 실제 방송 마이크로 맞추지 않은 어림값이다. Windows 실기에서 재고 고친다.
    fn talking(&self) -> bool {
        let line = (self.floor * 4.0).clamp(0.02, 0.2);
        self.recent.iter().filter(|p| **p > line).count() >= 5
    }
}

/// 읽지 않은 수처럼 자주 바뀌는 부분을 빼서 같은 창을 알아본다.
pub fn clean_title(raw: &str) -> String {
    let mut t = raw.trim();
    if let Some((n, rest)) = t.strip_prefix('(').and_then(|r| r.split_once(')'))
        && !n.is_empty()
        && n.chars().all(|c| c.is_ascii_digit() || c == '+')
    {
        t = rest.trim_start();
    }
    for tail in [" - Google Chrome", " - Chrome", " - Microsoft\u{200b} Edge", " - Microsoft Edge", " - Whale", " — Mozilla Firefox"] {
        t = t.strip_suffix(tail).unwrap_or(t);
    }
    t.trim_end().to_string()
}

/// 글자를 만드는 키인지만 답한다. 단축키·기능키·화면 전환 키는 뺀다.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn is_typing(vk: u16, shortcut_held: bool) -> bool {
    !shortcut_held
        && matches!(vk,
            0x08 | 0x0D | 0x20          // 지우기, 엔터, 스페이스
            | 0x30..=0x39 | 0x41..=0x5A // 숫자, 글자
            | 0x60..=0x6F               // 숫자 키패드
            | 0xBA..=0xC0 | 0xDB..=0xDF | 0xE2)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[derive(Default)]
    struct Fake {
        muted: HashMap<String, bool>,
        stuck: bool,
        /// 끈 직후에도 켜져 있다고 답하는 장치
        late: bool,
        owed: Vec<String>,
    }

    impl Mics for Fake {
        fn muted(&mut self, id: &str) -> Result<bool, MicErr> {
            self.muted.get(id).map(|m| *m && !self.late).ok_or(MicErr::Missing)
        }
        fn set_muted(&mut self, id: &str, on: bool) -> Result<(), MicErr> {
            if on {
                assert!(self.owed.iter().any(|o| o == id), "끄기 전에 되살릴 목록에 적어야 한다");
            }
            if !self.stuck {
                *self.muted.get_mut(id).ok_or(MicErr::Missing)? = on;
            }
            Ok(())
        }
        fn owe(&mut self, ids: &[String]) {
            self.owed = ids.to_vec();
        }
    }

    const ON_AIR: Rect = Rect { x: 0, y: 0, w: 1920, h: 1080 };
    const SIDE: Rect = Rect { x: 1920, y: 0, w: 1920, h: 1080 };

    fn win(id: u64, monitor: Rect, title: &str) -> Option<Win> {
        let rect = Rect { x: monitor.x + 10, y: 10, w: 500, h: 500 };
        Some(Win { id, exe: "chrome.exe".into(), title: title.into(), rect, monitor, own: false })
    }

    fn cfg() -> Config {
        Config { mic: Some("m".into()), broadcast: Some(ON_AIR), ..Default::default() }
    }

    fn setup() -> (Guard, Fake) {
        let mut mics = Fake { muted: HashMap::from([("m".into(), false), ("n".into(), false)]), ..Default::default() };
        let mut g = Guard::new(vec![]);
        g.configure(cfg(), &mut mics);
        g.set_window(win(1, SIDE, "매니저"));
        (g, mics)
    }

    #[test]
    fn mutes_only_off_air_and_restores_after_hold() {
        let (mut g, mut m) = setup();
        g.key(1000, &mut m);
        assert!(m.muted["m"] && g.state().muted);
        g.key(1500, &mut m);
        g.tick(1800, 0, &mut m);
        assert!(m.muted["m"], "계속 치면 끊지 않는다");
        g.tick(2200, 0, &mut m);
        assert!(!m.muted["m"] && m.owed.is_empty());

        g.set_window(win(2, ON_AIR, "게임"));
        assert!(!g.listening(), "방송 모니터에서는 키를 듣지 않는다");
        g.key(3000, &mut m);
        assert!(!m.muted["m"]);
    }

    #[test]
    fn exemption_is_per_title_not_per_browser() {
        let (mut g, mut m) = setup();
        g.configure(Config { exempt: vec![Exempt { exe: "chrome.exe".into(), title: "방송 채팅".into() }], ..cfg() }, &mut m);
        g.set_window(win(1, SIDE, "방송 채팅"));
        assert!(!g.listening());
        g.set_window(win(1, SIDE, "받은편지함"));
        assert!(g.listening());
    }

    #[test]
    fn never_unmutes_what_the_user_muted() {
        let (mut g, mut m) = setup();
        m.muted.insert("m".into(), true);
        g.key(1000, &mut m);
        g.tick(9000, 0, &mut m);
        g.release(&mut m);
        assert!(m.muted["m"] && g.state().user_muted && !g.state().muted);
    }

    #[test]
    fn user_unmute_during_hold_wins() {
        let (mut g, mut m) = setup();
        g.key(1000, &mut m);
        m.muted.insert("m".into(), false);
        g.tick(1100, 0, &mut m);
        assert!(!g.state().muted && m.owed.is_empty());
        m.muted.insert("m".into(), true);
        g.tick(5000, 0, &mut m);
        assert!(m.muted["m"], "그 뒤 사용자가 끈 것은 그대로 둔다");
    }

    #[test]
    fn unplugged_while_muted_is_restored_when_it_returns() {
        let (mut g, mut m) = setup();
        g.key(1000, &mut m);
        m.muted.remove("m");
        g.tick(1100, 0, &mut m);
        assert_eq!(g.state().problem, Some(Problem::MicMissing));
        g.tick(2000, 0, &mut m);
        g.configure(Config { mic: Some("n".into()), ..cfg() }, &mut m);
        assert_eq!(m.owed, ["m"]);
        assert_eq!(g.state().problem, None);
        m.muted.insert("m".into(), true);
        g.tick(3000, 0, &mut m);
        assert!(!m.muted["m"] && m.owed.is_empty());
    }

    #[test]
    fn restores_leftover_from_a_dead_run() {
        let mut m = Fake { muted: HashMap::from([("m".into(), true)]), ..Default::default() };
        let mut g = Guard::new(vec!["m".into()]);
        g.configure(cfg(), &mut m);
        assert!(!g.state().user_muted);
        g.tick(0, 0, &mut m);
        assert!(!m.muted["m"]);
    }

    #[test]
    fn reports_failures_and_keeps_retrying() {
        let (mut g, mut m) = setup();
        m.stuck = true;
        g.key(1000, &mut m);
        assert_eq!(g.state().problem, Some(Problem::MuteFailed));
        assert!(m.owed.is_empty());
        m.stuck = false;
        g.key(2000, &mut m);
        assert_eq!(g.state().problem, None);
        m.stuck = true;
        g.tick(3000, 0, &mut m);
        assert_eq!(g.state().problem, Some(Problem::UnmuteFailed));
        assert_eq!(m.owed, ["m"]);
        m.stuck = false;
        g.tick(3100, 0, &mut m);
        assert!(!m.muted["m"] && g.state().problem.is_none());
    }

    #[test]
    fn unconfirmed_mute_is_never_left_behind() {
        let (mut g, mut m) = setup();
        m.late = true;
        g.key(1000, &mut m);
        assert_eq!(g.state().problem, Some(Problem::MuteFailed));
        assert!(!m.muted["m"] && m.owed.is_empty());
    }

    #[test]
    fn pause_and_mic_change_release_at_once() {
        let (mut g, mut m) = setup();
        g.key(1000, &mut m);
        g.configure(Config { mic: Some("n".into()), ..cfg() }, &mut m);
        assert!(!m.muted["m"]);
        g.key(1100, &mut m);
        assert!(m.muted["n"]);
        g.configure(Config { mic: Some("n".into()), paused: true, ..cfg() }, &mut m);
        assert!(!m.muted["n"] && !g.listening());
    }

    #[test]
    fn password_field_mutes_on_focus_and_gives_up_when_idle() {
        let (mut g, mut m) = setup();
        g.set_window(win(2, ON_AIR, "로그인"));
        g.set_password(true, 1000, &mut m);
        assert!(m.muted["m"]);
        g.tick(3000, 100, &mut m);
        assert!(m.muted["m"]);
        g.tick(9000, 5000, &mut m);
        assert!(!m.muted["m"], "가만히 두면 되살린다");
        g.set_window(win(3, ON_AIR, "게임"));
        g.tick(9100, 0, &mut m);
        assert!(!m.muted["m"], "창을 옮기면 비밀번호 상태를 잊는다");
    }

    #[test]
    fn pause_wins_over_a_focused_password_field() {
        let (mut g, mut m) = setup();
        g.set_window(win(2, ON_AIR, "로그인"));
        g.set_password(true, 1000, &mut m);
        g.configure(Config { paused: true, ..cfg() }, &mut m);
        g.tick(1050, 0, &mut m);
        assert!(!m.muted["m"]);
    }

    #[test]
    fn hotkey_guards_the_front_window_until_it_loses_focus() {
        let (mut g, mut m) = setup();
        g.configure(Config { paused: true, ..cfg() }, &mut m);
        g.set_window(win(2, ON_AIR, "메모"));
        g.toggle_manual(1000, &mut m);
        assert!(m.muted["m"]);
        g.tick(4000, 0, &mut m);
        assert!(!m.muted["m"], "치지 않으면 되살린다");
        g.key(5000, &mut m);
        assert!(m.muted["m"]);
        g.toggle_manual(5100, &mut m);
        assert!(!m.muted["m"] && !g.listening());
        g.toggle_manual(6000, &mut m);
        g.set_window(win(3, ON_AIR, "게임"));
        assert!(!g.listening());
    }

    #[test]
    fn voice_first_leaks_openly_only_while_talking() {
        let (mut g, mut m) = setup();
        g.configure(Config { voice_first: true, ..cfg() }, &mut m);
        (0..20).for_each(|_| g.hear(0.005));
        g.key(1000, &mut m);
        assert!(m.muted["m"], "조용하면 끈다");
        g.tick(1700, 0, &mut m);
        (0..10).for_each(|_| g.hear(0.3));
        g.key(2000, &mut m);
        assert!(!m.muted["m"] && g.state().leaking);
        g.tick(2700, 0, &mut m);
        assert!(!g.state().leaking);
    }

    #[test]
    fn titles_and_keys() {
        assert_eq!(clean_title("(12) 방송 채팅 - Google Chrome"), "방송 채팅");
        assert_eq!(clean_title("(주)회사 단톡"), "(주)회사 단톡");
        assert_eq!(clean_title("(3)"), "");
        assert!(is_typing(0x41, false) && !is_typing(0x41, true));
        assert!(!is_typing(0x10, false) && !is_typing(0x09, false) && !is_typing(0x7C, false));
    }
}
