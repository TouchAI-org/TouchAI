// Copyright (c) 2026. 千诚. Licensed under GPL v3.

use std::{
    future::pending,
    path::{Path, PathBuf},
    pin::Pin,
    process::{ExitStatus, Stdio},
    time::Duration,
};

#[cfg(unix)]
use process_wrap::tokio::ProcessGroup;
use process_wrap::tokio::{ChildWrapper, CommandWrap};
#[cfg(windows)]
use process_wrap::tokio::{CreationFlags, JobObject};
use tauri::ipc::Channel;
use tokio::{
    process::Command,
    sync::oneshot::{self, error::TryRecvError},
    time::{self, Instant, Sleep},
};
#[cfg(windows)]
use windows::Win32::System::Threading::{CREATE_NO_WINDOW, CREATE_SUSPENDED, DETACHED_PROCESS};

use super::process_utils::{combine_output, resolve_timeout_ms, ProcessOutput};
use super::shell::resolve_shell;
use super::types::{
    BuiltInBashExecutionRequest, BuiltInBashExecutionResponse, BuiltInBashStreamChunk,
};
use super::types::{BuiltInBashStreamChannel, BuiltInCommandShell, BuiltInContentSearch};
#[cfg(windows)]
use super::windows_process_resume::resume_suspended_child;
use super::BashExecutionRegistry;
use crate::core::system::bundled::{resolve_bundled_rg_directory, resolve_bundled_rtk_directory};

const DEFAULT_TIMEOUT_MS: u64 = 120_000;
const MAX_TIMEOUT_MS: u64 = 120_000;
const RTK_REWRITE_BUDGET: Duration = Duration::from_millis(750);
const SEARCH_MATCH_LIMIT: usize = 100;
const STREAM_INTERVAL: Duration = Duration::from_millis(50);
const PIPE_IDLE_GRACE: Duration = Duration::from_millis(100);
const PIPE_DRAIN_LIMIT: Duration = Duration::from_millis(500);
const PROCESS_REAP_LIMIT: Duration = Duration::from_millis(500);
const UTF8_POWERSHELL_PRELUDE: &str =
    "$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false);";

pub async fn execute_bash(
    request: BuiltInBashExecutionRequest,
    registry: &BashExecutionRegistry,
    stream: Option<Channel<BuiltInBashStreamChunk>>,
) -> Result<BuiltInBashExecutionResponse, String> {
    let command = request.command.trim();
    if command.is_empty() {
        return Err("Command cannot be empty".to_string());
    }
    if request.search.is_some() && request.shell.is_some() {
        return Err("Content search cannot select a script shell".to_string());
    }

    let started_at = Instant::now();
    let timeout = resolve_timeout_ms(request.timeout_ms, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS);
    let (cancel, _registration) = registry.register_owned(request.execution_id.clone());
    let mut limit = ExecutionLimit {
        deadline: timeout
            .map(|ms| Box::pin(time::sleep_until(started_at + Duration::from_millis(ms)))),
        cancel,
    };
    let (shell, result) = if let Some(search) = &request.search {
        (
            "rg",
            run_content_search(&request, search, stream.as_ref(), &mut limit).await?,
        )
    } else {
        let selected = tokio::select! {
            biased;
            stop = limit.stop() => Err(stop),
            resolved = resolve_shell(request.shell) => Ok(resolved?),
        };
        match selected {
            Err(stop) => (
                request.shell.map_or("auto", BuiltInCommandShell::as_str),
                stop.into(),
            ),
            Ok(selected) => {
                let result = match selected.shell {
                    BuiltInCommandShell::Powershell | BuiltInCommandShell::Pwsh => {
                        run_powershell(&request, &selected.program, stream.as_ref(), &mut limit)
                            .await?
                    }
                    BuiltInCommandShell::Bash
                    | BuiltInCommandShell::Zsh
                    | BuiltInCommandShell::Sh => {
                        run_posix_shell(
                            &request,
                            selected.shell,
                            &selected.program,
                            stream.as_ref(),
                            &mut limit,
                        )
                        .await?
                    }
                };
                (selected.shell.as_str(), result)
            }
        }
    };
    let exit_code = result.exit_code;
    let timed_out = matches!(result.stopped, Some(StopReason::TimedOut));
    let cancelled = matches!(result.stopped, Some(StopReason::Cancelled));
    let combined_output = combine_output(&result.stdout, &result.stderr);

    Ok(BuiltInBashExecutionResponse {
        command: command.to_owned(),
        shell: shell.to_owned(),
        working_directory: request.working_directory,
        exit_code,
        success: result.stopped.is_none()
            && (exit_code == Some(0) || (request.search.is_some() && exit_code == Some(1))),
        timed_out,
        cancelled,
        duration_ms: started_at.elapsed().as_millis() as u64,
        stdout: result.stdout,
        stderr: result.stderr,
        combined_output,
        compressed: result.compressed,
    })
}

#[derive(Clone, Copy)]
enum StopReason {
    TimedOut,
    Cancelled,
}

struct ExecutionLimit {
    deadline: Option<Pin<Box<Sleep>>>,
    cancel: oneshot::Receiver<()>,
}

impl ExecutionLimit {
    async fn stop(&mut self) -> StopReason {
        tokio::select! {
            biased;
            _ = &mut self.cancel => StopReason::Cancelled,
            _ = wait_until(&mut self.deadline) => StopReason::TimedOut,
        }
    }

    fn stopped(&mut self) -> Option<StopReason> {
        if !matches!(self.cancel.try_recv(), Err(TryRecvError::Empty)) {
            Some(StopReason::Cancelled)
        } else if self
            .deadline
            .as_ref()
            .is_some_and(|timer| timer.deadline() <= Instant::now())
        {
            Some(StopReason::TimedOut)
        } else {
            None
        }
    }
}

async fn wait_until(timer: &mut Option<Pin<Box<Sleep>>>) {
    if let Some(timer) = timer {
        timer.as_mut().await;
    } else {
        pending::<()>().await;
    }
}

#[derive(Default)]
struct ProcessResult {
    exit_code: Option<i32>,
    stopped: Option<StopReason>,
    stdout: String,
    stderr: String,
    compressed: bool,
}

impl From<StopReason> for ProcessResult {
    fn from(stopped: StopReason) -> Self {
        Self {
            stopped: Some(stopped),
            ..Self::default()
        }
    }
}

fn configure_automatic_rtk(command: &mut Command) {
    command
        .env("RTK_TELEMETRY_DISABLED", "1")
        .env("RTK_RECALL", "0")
        .env("RTK_SUPPRESS_HOOK_WARNING", "1");
}

