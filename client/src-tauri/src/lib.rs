use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::Manager;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

fn is_pid_alive(pid: u32) -> bool {
  Command::new("/bin/kill")
    .args(["-0", &pid.to_string()])
    .status()
    .map(|s| s.success())
    .unwrap_or(false)
}

fn shutdown_sidecar(child_slot: &Arc<Mutex<Option<CommandChild>>>) {
  let child = match child_slot.lock() {
    Ok(mut guard) => guard.take(),
    Err(_) => None,
  };

  if let Some(child) = child {
    let pid = child.pid();

    #[cfg(unix)]
    {
      // Ask the sidecar to exit gracefully so it closes HTTP sockets and exiftool workers.
      let _ = Command::new("/bin/kill")
        .args(["-TERM", &pid.to_string()])
        .status();

      for _ in 0..10 {
        if !is_pid_alive(pid) {
          return;
        }
        std::thread::sleep(Duration::from_millis(100));
      }

      // Force-kill any remaining direct children (e.g., exiftool/dcraw) and then the sidecar.
      let _ = Command::new("/usr/bin/pkill")
        .args(["-KILL", "-P", &pid.to_string()])
        .status();
    }

    let _ = child.kill();
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let sidecar_child: Arc<Mutex<Option<CommandChild>>> = Arc::new(Mutex::new(None));
  let sidecar_for_setup = Arc::clone(&sidecar_child);
  let sidecar_for_exit = Arc::clone(&sidecar_child);

  let app = tauri::Builder::default()
    .plugin(tauri_plugin_shell::init())
    .setup(move |app| {
      let resource_path = app
        .path()
        .resource_dir()
        .unwrap()
        .join("_up_/_up_/server/src/index.ts");
      let sidecar_command = app
        .shell()
        .sidecar("bun")
        .expect("failed to create sidecar command")
        .args([resource_path.to_str().unwrap()])
        .env("SIGHT_PARENT_PID", std::process::id().to_string())
        .current_dir(std::env::temp_dir());

      let (mut rx, child) = sidecar_command
        .spawn()
        .expect("Failed to spawn sidecar");

      if let Ok(mut guard) = sidecar_for_setup.lock() {
        *guard = Some(child);
      }

      tauri::async_runtime::spawn(async move {
        while let Some(event) = rx.recv().await {
          if let CommandEvent::Stdout(line) = event {
            println!("server stdout: {}", String::from_utf8_lossy(&line));
          } else if let CommandEvent::Stderr(line) = event {
            eprintln!("server stderr: {}", String::from_utf8_lossy(&line));
          }
        }
      });

      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application");

  app.run(move |_app_handle, event| {
    if let tauri::RunEvent::Exit = event {
      shutdown_sidecar(&sidecar_for_exit);
    }
  });
}
