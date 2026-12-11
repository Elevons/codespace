#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, RunEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;
use tauri_plugin_updater::UpdaterExt;

const START_TIMEOUT: Duration = Duration::from_secs(60);

// The running sidecar: the child to kill on exit and the port its map listens on, so the File menu
// can point the same server at another repository instead of starting a second one.
struct Session
{
    child: CommandChild,
    port: u16,
}

struct Running(Mutex<Option<Session>>);

fn main() {
    // WebKitGTK's DMA-BUF renderer shows a blank window on many Linux drivers.
    #[cfg(target_os = "linux")]
    std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Running(Mutex::new(None)))
        .setup(|app| {
            build_menu(&app.handle())?;
            // The folder picker blocks, so everything after setup runs off the main thread.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                match start(&handle) {
                    // A packaged build checks quietly for an update once the map is up.
                    Ok(true) => {
                        if node_binary().is_some() {
                            let _ = check_for_updates(&handle, true);
                        }
                    }
                    Ok(false) => {}
                    Err(message) => {
                        report(&handle, &message);
                        handle.exit(1);
                    }
                }
            });
            Ok(())
        })
        .on_menu_event(|app, event| {
            match event.id().0.as_str() {
                "open-repo" => {
                    let handle = app.clone();
                    std::thread::spawn(move || {
                        if let Err(message) = open_repo(&handle) {
                            report(&handle, &message);
                        }
                    });
                }
                "connect-agent" => {
                    let handle = app.clone();
                    std::thread::spawn(move || {
                        if let Err(message) = connect_agent(&handle) {
                            report(&handle, &message);
                        }
                    });
                }
                "disconnect-agent" => {
                    let handle = app.clone();
                    std::thread::spawn(move || {
                        if let Err(message) = disconnect_agent(&handle) {
                            report(&handle, &message);
                        }
                    });
                }
                "check-updates" => {
                    let handle = app.clone();
                    std::thread::spawn(move || {
                        if let Err(message) = check_for_updates(&handle, false) {
                            report(&handle, &message);
                        }
                    });
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Codespace");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            shutdown(handle);
        }
    });
}

