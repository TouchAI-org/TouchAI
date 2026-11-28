use std::{ffi::OsString, path::PathBuf};

use super::types::BuiltInCommandShell;

pub struct ResolvedShell {
    pub shell: BuiltInCommandShell,
    pub program: PathBuf,
}

#[cfg(any(windows, test))]
struct WindowsShellCandidates {
    bash: Vec<PathBuf>,
    pwsh: Vec<PathBuf>,
    powershell: Vec<PathBuf>,
}

#[cfg(any(windows, test))]
impl WindowsShellCandidates {
    async fn available(&self) -> Vec<BuiltInCommandShell> {
        let mut available = Vec::new();
        for shell in [
            BuiltInCommandShell::Bash,
            BuiltInCommandShell::Pwsh,
            BuiltInCommandShell::Powershell,
        ] {
            if self.resolve(Some(shell)).await.is_ok() {
                available.push(shell);
            }
        }
        available
    }

    fn from_environment(get: impl Fn(&str) -> Option<OsString>) -> Self {
        let mut candidates = Self {
            bash: vec![],
            pwsh: vec![],
            powershell: vec![],
        };
        let absolute = |name| {
            get(name)
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
        };
        for name in ["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"] {
            if let Some(root) = absolute(name) {
                candidates.bash.push(root.join("Git/bin/bash.exe"));
                candidates.pwsh.push(root.join("PowerShell/7/pwsh.exe"));
            }
        }
        if let Some(root) = absolute("LOCALAPPDATA") {
            candidates.bash.push(root.join("Programs/Git/bin/bash.exe"));
        }
        for directory in get("PATH")
            .iter()
            .flat_map(std::env::split_paths)
            .filter(|path| path.is_absolute())
        {
            // A Git installation may expose cmd, bin or usr/bin on PATH. Only
            // accept Bash beside Git's MSYS runtime, never Windows' WSL launcher.
            candidates.bash.push(directory.join("bash.exe"));
            if let Some(parent) = directory.parent() {
                candidates.bash.push(parent.join("bin/bash.exe"));
            }
            candidates.pwsh.push(directory.join("pwsh.exe"));
        }
        if let Some(root) = absolute("SystemRoot") {
            candidates
                .powershell
                .push(root.join("System32/WindowsPowerShell/v1.0/powershell.exe"));
        }
        candidates
    }

    async fn resolve(
        &self,
        requested: Option<BuiltInCommandShell>,
    ) -> Result<ResolvedShell, String> {
        for (shell, paths) in [
            (BuiltInCommandShell::Bash, &self.bash),
            (BuiltInCommandShell::Pwsh, &self.pwsh),
            (BuiltInCommandShell::Powershell, &self.powershell),
        ] {
            if requested.is_some_and(|requested| requested != shell) {
                continue;
            }
            for program in paths {
                if !is_file(program).await {
                    continue;
                }
                if shell == BuiltInCommandShell::Bash {
                    let Some(directory) = program.parent() else {
                        continue;
                    };
                    let runtime = directory.join("msys-2.0.dll");
                    let installed_runtime = directory.join("../usr/bin/msys-2.0.dll");
                    if !is_file(&runtime).await && !is_file(&installed_runtime).await {
                        continue;
                    }
                    if !is_file(&directory.join("git.exe")).await
                        && !is_file(&directory.join("../cmd/git.exe")).await
                        && !is_file(&directory.join("../../cmd/git.exe")).await
                    {
                        continue;
                    }
                }
                return Ok(ResolvedShell {
                    shell,
                    program: program.clone(),
                });
            }
        }
        Err(match requested {
            Some(BuiltInCommandShell::Bash) => "GIT_BASH_UNAVAILABLE",
            Some(BuiltInCommandShell::Pwsh) => "POWERSHELL_7_UNAVAILABLE",
            Some(BuiltInCommandShell::Powershell) => "WINDOWS_POWERSHELL_UNAVAILABLE",
            Some(BuiltInCommandShell::Zsh) => "ZSH_UNAVAILABLE",
            Some(BuiltInCommandShell::Sh) => "SH_UNAVAILABLE",
            None => "SCRIPT_SHELL_UNAVAILABLE",
        }
        .to_owned())
    }
}

#[cfg(any(unix, test))]
struct UnixShellCandidates {
    directories: Vec<PathBuf>,
}

#[cfg(any(unix, test))]
impl UnixShellCandidates {
    fn order(macos: bool) -> [BuiltInCommandShell; 4] {
        use BuiltInCommandShell::{Bash, Pwsh, Sh, Zsh};
        if macos {
            [Zsh, Bash, Sh, Pwsh]
        } else {
            [Bash, Zsh, Sh, Pwsh]
        }
    }

    async fn available(&self, macos: bool) -> Vec<BuiltInCommandShell> {
        let mut available = Vec::new();
        for shell in Self::order(macos) {
            if self.resolve(Some(shell), macos).await.is_ok() {
                available.push(shell);
            }
        }
        available
    }

