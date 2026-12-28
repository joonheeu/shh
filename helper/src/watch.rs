//! 보조 프로그램이 죽거나 멈추면 마이크를 되살리는 별도 프로세스.
//! 끈 마이크 목록을 파일에도 적어, 둘 다 강제로 꺼진 경우 다음 실행 때 되살린다.

use crate::{Audio, guard::MicErr, read_lines};
use std::io::Write;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::time::Duration;

const SILENCE: Duration = Duration::from_secs(3);

pub struct Watcher {
    journal: String,
    child: Option<Child>,
    owed: String,
}

impl Watcher {
    pub fn new(journal: String) -> Self {
        Self { journal, child: None, owed: "[]".into() }
    }

    pub fn owe(&mut self, ids: &[String]) {
        self.owed = serde_json::to_string(ids).unwrap();
        self.send(&self.owed.clone());
    }

    pub fn beat(&mut self) {
        self.send("");
    }

    fn write(&mut self, line: &str) -> bool {
        self.child.as_mut().and_then(|c| c.stdin.as_mut()).is_some_and(|w| w.write_all(format!("{line}\n").as_bytes()).is_ok())
    }

    fn send(&mut self, line: &str) {
        if self.write(line) {
            return;
        }
        // 감시자가 없으면 새로 띄우고 지금까지의 목록을 알려 준다.
        if let Some(mut old) = self.child.take() {
            let _ = old.kill();
            let _ = old.wait();
        }
        self.child = std::env::current_exe()
            .and_then(|exe| {
                Command::new(exe).args(["--watch", "--journal", &self.journal]).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()
            })
            .ok();
        let owed = self.owed.clone();
        self.write(&owed);
    }
}

pub fn read(journal: &str) -> Vec<String> {
    std::fs::read_to_string(journal).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn save(journal: &str, owed: &[String]) {
    let _ = if owed.is_empty() { std::fs::remove_file(journal) } else { std::fs::write(journal, serde_json::to_string(owed).unwrap()) };
}

/// 되살리지 못한 마이크만 남긴다.
fn restore(audio: &mut dyn Audio, owed: &mut Vec<String>) {
    owed.retain(|id| match audio.muted(id) {
        Ok(false) => false,
        Ok(true) => audio.set_muted(id, false).is_err() || audio.muted(id) != Ok(false),
        Err(_) => true,
    });
}

pub fn run(mut audio: Box<dyn Audio>, journal: &str) {
    let (tx, rx) = channel();
    read_lines(tx, || {});
    let mut owed = read(journal);
    loop {
        match rx.recv_timeout(SILENCE) {
            Ok(Some(line)) if line.is_empty() => {}
            Ok(Some(line)) => {
                owed = serde_json::from_str(&line).unwrap_or(owed);
                save(journal, &owed);
            }
            Err(RecvTimeoutError::Timeout) => {
                restore(&mut *audio, &mut owed);
                save(journal, &owed);
            }
            Ok(None) | Err(RecvTimeoutError::Disconnected) => break,
        }
    }
    for _ in 0..20 {
        restore(&mut *audio, &mut owed);
        save(journal, &owed);
        // 뽑힌 장치는 기다리지 않고 다음 실행에 맡긴다.
        if owed.iter().all(|id| audio.muted(id) == Err(MicErr::Missing)) {
            return;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
}