fn build_menu(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open-repo", "Open repository…", true, Some("CmdOrCtrl+O"))?;
    // "Connect an agent…" works only in a packaged build, where the installer and the bundled Node are
    // both on disk; a dev run leaves the item disabled.
    let connect = MenuItem::with_id(app, "connect-agent", "Connect an agent…", packaged_installer(app).is_some(), None::<&str>)?;
    let disconnect = MenuItem::with_id(app, "disconnect-agent", "Disconnect agents…", packaged_installer(app).is_some(), None::<&str>)?;
    let updates = MenuItem::with_id(app, "check-updates", "Check for updates…", packaged_installer(app).is_some(), None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = PredefinedMenuItem::quit(app, None)?;
    if cfg!(target_os = "macos") {
        let services = PredefinedMenuItem::services(app, None)?;
        let hide = PredefinedMenuItem::hide(app, None)?;
        let hide_others = PredefinedMenuItem::hide_others(app, None)?;
        let show_all = PredefinedMenuItem::show_all(app, None)?;
        let about = PredefinedMenuItem::about(app, None, None)?;
        let app_menu = Submenu::with_items(app, "Codespace", true, &[
            &about, &separator, &updates, &separator, &services, &separator, &hide, &hide_others, &show_all, &separator, &quit,
        ])?;
        let close = PredefinedMenuItem::close_window(app, None)?;
        let file = Submenu::with_items(app, "File", true, &[&open, &connect, &disconnect, &separator, &close])?;
        let undo = PredefinedMenuItem::undo(app, None)?;
        let redo = PredefinedMenuItem::redo(app, None)?;
        let cut = PredefinedMenuItem::cut(app, None)?;
        let copy = PredefinedMenuItem::copy(app, None)?;
        let paste = PredefinedMenuItem::paste(app, None)?;
        let select_all = PredefinedMenuItem::select_all(app, None)?;
        let edit = Submenu::with_items(app, "Edit", true, &[&undo, &redo, &separator, &cut, &copy, &paste, &select_all])?;
        let minimize = PredefinedMenuItem::minimize(app, None)?;
        let maximize = PredefinedMenuItem::maximize(app, None)?;
        let fullscreen = PredefinedMenuItem::fullscreen(app, None)?;
        let window = Submenu::with_items(app, "Window", true, &[&minimize, &maximize, &fullscreen])?;
        let menu = Menu::with_items(app, &[&app_menu, &file, &edit, &window])?;
        app.set_menu(menu)?;
    } else {
        let file = Submenu::with_items(app, "File", true, &[&open, &connect, &disconnect, &updates, &separator, &quit])?;
        let menu = Menu::with_items(app, &[&file])?;
        app.set_menu(menu)?;
    }
    Ok(())
}

// First run: ask for a repository, then serve it. Returns whether it served one.
fn start(app: &AppHandle) -> Result<bool, String> {
    let Some(repo) = pick(app)? else {
        app.exit(0);
        return Ok(false);
    };
    serve(app, &repo)?;
    Ok(true)
}

// The File menu's "Open repository…": reuse the running server when there is one, otherwise start it.
fn open_repo(app: &AppHandle) -> Result<(), String> {
    let Some(repo) = pick(app)? else {
        return Ok(());
    };
    let running = app.state::<Running>().0.lock().unwrap().as_ref().map(|session| (session.port, session.child.pid()));
    match running {
        Some((port, pid)) => {
            switch(port, &repo)?;
            write_desktop_file(port, pid, &repo)?;
            show(app, port)
        }
        None => serve(app, &repo),
    }
}

// The packaged installer and the Node binary sit inside a built app; a dev run has neither.
fn node_binary() -> Option<PathBuf> {
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    let path = std::env::current_exe().ok()?.parent()?.join(name);
    path.exists().then_some(path)
}

fn packaged_installer(app: &AppHandle) -> Option<PathBuf> {
    let installer = app.path().resource_dir().ok()?.join("desktop").join("mcp").join("Install.ts");
    (installer.exists() && node_binary().is_some()).then_some(installer)
}

// The File menu's "Connect an agent…": list the agents found here, ask, then write each one's config.
fn connect_agent(app: &AppHandle) -> Result<(), String> {
    let installer = packaged_installer(app).ok_or("This is not a packaged build, so it cannot install itself into an agent.")?;
    let node = node_binary().ok_or("The bundled Node was not found.")?;

    let listing = run_installer(&node, &installer, &[])?;
    if listing.starts_with("No coding agent") {
        return Err(listing);
    }

    let agreed = app
        .dialog()
        .message(format!("Install Codespace into the coding agents found on this machine?\n\n{listing}"))
        .title("Connect an agent")
        .buttons(MessageDialogButtons::YesNo)
        .blocking_show();
    if !agreed {
        return Ok(());
    }

    let result = run_installer(&node, &installer, &["--yes"])?;
    app.dialog().message(result).title("Codespace").kind(MessageDialogKind::Info).blocking_show();
    Ok(())
}

// The File menu's "Disconnect agents…": list the agents found here, ask, then strip each one's config
// entry and clear the staged app folder.
fn disconnect_agent(app: &AppHandle) -> Result<(), String> {
    let installer = packaged_installer(app).ok_or("This is not a packaged build, so it cannot remove itself from an agent.")?;
    let node = node_binary().ok_or("The bundled Node was not found.")?;

    let listing = run_installer(&node, &installer, &[])?;
    if listing.starts_with("No coding agent") {
        return Err(listing);
    }

    let agreed = app
        .dialog()
        .message(format!("Remove Codespace from the coding agents found on this machine?\n\n{listing}"))
        .title("Disconnect agents")
        .buttons(MessageDialogButtons::YesNo)
        .blocking_show();
    if !agreed {
        return Ok(());
    }

    let result = run_installer(&node, &installer, &["--remove", "--yes"])?;
    app.dialog().message(result).title("Codespace").kind(MessageDialogKind::Info).blocking_show();
    Ok(())
}

fn run_installer(node: &PathBuf, installer: &PathBuf, extra: &[&str]) -> Result<String, String> {
    // The resource folder carries a \\?\ prefix on Windows, and Node's module loader chokes on a
    // script path that keeps it, so the run names the installer the way serve already names the map.
    let mut command = std::process::Command::new(clean(node));
    command.arg("--disable-warning=ExperimentalWarning").arg("--experimental-transform-types").arg(clean(installer));
    for argument in extra {
        command.arg(argument);
    }
    let output = command.output().map_err(|error| error.to_string())?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() { format!("The installer failed ({}).", output.status) } else { stderr });
    }
    Ok(stdout)
}

fn pick(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    let Some(picked) = app.dialog().file().set_title("Choose the repository to map").blocking_pick_folder() else {
        return Ok(None);
    };
    Ok(Some(picked.into_path().map_err(|error| error.to_string())?))
}