async fn try_rtk_rewrite(rtk_directory: &Path, command: &str) -> Option<String> {
    let mut process =
        Command::new(rtk_directory.join(if cfg!(windows) { "rtk.exe" } else { "rtk" }));
    configure_automatic_rtk(&mut process);
    process
        .args(["rewrite", "--", command])
        // The fixed rewrite subcommand only returns text through its pipe.
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    process.creation_flags(DETACHED_PROCESS.0);
    let output = time::timeout(RTK_REWRITE_BUDGET, process.output())
        .await
        .ok()?
        .ok()?;

    // The RTK CLI emits a rewrite for codes 0 (allow) and 3 (ask/default). The
    // original command already passed TouchAI's approval; neither code grants approval.
    if !matches!(output.status.code(), Some(0 | 3)) {
        return None;
    }
    let rewritten = std::str::from_utf8(&output.stdout).ok()?.trim();
    (!rewritten.is_empty() && rewritten != command).then(|| rewritten.to_owned())
}

async fn run_powershell(
    request: &BuiltInBashExecutionRequest,
    program: &Path,
    stream: Option<&Channel<BuiltInBashStreamChunk>>,
    limit: &mut ExecutionLimit,
) -> Result<ProcessResult, String> {
    let rtk_dir = tokio::select! {
        biased;
        stop = limit.stop() => return Ok(stop.into()),
        directory = resolve_bundled_rtk_directory() => directory,
    };
    let original = request.command.trim();
    let rewritten = match rtk_dir {
        Some(directory)
            if request.compact_output && !request.raw_output && !already_uses_rtk(original) =>
        {
            tokio::select! {
                biased;
                stop = limit.stop() => return Ok(stop.into()),
                rewritten = try_rtk_rewrite(directory, original) => rewritten,
            }
        }
        _ => None,
    };
    run_powershell_command(
        request,
        program,
        rtk_dir.map(PathBuf::as_path),
        rewritten.as_deref(),
        stream,
        limit,
    )
    .await
}

async fn run_powershell_command(
    request: &BuiltInBashExecutionRequest,
    program: &Path,
    rtk_dir: Option<&Path>,
    rewritten: Option<&str>,
    stream: Option<&Channel<BuiltInBashStreamChunk>>,
    limit: &mut ExecutionLimit,
) -> Result<ProcessResult, String> {
    let original = request.command.trim();
    let direct = rtk_dir.zip(rewritten.and_then(literal_rtk_arguments));
    let is_direct = direct.is_some();
    let mut command = if let Some((directory, args)) = direct {
        let mut command =
            Command::new(directory.join(if cfg!(windows) { "rtk.exe" } else { "rtk" }));
        command.args(args);
        command
    } else {
        let mut command = Command::new(program);
        command.args(["-NoLogo", "-NoProfile", "-NonInteractive"]);
        #[cfg(windows)]
        command.args(["-ExecutionPolicy", "Bypass"]);
        command.arg("-Command").arg(format!(
            "{UTF8_POWERSHELL_PRELUDE}\n{}",
            rewritten.unwrap_or(original)
        ));
        command
    };
    command.stdin(Stdio::null());
    let cwd = resolve_script_directory(request, "PowerShell", limit).await?;
    let cwd = match cwd {
        Ok(cwd) => cwd,
        Err(stop) => return Ok(stop.into()),
    };
    command.current_dir(cwd);
    if let Some(directory) = rtk_dir {
        let mut path = directory.as_os_str().to_owned();
        path.push(if cfg!(windows) { ";" } else { ":" });
        path.push(std::env::var_os("PATH").unwrap_or_default());
        command.env("PATH", path);
    }
    if rewritten.is_some() {
        configure_automatic_rtk(&mut command);
    }
    let mut result = run_process(
        command,
        ProcessKind::Shell(if is_direct { "RTK" } else { "PowerShell" }),
        &request.execution_id,
        stream,
        limit,
    )
    .await?;
    if is_direct && result.stopped.is_none() {
        // PowerShell -Command reports a native command's failure as 1.
        result.exit_code = result.exit_code.map(|code| i32::from(code != 0));
    }
    result.compressed = rewritten.is_some();
    Ok(result)
}

fn literal_rtk_arguments(command: &str) -> Option<Vec<&str>> {
    // This small literal subset needs no shell parser. Every other script still
    // uses PowerShell; POSIX/Windows argv parsers cannot interpret its syntax.
    if !command.bytes().all(|byte| {
        byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b' ' | b'\t' | b'_' | b'-' | b'.' | b'/' | b'\\' | b':' | b'='
            )
    }) {
        return None;
    }
    let mut words = command.split_ascii_whitespace();
    let program = words.next()?;
    if !program.eq_ignore_ascii_case("rtk") && !program.eq_ignore_ascii_case("rtk.exe") {
        return None;
    }
    let args: Vec<_> = words.collect();
    (!args.is_empty()).then_some(args)
}

async fn run_posix_shell(
    request: &BuiltInBashExecutionRequest,
    shell: BuiltInCommandShell,
    program: &Path,
    stream: Option<&Channel<BuiltInBashStreamChunk>>,
    limit: &mut ExecutionLimit,
) -> Result<ProcessResult, String> {
    let cwd = resolve_script_directory(request, shell.as_str(), limit).await?;
    let cwd = match cwd {
        Ok(cwd) => cwd,
        Err(stop) => return Ok(stop.into()),
    };
    let mut command = Command::new(program);
    command
        .current_dir(cwd)
        .env_remove("BASH_ENV")
        .env_remove("ENV")
        .stdin(Stdio::null());
    match shell {
        BuiltInCommandShell::Bash => {
            command.args(["--noprofile", "--norc"]);
        }
        BuiltInCommandShell::Zsh => {
            command.arg("-f");
        }
        BuiltInCommandShell::Sh => {}
        _ => return Err("Invalid POSIX interpreter".to_owned()),
    }
    command.args(["-c", request.command.trim()]);
    run_process(
        command,
        ProcessKind::Shell(shell.as_str()),
        &request.execution_id,
        stream,
        limit,
    )
    .await
}

async fn resolve_script_directory(
    request: &BuiltInBashExecutionRequest,
    operation: &str,
    limit: &mut ExecutionLimit,
) -> Result<Result<PathBuf, StopReason>, String> {
    let cwd = match &request.working_directory {
        Some(directory) => directory.clone(),
        None => std::env::current_dir()
            .map_err(|error| format!("Cannot open {operation} directory: {error}"))?
            .to_string_lossy()
            .into_owned(),
    };
    tokio::select! {
        biased;
        stop = limit.stop() => Ok(Err(stop)),
        resolved = validate_working_directory(&cwd, &request.allowed_working_directories, operation) => resolved.map(Ok),
    }
}

async fn validate_working_directory(
    cwd: &str,
    roots: &[String],
    operation: &str,
) -> Result<PathBuf, String> {
    let cwd = tokio::fs::canonicalize(cwd)
        .await
        .map_err(|error| format!("Cannot open {operation} directory: {error}"))?;
    if roots.is_empty() {
        return Ok(cwd);
    }
    for root in roots {
        if tokio::fs::canonicalize(root)
            .await
            .is_ok_and(|root| cwd.starts_with(root))
        {
            return Ok(cwd);
        }
    }
    Err(format!(
        "{operation} directory is outside the configured directories"
    ))
}

