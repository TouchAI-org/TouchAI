use super::*;
use std::sync::Arc;
use tauri::ipc::InvokeResponseBody;
use tokio::sync::Notify;

#[tokio::test]
async fn user_can_cancel_a_unix_command_that_exits_just_before_cancellation_arrives() {
    let shell = resolve_shell(Some(BuiltInCommandShell::Sh)).await.unwrap();
    let mut command = Command::new(shell.program);
    command
        .args(["-c", "exit 0"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let mut process = ManagedProcess::spawn(command, "sh").unwrap();
    assert!(process.child.inner_mut().wait().await.unwrap().success());
    assert!(process.stop("sh").await.unwrap().unwrap().success());
}

fn request(id: &str, command: &str, directory: &Path) -> BuiltInBashExecutionRequest {
    serde_json::from_value(serde_json::json!({
        "executionId": id,
        "command": command,
        "shell": "sh",
        "workingDirectory": directory,
        "allowedWorkingDirectories": [directory],
        "timeoutMs": 5000,
    }))
    .unwrap()
}

#[tokio::test]
async fn user_runs_installed_unix_shells_with_their_own_syntax_directory_and_exit_code() {
    let fixture = tempfile::tempdir().unwrap();
    std::fs::write(fixture.path().join("marker"), "ready").unwrap();
    for (shell, script, missing) in [
        (
            BuiltInCommandShell::Bash,
            "[[ -n $BASH_VERSION ]] && cat marker; printf '中文'; printf '错误' >&2; exit 7",
            "BASH_UNAVAILABLE",
        ),
        (
            BuiltInCommandShell::Zsh,
            "[[ -n $ZSH_VERSION ]] && cat marker; printf '中文'; printf '错误' >&2; exit 7",
            "ZSH_UNAVAILABLE",
        ),
        (
            BuiltInCommandShell::Sh,
            "test -f marker && cat marker; printf '中文'; printf '错误' >&2; exit 7",
            "SH_UNAVAILABLE",
        ),
    ] {
        let mut input = request("explicit-unix", script, fixture.path());
        input.shell = Some(shell);
        match execute_bash(input, &BashExecutionRegistry::new(), None).await {
            Ok(result) => {
                assert_eq!(result.shell, shell.as_str());
                assert_eq!(result.stdout, "ready中文");
                assert_eq!(result.stderr, "错误");
                assert_eq!(result.exit_code, Some(7));
                assert!(!result.success);
            }
            Err(error) if shell != BuiltInCommandShell::Sh => assert_eq!(error, missing),
            Err(error) => panic!("system sh must run: {error}"),
        }
    }
}

#[tokio::test]
async fn user_gets_the_advertised_unix_default_when_omitting_the_interpreter() {
    let fixture = tempfile::tempdir().unwrap();
    let shell = resolve_shell(None).await.unwrap().shell;
    let mut input = request("automatic-unix", "echo ready", fixture.path());
    input.shell = None;
    let result = execute_bash(input, &BashExecutionRegistry::new(), None)
        .await
        .unwrap();
    assert_eq!(result.shell, shell.as_str());
    assert!(result.success);
    assert_eq!(result.stdout, "ready");
}

#[tokio::test]
async fn user_cancels_an_unlimited_unix_script_after_its_first_streamed_output() {
    let fixture = tempfile::tempdir().unwrap();
    let registry = BashExecutionRegistry::new();
    let ready = Arc::new(Notify::new());
    let observe = Arc::clone(&ready);
    let stream = Channel::new(move |body: InvokeResponseBody| {
        let chunk = body.deserialize::<BuiltInBashStreamChunk>()?;
        if chunk.chunk.contains("ready") {
            observe.notify_one();
        }
        Ok(())
    });
    let mut input = request(
        "cancel-unix",
        "printf 'ready\\n'; sleep 30; printf forbidden",
        fixture.path(),
    );
    input.timeout_ms = Some(0);
    let execute = execute_bash(input, &registry, Some(stream));
    let cancel = async {
        ready.notified().await;
        assert!(registry.cancel("cancel-unix"));
    };
    let (result, ()) = time::timeout(Duration::from_secs(5), async {
        tokio::join!(execute, cancel)
    })
    .await
    .unwrap();
    let result = result.unwrap();
    assert!(result.cancelled);
    assert!(!result.timed_out);
    assert_eq!(result.stdout, "ready");
}

#[tokio::test]
async fn user_times_out_a_unix_process_group_without_leaving_its_background_writer_running() {
    let fixture = tempfile::tempdir().unwrap();
    let mut input = request(
        "timeout-unix",
        "(sleep 1; printf leftover > marker) & printf ready; wait",
        fixture.path(),
    );
    input.timeout_ms = Some(150);
    let result = execute_bash(input, &BashExecutionRegistry::new(), None)
        .await
        .unwrap();
    assert!(result.timed_out);
    assert!(!result.success);
    assert_eq!(
        result.stdout, "ready",
        "the background child was started before timeout"
    );
    time::sleep(Duration::from_millis(1200)).await;
    assert!(!fixture.path().join("marker").exists());
}

#[tokio::test]
async fn user_gets_a_unix_result_promptly_when_a_background_child_inherits_the_output_pipe() {
    let fixture = tempfile::tempdir().unwrap();
    let input = request("background-unix", "(i=0; while [ ! -f release ] && [ \"$i\" -lt 100 ]; do sleep 0.05; i=$((i + 1)); done; printf finished > marker) & printf ready", fixture.path());
    let result = execute_bash(input, &BashExecutionRegistry::new(), None)
        .await
        .unwrap();
    assert!(result.success);
    assert_eq!(result.stdout, "ready");
    assert!(
        !fixture.path().join("marker").exists(),
        "foreground must return before background work finishes"
    );
    std::fs::write(fixture.path().join("release"), []).unwrap();
    time::timeout(Duration::from_secs(5), async {
        while !fixture.path().join("marker").exists() {
            time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(
        std::fs::read_to_string(fixture.path().join("marker")).unwrap(),
        "finished"
    );
}

#[tokio::test]
async fn user_cannot_escape_an_allowed_unix_directory_through_a_symlink_or_parent_segment() {
    let fixture = tempfile::tempdir().unwrap();
    let allowed = fixture.path().join("project");
    let outside = fixture.path().join("outside");
    std::fs::create_dir(&allowed).unwrap();
    std::fs::create_dir(&outside).unwrap();
    std::os::unix::fs::symlink(&outside, allowed.join("link")).unwrap();
    for cwd in [allowed.join("link"), allowed.join("..")] {
        let mut input = request("escape-unix", "touch forbidden", &allowed);
        input.working_directory = Some(cwd.to_string_lossy().into_owned());
        assert!(execute_bash(input, &BashExecutionRegistry::new(), None)
            .await
            .is_err());
        assert!(!outside.join("forbidden").exists());
        assert!(!fixture.path().join("forbidden").exists());
    }
}

#[tokio::test]
async fn user_runs_bundled_rg_with_full_cli_options_through_each_installed_unix_shell() {
    let fixture = tempfile::tempdir().unwrap();
    std::fs::write(fixture.path().join("data.txt"), "中文 match\n".repeat(101)).unwrap();
    for shell in super::super::available_shells().await {
        let mut input = request(
            "search-unix",
            "rg --version; rg --no-config -n -g '*.txt' -F -- match .",
            fixture.path(),
        );
        input.shell = Some(shell);
        input.timeout_ms = None;
        let result = execute_bash(input, &BashExecutionRegistry::new(), None)
            .await
            .unwrap();
        assert_eq!(result.shell, shell.as_str());
        assert!(result.success, "{shell:?}: {result:?}");
        assert!(
            result.stdout.contains("ripgrep 16.0.0"),
            "{shell:?}: {result:?}"
        );
        assert_eq!(
            result
                .stdout
                .lines()
                .filter(|line| line.contains("中文 match"))
                .count(),
            101
        );
        assert!(!result.stdout.contains("output truncated"));
    }
}
