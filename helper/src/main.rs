//! Electron 앱이 띄우는 보조 프로그램. 표준 입력으로 설정을 받고 표준 출력으로 상태를 알린다.
//! `--watch`로 실행하면 이 프로그램이 죽거나 멈췄을 때 마이크를 되살리는 감시자가 된다.
#![windows_subsystem = "windows"]

mod guard;
#[cfg_attr(windows, path = "win.rs")]
#[cfg_attr(not(windows), path = "sim.rs")]
mod os;
mod watch;

use guard::{Config, Guard, MicErr, Mics, State, clean_title};
use serde::{Deserialize, Serialize};
use std::io::{BufRead, Write};
use std::sync::mpsc::Sender;
use std::time::Instant;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MicInfo {
    pub id: String,
    pub name: String,
    pub default: bool,
}

/// 운영체제의 녹음 장치
pub trait Audio {
    fn muted(&mut self, id: &str) -> Result<bool, MicErr>;
    fn set_muted(&mut self, id: &str, on: bool) -> Result<(), MicErr>;
    fn list(&mut self) -> Vec<MicInfo>;
    /// 다른 앱이 마이크를 쓰는 동안의 소리 크기(0~1). 직접 녹음하지 않는다.
    fn peak(&mut self, id: &str) -> f32;
}

struct Wired {
    audio: Box<dyn Audio>,
    watcher: watch::Watcher,
}

impl Mics for Wired {
    fn muted(&mut self, id: &str) -> Result<bool, MicErr> {
        self.audio.muted(id)
    }
    fn set_muted(&mut self, id: &str, on: bool) -> Result<(), MicErr> {
        self.audio.set_muted(id, on)
    }
    fn owe(&mut self, ids: &[String]) {
        self.watcher.owe(ids);
    }
}

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "kebab-case")]
enum Cmd {
    Config(Config),
    /// 단축키를 눌렀다
    Manual,
    /// 첫 설정의 소리 확인
    Test { on: bool },
    /// 마이크 되살리기를 다시 시도한다
    Unmute,
    #[cfg(not(windows))]
    Sim(os::SimCmd),
}

#[derive(Serialize)]
#[serde(tag = "t", rename_all = "kebab-case")]
enum Event<'a> {
    State(&'a State),
    Mics { list: &'a [MicInfo] },
    Beat,
}

pub struct App {
    pub guard: Guard,
    mics: Wired,
    start: Instant,
    last: Option<State>,
    list: Vec<MicInfo>,
    slow: Option<u64>,
    configured: bool,
}

impl App {
    fn now(&self) -> u64 {
        self.start.elapsed().as_millis() as u64
    }

    pub fn key(&mut self) {
        self.guard.key(self.now(), &mut self.mics);
        self.publish();
    }

    pub fn window(&mut self, win: Option<guard::Win>) {
        self.guard.set_window(win.map(|w| guard::Win { title: clean_title(&w.title), ..w }));
        self.publish();
    }

    pub fn password(&mut self, on: bool) {
        self.guard.set_password(on, self.now(), &mut self.mics);
        self.publish();
    }

    pub fn tick(&mut self, idle: u64) {
        let now = self.now();
        if self.guard.voice_first()
            && let Some(id) = self.guard.mic()
        {
            let peak = self.mics.audio.peak(id);
            self.guard.hear(peak);
        }
        self.guard.tick(now, idle, &mut self.mics);
        if self.slow.is_none_or(|at| now >= at + 1000) {
            self.mics.watcher.beat();
            emit(&Event::Beat);
            let list = self.mics.audio.list();
            if list != self.list || self.slow.is_none() {
                emit(&Event::Mics { list: &list });
                self.list = list;
            }
            self.slow = Some(now);
        }
        self.publish();
    }

    /// 앱이 닫혔으면 거짓을 돌려준다.
    pub fn line(&mut self, line: Option<String>) -> bool {
        let Some(line) = line else {
            self.guard.release(&mut self.mics);
            return false;
        };
        let now = self.now();
        match serde_json::from_str(&line) {
            Ok(Cmd::Config(cfg)) => {
                self.configured = true;
                self.guard.configure(cfg, &mut self.mics);
            }
            Ok(Cmd::Manual) => self.guard.toggle_manual(now, &mut self.mics),
            Ok(Cmd::Test { on }) => self.guard.set_test(on, &mut self.mics),
            Ok(Cmd::Unmute) => self.guard.release(&mut self.mics),
            #[cfg(not(windows))]
            Ok(Cmd::Sim(cmd)) => os::command(self, cmd),
            Err(e) => eprintln!("알 수 없는 명령: {e}"),
        }
        self.publish();
        true
    }

    fn publish(&mut self) {
        let state = self.guard.state();
        if self.configured && self.last.as_ref() != Some(&state) {
            emit(&Event::State(&state));
            self.last = Some(state);
        }
    }
}

fn emit(event: &Event) {
    let mut out = std::io::stdout().lock();
    // 앱이 사라졌으면 곧 표준 입력이 닫히면서 정리된다.
    let _ = serde_json::to_writer(&mut out, event).map_err(std::io::Error::from).and_then(|_| out.write_all(b"\n")).and_then(|_| out.flush());
}

/// 표준 입력을 한 줄씩 넘기고, 닫히면 None을 넘긴다.
pub fn read_lines(tx: Sender<Option<String>>, wake: impl Fn() + Send + 'static) {
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            let _ = tx.send(Some(line));
            wake();
        }
        let _ = tx.send(None);
        wake();
    });
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let value = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    let journal = value("--journal").expect("--journal <파일>이 필요합니다");
    if args.iter().any(|a| a == "--watch") {
        return watch::run(os::audio(), &journal);
    }
    let owed = watch::read(&journal);
    let mut watcher = watch::Watcher::new(journal);
    watcher.owe(&owed);
    let app = App {
        guard: Guard::new(owed),
        mics: Wired { audio: os::audio(), watcher },
        start: Instant::now(),
        last: None,
        list: vec![],
        slow: None,
        configured: false,
    };
    os::run(app, value("--owner").and_then(|p| p.parse().ok()).unwrap_or(0));
}