async fn run_content_search(
    request: &BuiltInBashExecutionRequest,
    search: &BuiltInContentSearch,
    stream: Option<&Channel<BuiltInBashStreamChunk>>,
    limit: &mut ExecutionLimit,
) -> Result<ProcessResult, String> {
    let valid = |text: &str, max| {
        !text.trim().is_empty()
            && !text.contains('\0')
            && text.encode_utf16().take(max + 1).count() <= max
    };
    if !valid(&search.pattern, 4096) || search.glob.as_ref().is_some_and(|glob| !valid(glob, 1024))
    {
        return Err("Invalid content search pattern or glob".to_string());
    }
    let cwd = request
        .working_directory
        .as_deref()
        .ok_or("Content search requires a working directory")?;
    let directory = tokio::select! {
        biased;
        stop = limit.stop() => return Ok(stop.into()),
        directory = resolve_bundled_rg_directory() => directory.ok_or("Bundled ripgrep is unavailable")?,
    };
    let cwd = tokio::select! {
        biased;
        stop = limit.stop() => return Ok(stop.into()),
        cwd = validate_working_directory(cwd, &search.allowed_working_directories, "Content search") => cwd?,
    };
    let mut command = Command::new(directory.join(if cfg!(windows) { "rg.exe" } else { "rg" }));
    command
        .current_dir(cwd)
        .env_remove("RIPGREP_THREADS")
        .stdin(Stdio::null())
        .args([
            "--no-config",
            "--color=never",
            "--no-heading",
            "--with-filename",
            "--line-number",
            "--max-columns=500",
            "--max-columns-preview",
        ])
        // rg caps hits per file. Leave room to observe one extra match and
        // enforce the total across files at the stdout reader.
        .arg(format!("--max-count={}", SEARCH_MATCH_LIMIT + 1));
    if search.literal {
        command.arg("--fixed-strings");
    }
    if search.ignore_case {
        command.arg("--ignore-case");
    }
    if let Some(glob) = &search.glob {
        command.arg("--glob").arg(glob);
    }
    command.args(["--", &search.pattern, "."]);
    run_process(
        command,
        ProcessKind::ContentSearch,
        &request.execution_id,
        stream,
        limit,
    )
    .await
}

#[derive(Clone, Copy)]
enum ProcessKind {
    Shell(&'static str),
    ContentSearch,
}

impl ProcessKind {
    fn name(self) -> &'static str {
        match self {
            Self::Shell(name) => name,
            Self::ContentSearch => "ripgrep",
        }
    }
}

async fn run_process(
    mut command: Command,
    kind: ProcessKind,
    execution_id: &str,
    stream: Option<&Channel<BuiltInBashStreamChunk>>,
    limit: &mut ExecutionLimit,
) -> Result<ProcessResult, String> {
    let program = kind.name();
    let stdout_line_limit = match kind {
        ProcessKind::ContentSearch => Some(SEARCH_MATCH_LIMIT),
        ProcessKind::Shell(_) => None,
    };
    let (mut stdout, mut stderr) = tokio::select! {
        biased;
        stop = limit.stop() => return Ok(stop.into()),
        pipes = async {
            let (stdout, stdout_write) = ProcessOutput::pipe(stream.is_some(), stdout_line_limit).await?;
            let (stderr, stderr_write) = ProcessOutput::pipe(stream.is_some(), None).await?;
            command.stdout(stdout_write).stderr(stderr_write);
            std::io::Result::Ok((stdout, stderr))
        } => pipes.map_err(|error| format!("Failed to create {program} output pipes: {error}"))?,
    };
    if let Some(stop) = limit.stopped() {
        return Ok(stop.into());
    }
    let mut process = ManagedProcess::spawn(command, kind)?;
    let mut status = None;
    let mut drain_limit = None;
    let mut drain_timer: Option<Pin<Box<Sleep>>> = None;
    let publish_timer = time::sleep(Duration::ZERO);
    tokio::pin!(publish_timer);

    let stopped = {
        // Waiting on the job wrapper would also wait for deliberately detached children.
        let mut root_exit = process.child.inner_mut().wait();
        loop {
            if stdout.line_limit_exceeded()
                || (status.is_some() && !stdout.is_open() && !stderr.is_open())
            {
                break None;
            }
            let publish = stdout.has_pending_output() || stderr.has_pending_output();
            tokio::select! {
                biased;
                stop = limit.stop() => break Some(stop),
                _ = wait_until(&mut drain_timer) => break None,
                exited = &mut root_exit, if status.is_none() => {
                    status = Some(exited.map_err(|error| format!("Failed to wait for {program}: {error}"))?);
                    let now = Instant::now();
                    drain_limit = Some(now + PIPE_DRAIN_LIMIT);
                    drain_timer = Some(Box::pin(time::sleep_until(now + PIPE_IDLE_GRACE)));
                }
                _ = &mut publish_timer, if publish => {
                    flush_output(stream, execution_id, &mut stdout, &mut stderr);
                    publish_timer.as_mut().reset(Instant::now() + STREAM_INTERVAL);
                }
                read = read_output(&mut stdout, &mut stderr) => {
                    if read? > 0 {
                        if let (Some(timer), Some(limit)) = (&mut drain_timer, drain_limit) {
                            timer.as_mut().reset(limit.min(Instant::now() + PIPE_IDLE_GRACE));
                        }
                    }
                }
            }
        }
    };
    let mut stopped = stopped.or_else(|| limit.stopped());
    let exit_code = if stopped.is_some() || (stdout.line_limit_exceeded() && status.is_none()) {
        let exit = process.stop(program).await?.or(status);
        stopped = stopped.or_else(|| limit.stopped());
        if stopped.is_none() {
            // The search already produced its requested result. Report success
            // instead of the status from terminating the remaining scan.
            Some(0)
        } else {
            exit.and_then(|status| status.code())
        }
    } else {
        process.release();
        status.and_then(|status| status.code())
    };
    flush_output(stream, execution_id, &mut stdout, &mut stderr);
    Ok(ProcessResult {
        exit_code,
        stopped,
        stdout: stdout.finish(),
        stderr: stderr.finish(),
        compressed: false,
    })
}

fn already_uses_rtk(command: &str) -> bool {
    command
        .split_ascii_whitespace()
        .next()
        .is_some_and(|program| {
            program.eq_ignore_ascii_case("rtk") || program.eq_ignore_ascii_case("rtk.exe")
        })
}

async fn read_output(
    stdout: &mut ProcessOutput,
    stderr: &mut ProcessOutput,
) -> Result<usize, String> {
    tokio::select! {
        read = stdout.read(), if stdout.is_open() => read,
        read = stderr.read(), if stderr.is_open() => read,
        else => pending().await,
    }
}