    fn from_environment(get: impl Fn(&str) -> Option<OsString>, system: &[PathBuf]) -> Self {
        let mut directories: Vec<_> = get("PATH")
            .iter()
            .flat_map(std::env::split_paths)
            .filter(|path| path.is_absolute())
            .collect();
        for directory in system {
            if !directories.contains(directory) {
                directories.push(directory.clone());
            }
        }
        Self { directories }
    }

    async fn resolve(
        &self,
        requested: Option<BuiltInCommandShell>,
        macos: bool,
    ) -> Result<ResolvedShell, String> {
        use BuiltInCommandShell::{Bash, Powershell, Pwsh, Sh, Zsh};
        for shell in Self::order(macos) {
            if requested.is_some_and(|requested| requested != shell) {
                continue;
            }
            for directory in &self.directories {
                let program = directory.join(shell.as_str());
                let Ok(metadata) = tokio::fs::metadata(&program).await else {
                    continue;
                };
                if !metadata.is_file() {
                    continue;
                }
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    if metadata.permissions().mode() & 0o111 == 0 {
                        continue;
                    }
                }
                return Ok(ResolvedShell { shell, program });
            }
        }
        Err(match requested {
            Some(Bash) => "BASH_UNAVAILABLE",
            Some(Zsh) => "ZSH_UNAVAILABLE",
            Some(Sh) => "SH_UNAVAILABLE",
            Some(Pwsh) => "POWERSHELL_7_UNAVAILABLE",
            Some(Powershell) => "WINDOWS_POWERSHELL_UNAVAILABLE",
            None => "SCRIPT_SHELL_UNAVAILABLE",
        }
        .to_owned())
    }
}

#[cfg(any(windows, test))]
async fn is_file(path: &std::path::Path) -> bool {
    tokio::fs::metadata(path)
        .await
        .is_ok_and(|file| file.is_file())
}

pub async fn resolve_shell(
    requested: Option<BuiltInCommandShell>,
) -> Result<ResolvedShell, String> {
    #[cfg(windows)]
    return WindowsShellCandidates::from_environment(|name| std::env::var_os(name))
        .resolve(requested)
        .await;
    #[cfg(unix)]
    unix_candidates()
        .resolve(requested, cfg!(target_os = "macos"))
        .await
}

pub async fn available_shells() -> Vec<BuiltInCommandShell> {
    #[cfg(windows)]
    return WindowsShellCandidates::from_environment(|name| std::env::var_os(name))
        .available()
        .await;
    #[cfg(unix)]
    unix_candidates().available(cfg!(target_os = "macos")).await
}

