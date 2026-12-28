//! Windows가 아닌 곳에서 쓰는 가짜 장치. 창과 키는 개발용 화면이 보내고, 마이크 상태는 파일에 둔다.
//! 파일에 두는 까닭은 감시자 프로세스가 되살리는 것까지 실제로 확인하기 위해서다.

use crate::{App, Audio, MicInfo, guard::{MicErr, Win}, read_lines};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::time::{Duration, Instant};

#[derive(Serialize, Deserialize, Clone)]
struct SimMic {
    id: String,
    name: String,
    #[serde(default)]
    muted: bool,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
struct World {
    mics: Vec<SimMic>,
    /// 음소거 명령을 무시하는 고장
    stuck: bool,
    talking: bool,
}

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "kebab-case")]
pub enum SimCmd {
    Window { win: Option<Win> },
    Key,
    Password { on: bool },
    Plug { id: String, name: String },
    Unplug { id: String },
    UserMute { id: String, on: bool },
    Stuck { on: bool },
    Talking { on: bool },
}

struct SimAudio(String);

impl SimAudio {
    fn load(&self) -> World {
        std::fs::read_to_string(&self.0).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
    }
    fn save(&self, w: &World) {
        // 다른 프로세스가 반쯤 쓴 파일을 읽지 않게 바꿔치기한다.
        let tmp = format!("{}.{}", self.0, std::process::id());
        std::fs::write(&tmp, serde_json::to_string(w).unwrap()).and_then(|_| std::fs::rename(&tmp, &self.0)).unwrap();
    }
}

impl Audio for SimAudio {
    fn muted(&mut self, id: &str) -> Result<bool, MicErr> {
        self.load().mics.iter().find(|m| m.id == id).map(|m| m.muted).ok_or(MicErr::Missing)
    }
    fn set_muted(&mut self, id: &str, on: bool) -> Result<(), MicErr> {
        let mut w = self.load();
        if w.stuck {
            return Err(MicErr::Failed);
        }
        w.mics.iter_mut().find(|m| m.id == id).ok_or(MicErr::Missing)?.muted = on;
        self.save(&w);
        Ok(())
    }
    fn list(&mut self) -> Vec<MicInfo> {
        self.load().mics.into_iter().enumerate().map(|(i, m)| MicInfo { id: m.id, name: m.name, default: i == 0 }).collect()
    }
    fn peak(&mut self, _: &str) -> f32 {
        if self.load().talking { 0.3 } else { 0.004 }
    }
}

fn sim() -> SimAudio {
    SimAudio(std::env::var("SHH_SIM").expect("SHH_SIM에 가짜 마이크 파일 경로가 필요합니다"))
}

pub fn audio() -> Box<dyn Audio> {
    Box::new(sim())
}

static LAST_KEY: AtomicU64 = AtomicU64::new(0);

pub fn command(app: &mut App, cmd: SimCmd) {
    let file = sim();
    let mut w = file.load();
    match cmd {
        SimCmd::Window { win } => return app.window(win),
        SimCmd::Key => {
            LAST_KEY.store(app.now(), Relaxed);
            // 실제 앱처럼, 듣지 않기로 한 창에서는 키가 규칙까지 오지 않는다.
            if app.guard.listening() {
                app.key();
            }
            return;
        }
        SimCmd::Password { on } => {
            LAST_KEY.store(app.now(), Relaxed);
            return app.password(on);
        }
        SimCmd::Plug { id, name } => {
            let muted = w.mics.iter().any(|m| m.id == id && m.muted);
            w.mics.retain(|m| m.id != id);
            w.mics.push(SimMic { id, name, muted });
        }
        SimCmd::Unplug { id } => w.mics.retain(|m| m.id != id),
        SimCmd::UserMute { id, on } => w.mics.iter_mut().filter(|m| m.id == id).for_each(|m| m.muted = on),
        SimCmd::Stuck { on } => w.stuck = on,
        SimCmd::Talking { on } => w.talking = on,
    }
    file.save(&w);
}

pub fn run(mut app: App, _owner: u32) {
    let (tx, rx) = channel();
    read_lines(tx, || {});
    let step = Duration::from_millis(50);
    let mut next = Instant::now();
    loop {
        match rx.recv_timeout(next.saturating_duration_since(Instant::now())) {
            Ok(line) => {
                if !app.line(line) {
                    return;
                }
            }
            Err(RecvTimeoutError::Timeout) => {
                app.tick(app.now() - LAST_KEY.load(Relaxed));
                next = Instant::now() + step;
            }
            Err(RecvTimeoutError::Disconnected) => return,
        }
    }
}