fn flush_output(
    stream: Option<&Channel<BuiltInBashStreamChunk>>,
    execution_id: &str,
    stdout: &mut ProcessOutput,
    stderr: &mut ProcessOutput,
) {
    let Some(channel) = stream else {
        return;
    };
    for (stream, output) in [
        (BuiltInBashStreamChannel::Stdout, stdout),
        (BuiltInBashStreamChannel::Stderr, stderr),
    ] {
        if let Some(chunk) = output.take_pending_output() {
            if let Err(error) = channel.send(BuiltInBashStreamChunk {
                execution_id: execution_id.to_owned(),
                stream,
                chunk,
            }) {
                log::warn!("Failed to send bash stream chunk: {error}");
            }
        }
    }
}

struct ManagedProcess {
    child: Box<dyn ChildWrapper>,
    terminate_on_drop: bool,
}

impl ManagedProcess {
    fn spawn(command: Command, kind: ProcessKind) -> Result<Self, String> {
        let mut command = CommandWrap::from(command);
        #[cfg(windows)]
        {
            let is_shell = matches!(kind, ProcessKind::Shell(_));
            if is_shell {
                // Assign the job before the script can spawn descendants.
                command.wrap(CreationFlags(CREATE_NO_WINDOW | CREATE_SUSPENDED));
                command.wrap(JobObject);
            } else {
                // Pinned rg uses only pipes, fixed arguments and no external
                // preprocessors or decompressors. It needs no Windows console.
                command.wrap(CreationFlags(DETACHED_PROCESS));
            }
        }
        #[cfg(unix)]
        command.wrap(ProcessGroup::leader());
        let child = command.spawn().map_err(|error| {
            let program = kind.name();
            format!("Failed to spawn {program}: {error}")
        })?;
        Self::from_child(child, kind)
    }

    fn from_child(child: Box<dyn ChildWrapper>, _kind: ProcessKind) -> Result<Self, String> {
        let process = Self {
            child,
            terminate_on_drop: true,
        };
        #[cfg(windows)]
        if matches!(_kind, ProcessKind::Shell(_)) {
            // JobObject leaves explicitly suspended children suspended after assignment.
            // The drop guard owns cleanup if resuming fails.
            resume_suspended_child(process.child.as_ref()).map_err(|error| {
                format!(
                    "Failed to resume {} after assigning its job: {error}",
                    _kind.name()
                )
            })?;
        }
        Ok(process)
    }

    async fn stop(&mut self, program: &str) -> Result<Option<ExitStatus>, String> {
        if let Err(error) = self.child.start_kill() {
            // ESRCH (3 on macOS/Linux) means the group exited between reading
            // its last output and cancellation; still reap the root below.
            if !cfg!(unix) || error.raw_os_error() != Some(3) {
                return Err(format!("Failed to terminate {program}: {error}"));
            }
        }
        self.release();
        match time::timeout(PROCESS_REAP_LIMIT, self.child.inner_mut().wait()).await {
            Ok(status) => status
                .map(Some)
                .map_err(|error| format!("Failed to reap {program} process: {error}")),
            Err(_) => {
                log::warn!("{program} process did not exit before the reap deadline");
                Ok(None)
            }
        }
    }

    fn release(&mut self) {
        self.terminate_on_drop = false;
    }
}

impl Drop for ManagedProcess {
    fn drop(&mut self) {
        if self.terminate_on_drop {
            if let Err(error) = self.child.start_kill() {
                log::warn!("Failed to terminate dropped tool process: {error}");
                if let Err(error) = self.child.inner_mut().start_kill() {
                    log::warn!("Failed to terminate dropped tool root process: {error}");
                }
            }
        }
    }
}

