use std::{
    panic::{catch_unwind, resume_unwind, AssertUnwindSafe},
    sync::{mpsc, Arc, Mutex, MutexGuard},
    thread,
    time::Duration,
};

use clipboard_rs::ClipboardContext;
use serde_json::{json, Value};
use tauri::{
    ipc::{CallbackFn, InvokeBody, InvokeResponse},
    test::{get_ipc_response, mock_context, noop_assets, INVOKE_KEY},
    webview::InvokeRequest,
    WebviewUrl, WebviewWindowBuilder,
};

use super::{
    ClipboardImageCache, ClipboardRuntime, ClipboardRuntimeInner, ClipboardRuntimeState,
    ClipboardSnapshot,
};
use crate::core::{database::DatabaseRuntime, storage::StorageRuntime};

struct Fixture {
    clipboard: ClipboardRuntime,
    storage: StorageRuntime,
    database: DatabaseRuntime,
    _root: tempfile::TempDir,
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().expect("private clipboard fixture");
        let database =
            tauri::async_runtime::block_on(DatabaseRuntime::initialize_for_tests(root.path()))
                .expect("fixture database");
        let cache = root.path().join("cache");
        let storage = StorageRuntime::new(database.clone(), cache.clone());
        let clipboard = ClipboardRuntime {
            inner: Arc::new(ClipboardRuntimeInner {
                state: Mutex::new(ClipboardRuntimeState::default()),
                context: Mutex::new(ClipboardContext::new().expect("clipboard formats")),
                image_cache: ClipboardImageCache::for_tests(cache.join("clipboard")),
                watcher_shutdown: Mutex::new(None),
                storage: Some(storage.clone()),
            }),
        };
        Self {
            clipboard,
            storage,
            database,
            _root: root,
        }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        tauri::async_runtime::block_on(self.database.pool().close());
    }
}

fn poison_context(context: MutexGuard<'_, ClipboardContext>) {
    let poisoned = catch_unwind(AssertUnwindSafe(move || {
        let _context = context;
        resume_unwind(Box::new("controlled clipboard failure"));
    }));
    assert!(poisoned.is_err());
}

fn request(command: &str, body: Value) -> InvokeRequest {
    InvokeRequest {
        cmd: command.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: "http://tauri.localhost".parse().expect("test URL"),
        body: InvokeBody::Json(body),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.into(),
    }
}

fn assert_dispatch_stays_responsive(
    clipboard: ClipboardRuntime,
    command: &'static str,
    body: Value,
    release: impl FnOnce(),
) {
    let app = crate::testing::test_builder()
        .manage(clipboard)
        .build(mock_context(noop_assets()))
        .expect("test app");
    let window = WebviewWindowBuilder::new(&app, "main", WebviewUrl::default())
        .visible(false)
        .build()
        .expect("test webview");
    let initial_epoch = get_ipc_response(
        &window,
        request("get_search_window_renderer_epoch", json!({})),
    )
    .expect("initial window response")
    .deserialize::<u64>()
    .expect("initial renderer epoch");
    let (clipboard_sender, clipboard_response) = mpsc::channel();
    let (window_sender, window_response) = mpsc::channel();
    let dispatch = thread::spawn(move || {
        window.clone().on_message(
            request(command, body),
            Box::new(move |_, _, response, _, _| {
                clipboard_sender.send(response).expect("clipboard response");
            }),
        );
        window.on_message(
            request("get_search_window_renderer_epoch", json!({})),
            Box::new(move |_, _, response, _, _| {
                window_sender.send(response).expect("window response");
            }),
        );
    });

    let window_result = window_response.recv_timeout(Duration::from_secs(2));
    let clipboard_pending = matches!(
        clipboard_response.try_recv(),
        Err(mpsc::TryRecvError::Empty)
    );
    release();
    dispatch.join().expect("IPC dispatch completed");
    let clipboard_result = clipboard_response.recv_timeout(Duration::from_secs(5));

    match window_result.expect("window command responds while clipboard is waiting") {
        InvokeResponse::Ok(body) => {
            assert_eq!(
                body.deserialize::<u64>().expect("renderer epoch"),
                initial_epoch
            );
        }
        InvokeResponse::Err(error) => panic!("window command failed: {}", error.0),
    }
    assert!(
        clipboard_pending,
        "clipboard must wait until its lock is released"
    );
    match clipboard_result.expect("clipboard command returns after its lock is released") {
        InvokeResponse::Err(error) => {
            assert_eq!(error.0, json!("poisoned lock: another task failed inside"));
        }
        InvokeResponse::Ok(_) => panic!("clipboard failure must reach the caller"),
    }
}

#[test]
fn user_given_storage_maintenance_when_pasting_then_window_commands_remain_responsive() {
    let fixture = Fixture::new();
    poison_context(fixture.clipboard.inner.context.lock().expect("context"));
    let maintenance =
        tauri::async_runtime::block_on(fixture.storage.exclusive()).expect("maintenance");

    assert_dispatch_stays_responsive(
        fixture.clipboard.clone(),
        "read_clipboard_payload",
        json!({}),
        || drop(maintenance),
    );
}

#[test]
fn user_given_storage_maintenance_when_pasting_from_a_shortcut_then_window_commands_remain_responsive(
) {
    let fixture = Fixture::new();
    fixture
        .clipboard
        .inner
        .state
        .lock()
        .expect("snapshot")
        .remember_snapshot(ClipboardSnapshot {
            snapshot_id: "fixture".into(),
            observed_at: 0,
            text: Some("fixture text".into()),
            html: None,
            html_source_url: None,
            html_images: Vec::new(),
            image_paths: Vec::new(),
            file_paths: Vec::new(),
            fragments: Vec::new(),
        });
    fixture.clipboard.authorize_shortcut_auto_paste();
    poison_context(fixture.clipboard.inner.context.lock().expect("context"));
    let maintenance =
        tauri::async_runtime::block_on(fixture.storage.exclusive()).expect("maintenance");

    assert_dispatch_stays_responsive(
        fixture.clipboard.clone(),
        "consume_shortcut_auto_paste_payload",
        json!({ "maxAgeMs": u64::MAX }),
        || drop(maintenance),
    );
}

#[test]
fn user_given_a_busy_clipboard_when_copying_then_window_commands_remain_responsive() {
    let fixture = Fixture::new();
    let context = fixture.clipboard.inner.context.lock().expect("context");

    assert_dispatch_stays_responsive(
        fixture.clipboard.clone(),
        "write_clipboard_text",
        json!({ "text": "test content must never reach the system clipboard" }),
        || poison_context(context),
    );
}