#[cfg(unix)]
fn unix_candidates() -> UnixShellCandidates {
    UnixShellCandidates::from_environment(
        |name| std::env::var_os(name),
        &[
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/bin",
            "/usr/bin",
            "/snap/bin",
        ]
        .map(PathBuf::from),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, WindowsShellCandidates) {
        let directory = tempfile::tempdir().expect("shell fixtures");
        let candidates = WindowsShellCandidates::from_environment(|name| match name {
            "ProgramFiles" | "SystemRoot" => Some(directory.path().as_os_str().to_owned()),
            _ => None,
        });
        for relative in [
            "Git/bin/bash.exe",
            "Git/cmd/git.exe",
            "Git/usr/bin/msys-2.0.dll",
            "PowerShell/7/pwsh.exe",
            "System32/WindowsPowerShell/v1.0/powershell.exe",
        ] {
            let file = directory.path().join(relative);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, []).unwrap();
        }
        (directory, candidates)
    }

    #[tokio::test]
    async fn user_gets_git_bash_then_modern_then_windows_powershell_as_installations_are_removed() {
        let (directory, candidates) = fixture();
        let mut available = vec![
            BuiltInCommandShell::Bash,
            BuiltInCommandShell::Pwsh,
            BuiltInCommandShell::Powershell,
        ];
        for expected in [
            BuiltInCommandShell::Bash,
            BuiltInCommandShell::Pwsh,
            BuiltInCommandShell::Powershell,
        ] {
            assert_eq!(candidates.available().await, available);
            let resolved = candidates
                .resolve(None)
                .await
                .expect("an installed interpreter");
            assert_eq!(resolved.shell, expected);
            assert!(resolved.program.starts_with(directory.path()));
            std::fs::remove_file(resolved.program).unwrap();
            available.remove(0);
        }
        assert!(candidates.available().await.is_empty());
        assert_eq!(
            candidates.resolve(None).await.err().as_deref(),
            Some("SCRIPT_SHELL_UNAVAILABLE")
        );
    }

    #[tokio::test]
    async fn user_keeps_an_explicit_interpreter_and_gets_its_absence_instead_of_another_language() {
        let (_directory, candidates) = fixture();
        let resolved = candidates
            .resolve(Some(BuiltInCommandShell::Pwsh))
            .await
            .unwrap();
        assert_eq!(resolved.shell, BuiltInCommandShell::Pwsh);
        std::fs::remove_file(resolved.program).unwrap();
        assert_eq!(
            candidates
                .resolve(Some(BuiltInCommandShell::Pwsh))
                .await
                .err()
                .as_deref(),
            Some("POWERSHELL_7_UNAVAILABLE")
        );
        assert_eq!(
            candidates
                .resolve(Some(BuiltInCommandShell::Powershell))
                .await
                .unwrap()
                .shell,
            BuiltInCommandShell::Powershell
        );
    }

    #[tokio::test]
    async fn user_finds_custom_git_installations_without_selecting_wsl_or_relative_path_commands() {
        let directory = tempfile::tempdir().unwrap();
        let custom = directory.path().join("custom git");
        let wsl = directory.path().join("Windows/System32");
        for file in [
            custom.join("bin/bash.exe"),
            custom.join("cmd/git.exe"),
            custom.join("usr/bin/msys-2.0.dll"),
            wsl.join("bash.exe"),
        ] {
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, []).unwrap();
        }
        let path = std::env::join_paths([PathBuf::from("."), wsl, custom.join("cmd")]).unwrap();
        let candidates =
            WindowsShellCandidates::from_environment(|name| (name == "PATH").then(|| path.clone()));
        assert_eq!(
            candidates.resolve(None).await.unwrap().program,
            custom.join("bin/bash.exe")
        );
        std::fs::remove_file(custom.join("bin/bash.exe")).unwrap();
        assert_eq!(
            candidates.resolve(None).await.err().as_deref(),
            Some("SCRIPT_SHELL_UNAVAILABLE")
        );
    }

    #[tokio::test]
    async fn user_gets_the_platform_priority_and_explicit_selection_from_unix_installations() {
        for macos in [true, false] {
            let directory = tempfile::tempdir().unwrap();
            for name in ["bash", "zsh", "sh", "pwsh"] {
                let file = directory.path().join(name);
                std::fs::write(&file, []).unwrap();
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755))
                        .unwrap();
                }
            }
            let candidates =
                UnixShellCandidates::from_environment(|_| None, &[directory.path().to_owned()]);
            assert_eq!(
                candidates
                    .resolve(Some(BuiltInCommandShell::Sh), macos)
                    .await
                    .unwrap()
                    .shell,
                BuiltInCommandShell::Sh
            );
            let order = if macos {
                ["zsh", "bash", "sh", "pwsh"]
            } else {
                ["bash", "zsh", "sh", "pwsh"]
            };
            for (index, expected) in order.into_iter().enumerate() {
                let available = candidates.available(macos).await;
                assert_eq!(
                    available
                        .into_iter()
                        .map(BuiltInCommandShell::as_str)
                        .collect::<Vec<_>>(),
                    order[index..]
                );
                let resolved = candidates.resolve(None, macos).await.unwrap();
                assert_eq!(resolved.shell.as_str(), expected);
                assert_eq!(resolved.program, directory.path().join(expected));
                std::fs::remove_file(resolved.program).unwrap();
            }
            assert!(candidates.available(macos).await.is_empty());
            assert_eq!(
                candidates.resolve(None, macos).await.err().as_deref(),
                Some("SCRIPT_SHELL_UNAVAILABLE")
            );
            assert_eq!(
                candidates
                    .resolve(Some(BuiltInCommandShell::Zsh), macos)
                    .await
                    .err()
                    .as_deref(),
                Some("ZSH_UNAVAILABLE")
            );
            assert_eq!(
                candidates
                    .resolve(Some(BuiltInCommandShell::Powershell), macos)
                    .await
                    .err()
                    .as_deref(),
                Some("WINDOWS_POWERSHELL_UNAVAILABLE")
            );
        }
    }

    #[tokio::test]
    async fn user_does_not_launch_a_relative_path_shell_when_discovering_unix_interpreters() {
        let candidates = UnixShellCandidates::from_environment(
            |key| (key == "PATH").then(|| std::env::join_paths([".", "relative/bin"]).unwrap()),
            &[],
        );
        assert_eq!(
            candidates.resolve(None, false).await.err().as_deref(),
            Some("SCRIPT_SHELL_UNAVAILABLE")
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn user_skips_nonexecutable_shells_when_discovering_an_interpreter() {
        let fixture = tempfile::tempdir().unwrap();
        std::fs::write(fixture.path().join("bash"), []).unwrap();
        let candidates =
            UnixShellCandidates::from_environment(|_| None, &[fixture.path().to_owned()]);
        assert_eq!(
            candidates
                .resolve(Some(BuiltInCommandShell::Bash), false)
                .await
                .err()
                .as_deref(),
            Some("BASH_UNAVAILABLE")
        );
    }
}