#[cfg(all(test, unix))]
#[path = "bash_unix_tests.rs"]
mod unix_tests;

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::*;
    use std::os::windows::io::{AsHandle, AsRawHandle, BorrowedHandle, FromRawHandle, OwnedHandle};
    use std::sync::{Arc, Mutex};
    use tauri::ipc::{Channel, InvokeResponseBody};
    use tokio::sync::{mpsc, Notify};
    use windows::Win32::{
        Foundation::{HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT},
        System::Threading::{
            OpenProcess, TerminateProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
            PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
        },
    };

    #[tokio::test]
    async fn user_gets_bash_syntax_and_native_exit_status_when_git_bash_is_the_default() {
        if super::super::default_shell().await.expect("default shell") != BuiltInCommandShell::Bash
        {
            return;
        }
        let fixture = tempfile::tempdir().expect("working directory");
        let request = serde_json::from_value(serde_json::json!({
            "executionId": "default-bash",
            "command": "[[ -n \"$BASH_VERSION\" ]] && printf '%s' '默认 🙂'; exit 7",
            "workingDirectory": fixture.path(),
            "allowedWorkingDirectories": [fixture.path()],
        }))
        .expect("default shell request");
        let response = execute_bash(request, &BashExecutionRegistry::new(), None)
            .await
            .expect("Bash result");
        assert_eq!(response.shell, "bash");
        assert_eq!(response.stdout, "默认 🙂");
        assert_eq!(response.exit_code, Some(7));
        assert!(!response.success);
    }

    #[tokio::test]
    async fn user_can_cancel_a_default_git_bash_command_after_its_first_output() {
        if super::super::default_shell().await.expect("default shell") != BuiltInCommandShell::Bash
        {
            return;
        }
        let fixture = tempfile::tempdir().expect("working directory");
        let mut request = request(
            "cancel-default-bash",
            "printf 'ready\\n'; sleep 30; printf 'must-not-finish'",
        );
        request.shell = None;
        request.working_directory = Some(fixture.path().to_string_lossy().into_owned());
        let registry = BashExecutionRegistry::new();
        let ready = Arc::new(Notify::new());
        let execution = execute_bash(
            request,
            &registry,
            Some(notify_on_output(Arc::clone(&ready))),
        );
        let cancel = async {
            ready.notified().await;
            assert!(registry.cancel("cancel-default-bash"));
        };
        let (result, ()) = time::timeout(Duration::from_secs(15), async {
            tokio::join!(execution, cancel)
        })
        .await
        .expect("cancellation completes");
        let result = result.expect("cancelled Bash response");
        assert_eq!(result.shell, "bash");
        assert!(result.cancelled);
        assert_eq!(result.stdout, "ready");
    }

    fn capture_stream_chunks(
        captured_chunks: Arc<Mutex<Vec<BuiltInBashStreamChunk>>>,
    ) -> Channel<BuiltInBashStreamChunk> {
        Channel::new(move |body: InvokeResponseBody| {
            let chunk = body.deserialize::<BuiltInBashStreamChunk>()?;
            captured_chunks
                .lock()
                .expect("captured_chunks mutex poisoned")
                .push(chunk);
            Ok(())
        })
    }

    #[derive(Debug)]
    struct RestrictedProcess {
        child: Box<dyn ChildWrapper>,
        handle: OwnedHandle,
    }

    impl ChildWrapper for RestrictedProcess {
        fn inner(&self) -> &dyn ChildWrapper {
            self.child.as_ref()
        }

        fn inner_mut(&mut self) -> &mut dyn ChildWrapper {
            self.child.as_mut()
        }

        fn into_inner(self: Box<Self>) -> Box<dyn ChildWrapper> {
            self.child
        }

        fn process_handle(&self) -> Option<BorrowedHandle<'_>> {
            Some(self.handle.as_handle())
        }
    }

    #[tokio::test]
    async fn user_gets_the_script_result_when_process_snapshot_access_is_denied() {
        use windows::Win32::{
            Foundation::ERROR_ACCESS_DENIED,
            System::Diagnostics::ProcessSnapshotting::{
                PssCaptureSnapshot, HPSS, PSS_CAPTURE_THREADS,
            },
        };

        let mut command = Command::new("cmd.exe");
        command.args(["/d", "/c", "exit 27"]).kill_on_drop(true);
        let mut command = CommandWrap::from(command);
        command
            .wrap(CreationFlags(CREATE_NO_WINDOW | CREATE_SUSPENDED))
            .wrap(JobObject);
        let child = command.spawn().expect("suspended shell in a job");
        let handle = unsafe {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION,
                false,
                child.id().expect("child PID"),
            )
        }
        .expect("restricted process handle");
        let handle = unsafe { OwnedHandle::from_raw_handle(handle.0) };
        let mut snapshot = HPSS::default();
        assert_eq!(
            unsafe {
                PssCaptureSnapshot(
                    HANDLE(handle.as_raw_handle()),
                    PSS_CAPTURE_THREADS,
                    None,
                    &mut snapshot,
                )
            },
            ERROR_ACCESS_DENIED.0
        );

        let mut process = ManagedProcess::from_child(
            Box::new(RestrictedProcess { child, handle }),
            ProcessKind::Shell("fixture"),
        )
        .expect("fallback can resume the shell");
        let exit = time::timeout(Duration::from_secs(5), process.child.inner_mut().wait())
            .await
            .expect("shell must finish")
            .expect("exit status");
        process.release();
        assert_eq!(exit.code(), Some(27));
    }

    #[tokio::test]
    async fn user_has_no_leftover_shell_when_startup_cannot_resume_it() {
        let temp = tempfile::tempdir().expect("fixture directory");
        let marker = temp.path().join("must-not-run.txt");
        let mut command = Command::new("cmd.exe");
        command
            .args(["/d", "/c", "echo ran > must-not-run.txt"])
            .current_dir(temp.path())
            .kill_on_drop(true);
        let mut command = CommandWrap::from(command);
        command
            .wrap(CreationFlags(CREATE_NO_WINDOW | CREATE_SUSPENDED))
            .wrap(JobObject);
        let child = command.spawn().expect("suspended shell in a job");
        let pid = child.id().expect("child PID");
        let observed = FixtureProcess::open(pid);
        let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) }
            .expect("handle without query rights");
        let handle = unsafe { OwnedHandle::from_raw_handle(handle.0) };
        let result = ManagedProcess::from_child(
            Box::new(RestrictedProcess { child, handle }),
            ProcessKind::Shell("fixture"),
        );
        let error = result
            .err()
            .expect("cannot resume through an unqueryable handle");
        assert!(error.contains("Failed to resume fixture"));
        time::timeout(Duration::from_secs(5), observed.wait_for_exit())
            .await
            .expect("failed startup must terminate its shell");
        assert!(!marker.exists());
    }

    #[tokio::test]
    async fn user_sees_stdout_and_stderr_before_the_final_result() {
        let registry = BashExecutionRegistry::new();
        let captured_chunks = Arc::new(Mutex::new(Vec::new()));
        let request = BuiltInBashExecutionRequest {
            execution_id: "exec-stream-rust".to_string(),
            command: "Write-Output 'alpha'; [Console]::Error.WriteLine('beta')".to_string(),
            shell: Some(BuiltInCommandShell::Powershell),
            working_directory: None,
            allowed_working_directories: vec![],
            timeout_ms: Some(30_000),
            compact_output: false,
            raw_output: false,
            search: None,
        };

        let response = execute_bash(
            request,
            &registry,
            Some(capture_stream_chunks(Arc::clone(&captured_chunks))),
        )
        .await
        .expect("bash execution should succeed");

        let chunks = captured_chunks
            .lock()
            .expect("captured_chunks mutex poisoned")
            .clone();
        let stdout_chunks: Vec<_> = chunks
            .iter()
            .filter(|chunk| matches!(chunk.stream, BuiltInBashStreamChannel::Stdout))
            .map(|chunk| chunk.chunk.clone())
            .collect();
        let stderr_chunks: Vec<_> = chunks
            .iter()
            .filter(|chunk| matches!(chunk.stream, BuiltInBashStreamChannel::Stderr))
            .map(|chunk| chunk.chunk.clone())
            .collect();

        assert!(response.success);
        assert_eq!(response.combined_output, "STDOUT:\nalpha\n\nSTDERR:\nbeta");
        assert!(chunks
            .iter()
            .all(|chunk| chunk.execution_id == "exec-stream-rust"));
        assert_eq!(stdout_chunks.concat().trim(), "alpha");
        assert_eq!(stderr_chunks.concat().trim(), "beta");
    }

    #[tokio::test]
    async fn user_gets_the_result_without_subscribing_to_output() {
        let registry = BashExecutionRegistry::new();
        let request = BuiltInBashExecutionRequest {
            execution_id: "exec-no-stream".to_string(),
            command: "Write-Output 'alpha'".to_string(),
            shell: Some(BuiltInCommandShell::Powershell),
            working_directory: None,
            allowed_working_directories: vec![],
            timeout_ms: Some(30_000),
            compact_output: false,
            raw_output: false,
            search: None,
        };

        let response = execute_bash(request, &registry, None)
            .await
            .expect("bash execution without a stream channel should succeed");

        assert!(response.success);
        assert_eq!(response.stdout, "alpha");
        assert_eq!(response.stderr, "");
        assert_eq!(response.combined_output, "alpha");
    }

    #[tokio::test]
    async fn user_gets_each_commands_own_output_when_two_shells_run_at_once() {
        let registry = BashExecutionRegistry::new();
        let first = request(
            "concurrent-first",
            "[Console]::WriteLine('甲 & $'); [Console]::Error.WriteLine('甲错误')",
        );
        let second = request(
            "concurrent-second",
            "[Console]::WriteLine('乙;尾'); [Console]::Error.WriteLine('乙错误'); exit 7",
        );
        let (first, second) = tokio::join!(
            execute_bash(first, &registry, None),
            execute_bash(second, &registry, None),
        );
        let first = first.expect("first shell result");
        let second = second.expect("second shell result");
        assert!(first.success);
        assert_eq!(first.stdout, "甲 & $");
        assert_eq!(first.stderr, "甲错误");
        assert!(!second.success);
        assert_eq!(second.exit_code, Some(7));
        assert_eq!(second.stdout, "乙;尾");
        assert_eq!(second.stderr, "乙错误");
    }

    #[tokio::test]
    async fn user_gets_the_result_even_if_the_output_channel_fails() {
        let registry = BashExecutionRegistry::new();
        let request = BuiltInBashExecutionRequest {
            execution_id: "exec-failing-stream".to_string(),
            command: "Write-Output 'still-complete'".to_string(),
            shell: Some(BuiltInCommandShell::Powershell),
            working_directory: None,
            allowed_working_directories: vec![],
            timeout_ms: Some(30_000),
            compact_output: false,
            raw_output: false,
            search: None,
        };
        let failing_channel =
            Channel::new(|_body: InvokeResponseBody| Err(tauri::Error::FailedToReceiveMessage));

        let response = execute_bash(request, &registry, Some(failing_channel))
            .await
            .expect("a failing stream channel must not fail the execution");

        assert!(response.success);
        assert_eq!(response.stdout, "still-complete");
        assert_eq!(response.stderr, "");
        assert_eq!(response.combined_output, "still-complete");
    }

    fn request(id: &str, command: impl Into<String>) -> BuiltInBashExecutionRequest {
        BuiltInBashExecutionRequest {
            execution_id: id.into(),
            command: command.into(),
            shell: Some(BuiltInCommandShell::Powershell),
            working_directory: None,
            allowed_working_directories: vec![],
            timeout_ms: None,
            compact_output: false,
            raw_output: false,
            search: None,
        }
    }

    #[tokio::test]
    async fn user_gets_the_result_of_an_explicit_bash_script_in_the_selected_directory() {
        let temp = tempfile::tempdir().expect("temporary working directory");
        std::fs::write(temp.path().join("fixture.txt"), "Git Bash marker").expect("fixture text");
        let request = serde_json::from_value(serde_json::json!({
            "executionId": "explicit-bash",
            "command": "[[ -f fixture.txt ]] && cat fixture.txt",
            "shell": "bash",
            "workingDirectory": temp.path(),
            "allowedWorkingDirectories": [temp.path()],
            "compactOutput": true,
        }))
        .expect("valid Bash request");
        let result = execute_bash(request, &BashExecutionRegistry::new(), None).await;

        // Windows CI runners without Git for Windows must report unavailability.
        let Ok(result) = result else {
            assert_eq!(result.unwrap_err(), "GIT_BASH_UNAVAILABLE");
            return;
        };
        assert!(result.success, "{}", result.combined_output);
        assert_eq!(result.stdout, "Git Bash marker");
        assert_eq!(result.shell, "bash");
        assert!(!result.compressed);
    }

    #[tokio::test]
    async fn user_cannot_select_a_script_shell_for_a_content_search() {
        let request = serde_json::from_value(serde_json::json!({
            "executionId": "ambiguous-bash",
            "command": "rg -- text .",
            "shell": "powershell",
            "search": { "pattern": "text" },
        }))
        .expect("request payload");
        assert_eq!(
            execute_bash(request, &BashExecutionRegistry::new(), None)
                .await
                .expect_err("an ambiguous request cannot run"),
            "Content search cannot select a script shell"
        );
    }

    #[tokio::test]
    async fn user_gets_numbered_text_matches_and_a_successful_empty_search() {
        let home = tempfile::tempdir().expect("fixture directory");
        std::fs::write(home.path().join("匹配.txt"), "first\n-flag; 中字\n").expect("fixture file");
        std::fs::write(home.path().join("ignored.md"), "-flag; 中字\n").expect("excluded file");
        let cwd = home.path().to_string_lossy().into_owned();
        let registry = BashExecutionRegistry::new();
        let mut search = request("content-search", "rg (content search)");
        search.shell = None;
        search.working_directory = Some(cwd.clone());
        search.compact_output = true;
        search.search = Some(BuiltInContentSearch {
            pattern: "-flag; 中字".into(),
            glob: Some("*.txt".into()),
            literal: true,
            ignore_case: false,
            allowed_working_directories: vec![cwd],
        });

        let result = execute_bash(search.clone(), &registry, None)
            .await
            .expect("search result");
        assert!(result.success, "{}", result.stderr);
        assert_eq!(result.shell, "rg");
        assert!(!result.compressed);
        assert!(result.stdout.contains("匹配.txt:2:-flag; 中字"));
        assert!(!result.stdout.contains("ignored.md"));

        search.search.as_mut().expect("search parameters").pattern = "not-found".into();
        let result = execute_bash(search.clone(), &registry, None)
            .await
            .expect("empty search result");
        assert!(result.success);
        assert_eq!(result.exit_code, Some(1));
        assert!(result.stdout.is_empty());

        let input = search.search.as_mut().expect("search parameters");
        input.pattern = "[".into();
        input.literal = false;
        let result = execute_bash(search, &registry, None)
            .await
            .expect("invalid pattern result");
        assert!(!result.success);
        assert!(!result.stderr.is_empty());
    }

    #[tokio::test]
    async fn user_gets_a_bounded_search_result_when_matches_span_multiple_files() {
        let home = tempfile::tempdir().expect("fixture directory");
        let matches = "match 中\n".repeat(100);
        std::fs::write(home.path().join("one.txt"), matches).expect("fixture file");
        let mut search = request("many-matches", "rg (content search)");
        search.shell = None;
        search.working_directory = Some(home.path().to_string_lossy().into_owned());
        search.search = Some(BuiltInContentSearch {
            pattern: "match 中".into(),
            glob: None,
            literal: true,
            ignore_case: false,
            allowed_working_directories: vec![],
        });
        let registry = BashExecutionRegistry::new();

        let exact = execute_bash(search.clone(), &registry, None)
            .await
            .expect("search result at the limit");
        assert!(exact.success, "{}", exact.stderr);
        assert_eq!(exact.stdout.lines().count(), 100);
        assert!(!exact.stdout.contains("[output truncated]"));

        std::fs::write(home.path().join("two.txt"), "match 中\n").expect("another match");
        let overflow = execute_bash(search, &registry, None)
            .await
            .expect("bounded search result");
        assert!(overflow.success, "{}", overflow.stderr);
        assert_eq!(overflow.exit_code, Some(0));
        assert_eq!(
            overflow
                .stdout
                .lines()
                .filter(|line| line.ends_with(":match 中"))
                .count(),
            100
        );
        assert!(overflow.stdout.contains("[output truncated]"));
    }

    #[tokio::test]
    async fn user_cannot_search_outside_the_configured_directory_via_a_parent_segment() {
        let home = tempfile::tempdir().expect("fixture directory");
        let allowed = home.path().join("project");
        std::fs::create_dir(&allowed).expect("allowed folder");
        let mut search = request("outside-search", "rg (content search)");
        search.shell = None;
        search.working_directory = Some(allowed.join("..").to_string_lossy().into_owned());
        search.search = Some(BuiltInContentSearch {
            pattern: "test".into(),
            glob: None,
            literal: true,
            ignore_case: false,
            allowed_working_directories: vec![allowed.to_string_lossy().into_owned()],
        });
        let error = execute_bash(search, &BashExecutionRegistry::new(), None)
            .await
            .expect_err("out of scope");
        assert!(error.contains("outside the configured directories"));
    }

    #[tokio::test]
    async fn user_cancelling_before_start_never_runs_the_command() {
        let temp = tempfile::tempdir().expect("temporary directory");
        let marker = temp.path().join("must-not-run.txt");
        let mut request = request(
            "cancel-before-start",
            "[IO.File]::WriteAllText((Join-Path (Get-Location) 'must-not-run.txt'), 'ran')",
        );
        request.working_directory = Some(temp.path().to_string_lossy().into_owned());
        request.compact_output = true;
        let registry = BashExecutionRegistry::new();
        assert!(!registry.cancel(&request.execution_id));

        let response = execute_bash(request, &registry, None)
            .await
            .expect("cancelled execution");

        assert!(response.cancelled);
        assert_eq!(response.exit_code, None);
        assert!(!marker.exists());
    }

    #[tokio::test]
    async fn user_gets_the_result_when_a_descendant_keeps_the_output_pipe_open() {
        assert!(
            run_with_background_process(BackgroundRun::Finish)
                .await
                .success
        );
    }

    #[tokio::test]
    async fn user_cancels_the_background_child_while_the_shell_is_running() {
        let response = run_with_background_process(BackgroundRun::CancelWhileRunning).await;
        assert!(response.cancelled);
    }

    #[tokio::test]
    async fn user_cancels_the_remaining_process_tree_after_the_foreground_shell_exits() {
        let response = run_with_background_process(BackgroundRun::CancelAfterExit).await;
        assert!(response.cancelled);
        assert!(!response.timed_out);
        assert!(!response.success);
    }

    // These handles belong only to fixture processes and keep their identity stable
    // across exit, so a recycled PID cannot affect the check or test cleanup.
    struct FixtureProcess(OwnedHandle);

    impl FixtureProcess {
        fn open(id: u32) -> Self {
            let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE | PROCESS_TERMINATE, false, id) }
                .expect("open fixture process");
            Self(unsafe { OwnedHandle::from_raw_handle(handle.0) })
        }

        fn has_exited(&self) -> bool {
            match unsafe { WaitForSingleObject(HANDLE(self.0.as_raw_handle()), 0) } {
                WAIT_OBJECT_0 => true,
                WAIT_TIMEOUT => false,
                result => panic!("failed to check fixture process: {result:?}"),
            }
        }

        async fn wait_for_exit(&self) {
            while !self.has_exited() {
                time::sleep(Duration::from_millis(2)).await;
            }
        }
    }

    impl Drop for FixtureProcess {
        fn drop(&mut self) {
            if !self.has_exited() {
                let _ = unsafe { TerminateProcess(HANDLE(self.0.as_raw_handle()), 1) };
            }
        }
    }

    #[derive(Clone, Copy, PartialEq)]
    enum BackgroundRun {
        Finish,
        CancelWhileRunning,
        CancelAfterExit,
    }

    async fn run_with_background_process(action: BackgroundRun) -> BuiltInBashExecutionResponse {
        let registry = BashExecutionRegistry::new();
        let fixture = tempfile::tempdir().expect("temporary directory");
        let ready = fixture.path().join("root-can-exit");
        let mut request = request(
            "inherited-pipe",
            r#"
                $ErrorActionPreference = 'Stop'
                $child = Start-Process (Join-Path $PSHOME 'powershell.exe') -NoNewWindow -PassThru -ArgumentList '-NoProfile -NonInteractive -Command Start-Sleep -Seconds 20'
                Write-Output "$PID,$($child.Id)"
                $stop = [DateTime]::UtcNow.AddSeconds(15)
                while (-not [IO.File]::Exists((Join-Path (Get-Location) 'root-can-exit')) -and [DateTime]::UtcNow -lt $stop) {
                    Start-Sleep -Milliseconds 10
                }
            "#,
        );
        request.working_directory = Some(fixture.path().to_string_lossy().into_owned());
        let (send, mut output) = mpsc::unbounded_channel();
        let channel = Channel::new(move |body: InvokeResponseBody| {
            let chunk = body.deserialize::<BuiltInBashStreamChunk>()?;
            if matches!(chunk.stream, BuiltInBashStreamChannel::Stdout) {
                let _ = send.send(chunk.chunk);
            }
            Ok(())
        });
        let execution = execute_bash(request, &registry, Some(channel));
        tokio::pin!(execution);
        let (root, child) = tokio::select! {
            response = &mut execution => panic!("shell completed before reporting its child: {response:?}"),
            processes = time::timeout(Duration::from_secs(15), async {
                let mut line = String::new();
                while !line.contains('\n') {
                    line.push_str(&output.recv().await.expect("process IDs"));
                }
                let (root, child) = line.trim().split_once(',').expect("root and child IDs");
                (
                    FixtureProcess::open(root.parse().expect("root PID")),
                    FixtureProcess::open(child.parse().expect("child PID")),
                )
            }) => processes.expect("shell must report its child"),
        };
        if action == BackgroundRun::CancelWhileRunning {
            assert!(!root.has_exited());
            assert!(!child.has_exited());
            assert!(registry.cancel("inherited-pipe"));
        } else {
            std::fs::write(ready, []).expect("let the foreground shell exit");
        }
        let observe_exit = async {
            root.wait_for_exit().await;
            if action != BackgroundRun::CancelWhileRunning {
                assert!(
                    !child.has_exited(),
                    "background process must still be running"
                );
                if action == BackgroundRun::CancelAfterExit {
                    assert!(registry.cancel("inherited-pipe"));
                }
            }
        };
        let (response, ()) = time::timeout(Duration::from_secs(4), async {
            tokio::join!(execution, observe_exit)
        })
        .await
        .expect("no indefinite wait for the descendant's stdout");
        let response = response.expect("shell result");
        if action != BackgroundRun::Finish {
            time::timeout(Duration::from_secs(2), child.wait_for_exit())
                .await
                .expect("cancellation must terminate the descendant too");
        } else {
            assert!(
                !child.has_exited(),
                "successful return leaves background work running"
            );
        }
        response
    }

    fn notify_on_output(ready: Arc<Notify>) -> Channel<BuiltInBashStreamChunk> {
        Channel::new(move |_body: InvokeResponseBody| {
            ready.notify_one();
            Ok(())
        })
    }

    fn rewritten_fixture(shadow_shell: bool) -> tempfile::TempDir {
        let fixture = tempfile::tempdir().expect("native fixture directory");
        let interpreter = PathBuf::from(std::env::var_os("SystemRoot").expect("Windows root"))
            .join("System32")
            .join("cmd.exe");
        std::fs::copy(&interpreter, fixture.path().join("rtk.exe")).expect("native fixture");
        if shadow_shell {
            // A native executable which cannot interpret PowerShell's startup arguments.
            std::fs::copy(
                interpreter.with_file_name("where.exe"),
                fixture.path().join("powershell.exe"),
            )
            .expect("unavailable interpreter fixture");
        }
        fixture
    }

    async fn run_rewritten_fixture(script: &str, shadow_shell: bool) -> ProcessResult {
        let fixture = rewritten_fixture(shadow_shell);
        let request = BuiltInBashExecutionRequest {
            working_directory: Some(fixture.path().to_string_lossy().into_owned()),
            ..request("rewritten-fixture", script)
        };
        let (_cancel, receive) = oneshot::channel();
        let mut limit = ExecutionLimit {
            deadline: Some(Box::pin(time::sleep(Duration::from_secs(15)))),
            cancel: receive,
        };
        run_powershell_command(
            &request,
            &if shadow_shell {
                fixture.path().join("powershell.exe")
            } else {
                resolve_shell(Some(BuiltInCommandShell::Powershell))
                    .await
                    .unwrap()
                    .program
            },
            Some(fixture.path()),
            Some(script),
            None,
            &mut limit,
        )
        .await
        .expect("rewritten command result")
    }

    #[tokio::test]
    async fn user_runs_a_literal_compacted_command_when_the_interpreter_is_unavailable() {
        let result = run_rewritten_fixture("rtk /d /c echo literal-ready", true).await;
        assert_eq!(result.exit_code, Some(0), "{}", result.stderr);
        assert_eq!(result.stdout, "literal-ready");
        assert!(result.compressed);
    }

    #[tokio::test]
    async fn user_gets_the_same_failure_status_when_a_compacted_native_command_fails() {
        let result = run_rewritten_fixture("rtk /d /c exit 128", false).await;
        assert_eq!(result.exit_code, Some(1));
        assert!(result.stdout.is_empty());
        assert!(result.compressed);
    }

    #[tokio::test]
    async fn user_keeps_script_interpretation_when_a_rewrite_contains_shell_syntax() {
        for (script, expected) in [
            ("rtk /d /c echo 'first second'", "\"first second\""),
            ("$x = 'expanded'; rtk /d /c echo $x", "expanded"),
            (
                "rtk /d /c echo first\nrtk /d /c echo second",
                "first\r\nsecond",
            ),
            (
                "rtk /d /c echo first | ForEach-Object { $_ + '-piped' }",
                "first-piped",
            ),
            (
                "rtk /d /c echo hidden > result.txt; Get-Content result.txt",
                "hidden",
            ),
        ] {
            let result = run_rewritten_fixture(script, false).await;
            assert_eq!(result.exit_code, Some(0), "{script}: {}", result.stderr);
            assert_eq!(result.stdout, expected, "{script}");
            assert!(result.compressed);
        }
    }

    #[tokio::test]
    async fn user_cancels_a_running_compacted_command_after_receiving_its_output() {
        let fixture = rewritten_fixture(true);
        let script = "rtk /d /c ping -n 30 127.0.0.1";
        let request = request("cancel-compacted", script);
        let ready = Arc::new(Notify::new());
        let channel = notify_on_output(Arc::clone(&ready));
        let (cancel, receive) = oneshot::channel();
        let mut limit = ExecutionLimit {
            deadline: None,
            cancel: receive,
        };
        let execution = run_powershell_command(
            &request,
            Path::new("must-not-launch-powershell.exe"),
            Some(fixture.path()),
            Some(script),
            Some(&channel),
            &mut limit,
        );
        let cancel = async {
            ready.notified().await;
            cancel.send(()).expect("command still active");
        };
        let (result, ()) = time::timeout(Duration::from_secs(5), async {
            tokio::join!(execution, cancel)
        })
        .await
        .expect("active cancellation must finish promptly");
        let result = result.expect("cancelled result");
        assert!(matches!(result.stopped, Some(StopReason::Cancelled)));
        assert!(!result.stdout.is_empty());
        assert!(result.compressed);
    }

    #[tokio::test]
    async fn user_cancelling_unlimited_execution_stops_the_shell_without_waiting_for_it() {
        let registry = BashExecutionRegistry::new();
        let mut request = request(
            "cancel-running",
            "Write-Output 'ready'; Start-Sleep -Seconds 20",
        );
        request.timeout_ms = Some(0);
        let output_ready = Arc::new(Notify::new());
        let execution = execute_bash(
            request,
            &registry,
            Some(notify_on_output(Arc::clone(&output_ready))),
        );
        let cancel = async {
            output_ready.notified().await;
            assert!(registry.cancel("cancel-running"));
        };
        let (response, ()) = time::timeout(Duration::from_secs(30), async {
            tokio::join!(execution, cancel)
        })
        .await
        .expect("unlimited command must stop after cancellation");
        let response = response.expect("cancelled execution");
        assert!(response.cancelled);
        assert!(!response.timed_out);
        assert_eq!(response.stdout, "ready");
    }

    #[tokio::test]
    async fn user_sees_burst_output_in_bounded_updates_and_keeps_the_error_tail() {
        for mebibytes in [10, 100] {
            let registry = BashExecutionRegistry::new();
            let captured = Arc::new(Mutex::new(Vec::new()));
            let request = request(
                "large-output",
                format!("[Console]::Write('HEAD'); $block = 'x' * 1MB; for ($i = 0; $i -lt {mebibytes}; $i++) {{ [Console]::Write($block) }}; [Console]::Write('尾🙂'); [Console]::Error.Write('错误🙂')"),
            );
            let response = execute_bash(
                request,
                &registry,
                Some(capture_stream_chunks(Arc::clone(&captured))),
            )
            .await
            .expect("completed execution");

            let chunks = captured.lock().expect("output chunks");
            let published_bytes: usize = chunks.iter().map(|event| event.chunk.len()).sum();
            assert!(response.success);
            assert!(chunks.iter().all(|chunk| chunk.chunk.len() < 9 * 1024));
            assert!(published_bytes < mebibytes * 1024 * 1024 / 2);
            assert!(chunks
                .first()
                .is_some_and(|event| event.chunk.starts_with("HEAD")));
            assert!(response.stdout.starts_with("HEAD"));
            assert!(response.stdout.len() < 1025 * 1024);
            assert!(response.stdout.contains("output truncated"));
            assert!(response.stdout.ends_with("尾🙂"));
            assert_eq!(response.stderr, "错误🙂");
        }
    }
}