// Look for a newer release. When quiet, a run that finds nothing says nothing and returns.
fn check_for_updates(app: &AppHandle, quiet: bool) -> Result<(), String> {
    let updater = app.updater().map_err(|error| error.to_string())?;
    let found = tauri::async_runtime::block_on(updater.check()).map_err(|error| error.to_string())?;

    let Some(update) = found else {
        if !quiet {
            let current = app.package_info().version.to_string();
            app.dialog().message(format!("Codespace {current} is the newest version.")).title("Codespace").kind(MessageDialogKind::Info).blocking_show();
        }
        return Ok(());
    };

    let agreed = app
        .dialog()
        .message(format!("Codespace {} is available. Install it and restart?", update.version))
        .title("Update available")
        .buttons(MessageDialogButtons::YesNo)
        .blocking_show();
    if !agreed {
        return Ok(());
    }

    tauri::async_runtime::block_on(update.download_and_install(|_chunk, _total| {}, || {}))
        .map(|_| ())
        .map_err(|error| format!("The update failed: {error}"))?;
    app.dialog().message("Codespace was updated. It will restart now.").title("Codespace").kind(MessageDialogKind::Info).blocking_show();
    app.restart();
}

fn serve(app: &AppHandle, repo: &PathBuf) -> Result<(), String> {
    let port = free_port()?;

    let resources = app.path().resource_dir().map_err(|error| error.to_string())?;
    let server = resources.join("codespace").join("src").join("server").join("Server.ts");
    let arguments = vec![
        "--experimental-transform-types".to_string(),
        clean(&server),
        "--repo".to_string(),
        clean(repo),
        "--port".to_string(),
        port.to_string(),
    ];

    let (mut events, child) = app
        .shell()
        .sidecar("node")
        .map_err(|error| error.to_string())?
        .args(arguments)
        .env("HOST", "127.0.0.1")
        .spawn()
        .map_err(|error| error.to_string())?;

    // The event channel must be drained or the child can block on a full pipe.
    tauri::async_runtime::spawn(async move { while events.recv().await.is_some() {} });

    let pid = child.pid();
    *app.state::<Running>().0.lock().unwrap() = Some(Session { child, port });

    wait_until_ready(port)?;
    write_desktop_file(port, pid, repo)?;
    show(app, port)
}

// Windows resource paths carry a \\?\ prefix that Node does not need.
fn clean(path: &PathBuf) -> String {
    path.to_string_lossy().trim_start_matches(r"\\?\").to_string()
}

fn free_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| error.to_string())?;
    listener.local_addr().map(|address| address.port()).map_err(|error| error.to_string())
}

// Point the running server at another repository, through the same write route the map uses.
fn switch(port: u16, repo: &PathBuf) -> Result<(), String> {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(2)).map_err(|error| error.to_string())?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let body = serde_json::json!({ "path": clean(repo) }).to_string();
    let request = format!(
        "POST /api/repo HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    stream.write_all(request.as_bytes()).map_err(|error| error.to_string())?;
    let mut reply = String::new();
    let _ = stream.read_to_string(&mut reply);
    let status = reply.lines().next().unwrap_or("").to_string();
    if status.contains(" 200") {
        Ok(())
    } else {
        Err(format!("The map refused the new repository ({status})."))
    }
}

fn is_ready(port: u16) -> bool {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&address, Duration::from_millis(500)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let request = "GET /api/repo HTTP/1.0\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n";
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut reply = String::new();
    let _ = stream.read_to_string(&mut reply);
    reply.lines().next().map_or(false, |status| status.contains(" 200"))
}

fn wait_until_ready(port: u16) -> Result<(), String> {
    let started = Instant::now();
    while !is_ready(port) {
        if started.elapsed() > START_TIMEOUT {
            return Err("The Codespace server did not start in time.".to_string());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    Ok(())
}

fn show(app: &AppHandle, port: u16) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("The main window is missing.")?;
    window
        .eval(&format!("window.location.replace('http://localhost:{port}/')"))
        .map_err(|error| error.to_string())
}

fn report(app: &AppHandle, message: &str) {
    app.dialog().message(message).title("Codespace").kind(MessageDialogKind::Error).blocking_show();
}

fn desktop_file() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".codespace").join("desktop.json"))
}

fn write_desktop_file(port: u16, pid: u32, repo: &PathBuf) -> Result<(), String> {
    let Some(file) = desktop_file() else {
        return Ok(());
    };
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder).map_err(|error| error.to_string())?;
    }
    let body = serde_json::json!({ "port": port, "pid": pid, "repo": clean(repo) });
    std::fs::write(file, body.to_string()).map_err(|error| error.to_string())
}

fn shutdown(app: &AppHandle) {
    if let Some(session) = app.state::<Running>().0.lock().unwrap().take() {
        let _ = session.child.kill();
    }
    if let Some(file) = desktop_file() {
        let _ = std::fs::remove_file(file);
    }
}
