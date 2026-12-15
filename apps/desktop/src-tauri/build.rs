use std::{
    fs,
    io::{Cursor, Read, Write},
    path::{Component, Path, PathBuf},
    process::Command,
    time::Duration,
};

use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use quote::ToTokens;
use tauri_codegen::embedded_assets::{AssetOptions, EmbeddedAssets};

mod build_paths;

/// Points the shared bundled-binary cache at a specific directory.
const BUNDLED_BINARY_CACHE_ENV: &str = "TOUCHAI_BUNDLED_BINARY_CACHE";
/// Cargo root for the nested host build, which must not share the app build's lock.
const NATIVE_HOST_TARGET_DIR_ENV: &str = "TOUCHAI_NATIVE_HOST_TARGET_DIR";
const NATIVE_HOST_PACKAGE_DIR: &str = "../native-host";
const NATIVE_HOST_BIN_NAME: &str = "touchai-native-host";
const NATIVE_HOST_ASSET_NAME: &str = "native-host";
/// The nested build cannot reuse the jobserver tokens the outer build already holds.
const NATIVE_HOST_JOBS: &str = "2";
/// Stage layout: `<profile output>/bundled-resources/{tools, bundled-tools.json}`.
const STAGE_DIR_NAME: &str = "bundled-resources";
const TOOLS_DIR_NAME: &str = "tools";
const TOOLS_MANIFEST_NAME: &str = "bundled-tools.json";
/// Paths this script writes, so a tool a target drops cannot linger for the packer.
const GENERATED_TOOL_PATHS: &[&str] = &[
    "rtk",
    "rtk.exe",
    "rg",
    "rg.exe",
    "native-host/touchai-native-host",
    "native-host/touchai-native-host.exe",
];

#[derive(Debug, Deserialize)]
struct BundledManifest {
    version: String,
    targets: std::collections::BTreeMap<String, BundledTarget>,
}

#[derive(Debug, Deserialize)]
struct BundledTarget {
    size: u64,
    digest: String,
    #[serde(default, alias = "binaryDigest")]
    binary_digest: String,
    format: String,
    #[serde(rename = "archivePath")]
    archive_path: String,
    url: String,
}

/// One file the packaging stage owns, named by its path relative to `tools`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct StagedFile {
    path: String,
    sha256: String,
}

/// The packer's file list; the runtime trust anchor stays the embedded digest.
#[derive(Debug, Serialize)]
struct ToolsManifest {
    target: String,
    files: Vec<StagedFile>,
}

fn main() {
    generate_database_embedded_assets().expect("failed to generate embedded database assets");

    let stage = ToolsStage::prepare().expect("failed to prepare the bundled tools stage");
    let mut staged = Vec::new();
    if let Some(file) = prepare_bundled("rtk", &stage).expect("failed to prepare bundled rtk") {
        staged.push(file);
    }
    if let Some(file) = prepare_bundled("rg", &stage).expect("failed to prepare bundled ripgrep") {
        staged.push(file);
    }
    staged.push(prepare_native_host(&stage).expect("failed to prepare the native messaging host"));
    stage
        .finalize(&staged)
        .expect("failed to write the bundled tools manifest");

    #[cfg(target_os = "windows")]
    configure_windows_common_controls_manifest()
        .expect("failed to configure Windows common-controls manifest");

    // Compile Everything SDK C source on Windows
    #[cfg(target_os = "windows")]
    {
        // MSVC writes diagnostics in the console code page, so on a zh-CN host its
        // warnings reach this script's stdout as GBK bytes. Cargo passes that stdout
        // through unchanged, which makes the build-script output invalid UTF-8 and
        // keeps a compiler cache from storing it. Everything.c is vendored and emits
        // exactly these two warnings, so silencing them for this file keeps the log
        // ASCII without hiding errors or warnings from code we own.
        cc::Build::new()
            .file("vendor/everything/Everything.c")
            .flag_if_supported("-wd4100")
            .flag_if_supported("-wd4133")
            .compile("everything_sdk");
    }

    let attributes = tauri_build::Attributes::new()
        .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}

#[cfg(target_os = "windows")]
fn configure_windows_common_controls_manifest() -> Result<(), Box<dyn std::error::Error>> {
    let manifest_path = PathBuf::from("windows-common-controls.manifest").canonicalize()?;
    emit_rerun_if_changed(&manifest_path)?;

    // Library unit tests do not receive rustc-link-arg-tests or the app's resources.
    // GUI-linked tests need Common Controls v6 to resolve TaskDialogIndirect
    // before the test harness can start.
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTUAC:NO");
    println!(
        "cargo:rustc-link-arg=/MANIFESTINPUT:{}",
        manifest_path.display()
    );

    Ok(())
}

fn generate_database_embedded_assets() -> Result<(), Box<dyn std::error::Error>> {
    let database_root = PathBuf::from("../src/database");
    emit_rerun_if_changed(&database_root.join("drizzle"))?;
    emit_rerun_if_changed(&database_root.join("artifacts"))?;
    let database_root = database_root.canonicalize()?;
    let embedded_root = prepare_database_embedded_asset_root(&database_root)?;

    // 数据库契约需要和前端资源一样走 Tauri 自己的 embedded-assets 编译链路，
    // 这样 release / 绿色版可以保持单文件自包含，而不是退回外部资源目录。
    // 同时只内联运行时真正会读取的 drizzle / artifacts SQL/JSON，避免把 schema、queries、测试文件一起打包进去。
    let assets = EmbeddedAssets::new(
        embedded_root,
        &AssetOptions::new(Default::default()),
        |_, _, _, _| Ok(()),
    )?;

    let output_path = PathBuf::from(std::env::var("OUT_DIR")?).join("database-assets.rs");
    fs::write(output_path, assets.to_token_stream().to_string())?;
    Ok(())
}

fn prepare_database_embedded_asset_root(
    database_root: &Path,
) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let embedded_root = PathBuf::from(std::env::var("OUT_DIR")?).join("database-contract-assets");
    if embedded_root.exists() {
        fs::remove_dir_all(&embedded_root)?;
    }
    fs::create_dir_all(&embedded_root)?;

    copy_database_contract_directory(
        &database_root.join("drizzle"),
        database_root,
        &embedded_root,
    )?;
    copy_database_contract_directory(
        &database_root.join("artifacts"),
        database_root,
        &embedded_root,
    )?;

    Ok(embedded_root)
}

fn copy_database_contract_directory(
    directory: &Path,
    database_root: &Path,
    embedded_root: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    for entry in fs::read_dir(directory)? {
        let path = entry?.path();
        if path.is_dir() {
            copy_database_contract_directory(&path, database_root, embedded_root)?;
            continue;
        }

        if !is_database_contract_asset(&path) {
            continue;
        }

        let relative_path = path.strip_prefix(database_root)?;
        let target_path = embedded_root.join(relative_path);
        if let Some(parent) = target_path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::copy(&path, &target_path)?;
    }

    Ok(())
}

fn is_database_contract_asset(path: &Path) -> bool {
    matches!(
        path.extension().and_then(|extension| extension.to_str()),
        Some("sql" | "json")
    )
}

fn emit_rerun_if_changed(path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    println!("cargo:rerun-if-changed={}", path.display());
    if path.is_dir() {
        for entry in fs::read_dir(path)? {
            emit_rerun_if_changed(&entry?.path())?;
        }
    }
    Ok(())
}

// ── 通用二进制打包 ───────────────────────────────────────────────────

// `OUT_DIR` is `<root>/[target-triple/]<profile>/build/<package>-<hash>/out`, so three up is the profile.
fn profile_output_dir() -> Result<PathBuf, Box<dyn std::error::Error>> {
    let out_dir = PathBuf::from(std::env::var("OUT_DIR")?);
    out_dir
        .ancestors()
        .nth(3)
        .map(Path::to_path_buf)
        .ok_or_else(|| {
            format!(
                "failed to resolve the profile output directory from {}",
                out_dir.display()
            )
            .into()
        })
}

fn target_is_windows(target_triple: &str) -> bool {
    target_triple.contains("-windows-")
}

/// The staging directory the packer and the debug runtime both read from.
struct ToolsStage {
    root: PathBuf,
    tools: PathBuf,
}

impl ToolsStage {
    fn prepare() -> Result<Self, Box<dyn std::error::Error>> {
        let root = profile_output_dir()?.join(STAGE_DIR_NAME);
        let tools = root.join(TOOLS_DIR_NAME);
        fs::create_dir_all(&tools)?;

        // Tests and debug runs have no installed bundle, so the build names its stage.
        println!(
            "cargo:rustc-env=TOUCHAI_BUNDLED_TOOLS_DIR={}",
            tools.display()
        );

        Ok(Self { root, tools })
    }

    // Rewriting identical bytes would bump the mtime Cargo watches and re-run the script.
    fn stage(
        &self,
        source: &Path,
        relative_path: &str,
        expected_digest: &str,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let destination = self.resolve(relative_path)?;
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)?;
        }

        if sha256_file(&destination).ok().as_deref() != Some(expected_digest) {
            fs::copy(source, &destination)?;
            // A read-only or half-written copy must not reach a package.
            let copied = sha256_file(&destination).map_err(|error| {
                format!("{relative_path}: staged copy cannot be read ({error})")
            })?;
            if copied != expected_digest {
                return Err(format!(
                    "{relative_path}: staged copy has digest {copied}, expected {expected_digest}"
                )
                .into());
            }
        }
        make_executable(&destination)?;
        emit_rerun_if_changed(&destination)
    }

    fn resolve(&self, relative_path: &str) -> Result<PathBuf, Box<dyn std::error::Error>> {
        let relative = Path::new(relative_path);
        if relative.components().next().is_none()
            || relative
                .components()
                .any(|component| !matches!(component, Component::Normal(_)))
        {
            return Err(format!("unsafe staged tool path: {relative_path}").into());
        }
        Ok(self.tools.join(relative))
    }

    /// Drop the tools this build did not produce and write the packer's file list.
    fn finalize(&self, staged: &[StagedFile]) -> Result<(), Box<dyn std::error::Error>> {
        for path in GENERATED_TOOL_PATHS {
            if staged.iter().any(|file| file.path == *path) {
                continue;
            }
            let stale = self.resolve(path)?;
            if stale.exists() {
                fs::remove_file(stale)?;
            }
        }

        let mut files = staged.to_vec();
        files.sort_by(|left, right| left.path.cmp(&right.path));
        let manifest = ToolsManifest {
            target: std::env::var("TARGET")?,
            files,
        };
        fs::write(
            self.root.join(TOOLS_MANIFEST_NAME),
            serde_json::to_vec_pretty(&manifest)?,
        )?;
        Ok(())
    }
}

#[cfg(unix)]
fn make_executable(path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o755))?;
    Ok(())
}

#[cfg(not(unix))]
fn make_executable(_path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    Ok(())
}

// `prepare_bundled` writes `{name}-binary.rs` with FILENAME/SHA256 only: the bytes
// ship as files next to the executable and are verified against the embedded digest.
fn prepare_bundled(
    name: &str,
    stage: &ToolsStage,
) -> Result<Option<StagedFile>, Box<dyn std::error::Error>> {
    let manifest_path = PathBuf::from("resources/binaries.json");
    println!("cargo:rerun-if-changed={}", manifest_path.display());

    let mut resources: std::collections::BTreeMap<String, serde_json::Value> =
        serde_json::from_slice(&fs::read(&manifest_path)?)?;
    let manifest: BundledManifest = serde_json::from_value(
        resources
            .remove(name)
            .ok_or(format!("missing bundled resource {name}"))?,
    )?;
    let target_triple = std::env::var("TARGET")?;
    let out_dir = PathBuf::from(std::env::var("OUT_DIR")?);
    let cache_dir = cargo_target_dir(&out_dir, &target_triple)?
        .join(format!("{name}-cache"))
        .join(&manifest.version)
        .join(&target_triple);

    let Some(target) = manifest.targets.get(&target_triple) else {
        // Only a target the manifest never declares may ship without the tool.
        // The empty pair is what the runtime reads as "not packaged".
        generate_empty_asset_module(name, &out_dir)?;
        return Ok(None);
    };

    // A declared target without an extracted-binary digest cannot be verified, so
    // the build stops instead of silently downgrading a supported tool.
    if target.binary_digest.is_empty() {
        return Err(
            format!("{name}: target {target_triple} is declared without a binary digest").into(),
        );
    }

    let binary_path =
        materialize_binary(name, &manifest.version, &target_triple, target, &cache_dir)?;
    emit_rerun_if_changed(&binary_path)?;
    let file_name = Path::new(&target.archive_path)
        .file_name()
        .ok_or(format!("{name}: missing archive file name"))?
        .to_string_lossy()
        .into_owned();

    stage.stage(&binary_path, &file_name, &target.binary_digest)?;
    generate_asset_module(name, &out_dir, &file_name, &target.binary_digest)?;
    Ok(Some(StagedFile {
        path: file_name,
        sha256: target.binary_digest.clone(),
    }))
}

// The host needs its own Cargo root and no inherited jobserver: the app holds both.
fn prepare_native_host(stage: &ToolsStage) -> Result<StagedFile, Box<dyn std::error::Error>> {
    let package_dir = PathBuf::from(NATIVE_HOST_PACKAGE_DIR);
    emit_rerun_if_changed(&package_dir.join("src"))?;
    emit_rerun_if_changed(&package_dir.join("Cargo.toml"))?;
    emit_rerun_if_changed(&package_dir.join("Cargo.lock"))?;

    let target_triple = std::env::var("TARGET")?;
    let out_dir = PathBuf::from(std::env::var("OUT_DIR")?);
    let target_dir = native_host_target_dir(&out_dir, &target_triple)?;
    fs::create_dir_all(&target_dir)?;

    // Canonicalised so an alias cannot hide one root, which deadlocks on the app's lock.
    if target_dir.canonicalize()? == cargo_target_dir(&out_dir, &target_triple)?.canonicalize()? {
        return Err(format!(
            "{} is the app's Cargo target root: the host build would wait on its lock",
            target_dir.display()
        )
        .into());
    }

    let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".to_owned());
    let output = Command::new(cargo)
        .arg("build")
        .arg("--locked")
        .arg("--release")
        .arg("--target")
        .arg(&target_triple)
        .arg("--target-dir")
        .arg(&target_dir)
        .arg("--manifest-path")
        .arg(package_dir.join("Cargo.toml"))
        .arg("--jobs")
        .arg(NATIVE_HOST_JOBS)
        .env_remove("CARGO_MAKEFLAGS")
        .env_remove("CARGO_ENCODED_RUSTFLAGS")
        .output()?;
    if !output.status.success() {
        return Err(format!(
            "native-host build failed with {}: {}",
            output.status,
            last_lines(&String::from_utf8_lossy(&output.stderr))
        )
        .into());
    }

    let file_name = format!(
        "{NATIVE_HOST_BIN_NAME}{}",
        if target_is_windows(&target_triple) {
            ".exe"
        } else {
            ""
        }
    );
    let built = target_dir
        .join(&target_triple)
        .join("release")
        .join(&file_name);
    let digest = sha256_file(&built)
        .map_err(|error| format!("{} cannot be read ({error})", built.display()))?;
    let relative_path = format!("native-host/{file_name}");

    stage.stage(&built, &relative_path, &digest)?;
    generate_asset_module(NATIVE_HOST_ASSET_NAME, &out_dir, &relative_path, &digest)?;
    Ok(StagedFile {
        path: relative_path,
        sha256: digest,
    })
}

fn last_lines(text: &str) -> String {
    let lines: Vec<&str> = text.lines().collect();
    let start = lines.len().saturating_sub(20);
    lines[start..].join("\n")
}

/// Independent Cargo root for the host, so its lock cannot collide with the app.
fn native_host_target_dir(
    out_dir: &Path,
    target_triple: &str,
) -> Result<PathBuf, Box<dyn std::error::Error>> {
    if let Some(dir) = std::env::var_os(NATIVE_HOST_TARGET_DIR_ENV).filter(|dir| !dir.is_empty()) {
        let dir = PathBuf::from(dir);
        // The nested cargo starts in src-tauri, so a relative root names that dir.
        return Ok(if dir.is_absolute() {
            dir
        } else {
            PathBuf::from(std::env::var("CARGO_MANIFEST_DIR")?).join(dir)
        });
    }

    let app_target_root = cargo_target_dir(out_dir, target_triple)?;
    let sibling = app_target_root
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(&app_target_root);
    Ok(sibling.join("native-host-target"))
}

// The root comes from OUT_DIR: a relative `CARGO_TARGET_DIR` is not relative to this package.
fn cargo_target_dir(
    out_dir: &Path,
    target_triple: &str,
) -> Result<PathBuf, Box<dyn std::error::Error>> {
    build_paths::cargo_target_root(out_dir, target_triple).ok_or_else(|| {
        format!(
            "failed to resolve Cargo target directory from {}",
            out_dir.display()
        )
        .into()
    })
}

fn materialize_binary(
    name: &str,
    version: &str,
    target_triple: &str,
    target: &BundledTarget,
    cache_dir: &Path,
) -> Result<PathBuf, Box<dyn std::error::Error>> {
    fs::create_dir_all(cache_dir)?;
    let file_name = Path::new(&target.archive_path)
        .file_name()
        .ok_or(format!("{name}: missing archive file name"))?;
    let binary_path = cache_dir.join(file_name);

    if verified_binary(&binary_path, target)? {
        return Ok(binary_path);
    }

    // A fresh worktree or target directory would otherwise download the same
    // release again, and an unreachable host would fail it. Reuse the copy this
    // machine already verified instead.
    if let Some(shared) = shared_binary_path(name, version, target_triple, file_name) {
        if copy_shared_binary(&shared, &binary_path, target) {
            return Ok(binary_path);
        }
    }

    let bytes = download_archive(&target.url)?;
    if bytes.len() as u64 != target.size {
        return Err(format!("{name}: download size mismatch for {}", target.url).into());
    }

    let actual_digest = sha256_hex(&bytes);
    if actual_digest != target.digest {
        return Err(format!("{name}: digest mismatch for {}", target.url).into());
    }

    let extracted = extract_target_binary(name, &bytes, &target.format, &target.archive_path)?;
    let extracted_digest = sha256_hex(&extracted);
    if extracted_digest != target.binary_digest {
        return Err(format!(
            "{name}: extracted binary digest mismatch for {}: expected {}, got {extracted_digest}",
            target.url, target.binary_digest
        )
        .into());
    }

    fs::write(&binary_path, &extracted)?;
    store_shared_binary(name, version, target_triple, file_name, &extracted);
    Ok(binary_path)
}

fn verified_binary(
    path: &Path,
    target: &BundledTarget,
) -> Result<bool, Box<dyn std::error::Error>> {
    if !path.exists() || target.binary_digest.is_empty() {
        return Ok(false);
    }

    // Only the extracted binary may live at this path. Accepting the archive
    // digest here would let an archive that was dropped there pass as an
    // executable and be embedded without ever being extracted.
    Ok(sha256_file(path)? == target.binary_digest)
}

/// Copy the machine-wide release into this target, or report a miss.
///
/// The shared cache is an optimisation, so an unreadable, missing or partially
/// written file is a miss and the caller downloads instead. The copy is verified
/// as well, because the shared file can change between the check and the copy;
/// embedding bytes that never matched the manifest would be a silent corruption.
fn copy_shared_binary(shared: &Path, destination: &Path, target: &BundledTarget) -> bool {
    if !verified_binary(shared, target).unwrap_or(false) {
        return false;
    }

    if fs::copy(shared, destination).is_err() {
        return false;
    }

    verified_binary(destination, target).unwrap_or(false)
}

/// Path of the machine-wide copy, keyed by name, release version and target.
///
/// `TOUCHAI_BUNDLED_BINARY_CACHE` overrides the location, which also lets CI and
/// offline machines pre-seed one directory instead of reaching the host.
fn shared_binary_path(
    name: &str,
    version: &str,
    target_triple: &str,
    file_name: &std::ffi::OsStr,
) -> Option<PathBuf> {
    let root = match std::env::var_os(BUNDLED_BINARY_CACHE_ENV) {
        Some(root) if !root.is_empty() => PathBuf::from(root),
        _ => dirs::cache_dir()?.join("touchai").join("bundled-binaries"),
    };

    Some(
        root.join(name)
            .join(version)
            .join(target_triple)
            .join(file_name),
    )
}

/// Best effort: a read-only or missing home directory must not fail the build.
///
/// The write is atomic so a concurrent build never copies a half-written file.
fn store_shared_binary(
    name: &str,
    version: &str,
    target_triple: &str,
    file_name: &std::ffi::OsStr,
    bytes: &[u8],
) {
    let Some(path) = shared_binary_path(name, version, target_triple, file_name) else {
        return;
    };
    let Some(parent) = path.parent() else {
        return;
    };

    if fs::create_dir_all(parent).is_err() {
        return;
    }

    let Ok(mut temporary) = tempfile::NamedTempFile::new_in(parent) else {
        return;
    };

    if temporary.write_all(bytes).is_ok() {
        let _ = temporary.persist(&path);
    }
}

/// Fetch an archive with a bounded wait and a few retries.
///
/// The binary host is reached over the public internet, so one dropped
/// connection must not fail the build and a stalled one must not hang it. Each
/// attempt is capped, transient failures are retried, and the final error keeps
/// the underlying `ureq` text so the release retry wrapper can classify it.
///
/// The timeouts are per operation, not for the whole transfer: a download that
/// keeps making progress on a slow link is allowed to finish, while a connection
/// that stops sending data fails one attempt and moves on to the next.
fn download_archive(url: &str) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    const ATTEMPTS: u32 = 3;
    const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
    const READ_TIMEOUT: Duration = Duration::from_secs(30);

    let agent = ureq::AgentBuilder::new()
        .timeout_connect(CONNECT_TIMEOUT)
        .timeout_read(READ_TIMEOUT)
        .timeout_write(READ_TIMEOUT)
        .build();

    let mut last_reason = String::new();

    for attempt in 1..=ATTEMPTS {
        match fetch_archive(&agent, url) {
            Ok(bytes) => return Ok(bytes),
            Err(DownloadFailure::Permanent(error)) => return Err(error),
            Err(DownloadFailure::Transient(reason)) => {
                last_reason = reason;
                if attempt < ATTEMPTS {
                    std::thread::sleep(Duration::from_secs(u64::from(attempt)));
                }
            }
        }
    }

    Err(format!("download failed after {ATTEMPTS} attempts: {last_reason}").into())
}

/// One attempt, body included.
///
/// Reading the body is part of the attempt so a reset or stall in the middle of
/// the transfer is retried like a connection failure, and the error names the
/// URL the way the release wrapper expects.
enum DownloadFailure {
    /// A later attempt can succeed.
    Transient(String),
    /// Retrying cannot change the answer.
    Permanent(Box<dyn std::error::Error>),
}

fn fetch_archive(agent: &ureq::Agent, url: &str) -> Result<Vec<u8>, DownloadFailure> {
    let response = agent.get(url).call().map_err(|error| {
        if is_transient_download_error(&error) {
            DownloadFailure::Transient(error.to_string())
        } else {
            DownloadFailure::Permanent(error.into())
        }
    })?;

    let mut bytes = Vec::new();
    response
        .into_reader()
        .read_to_end(&mut bytes)
        .map_err(|error| DownloadFailure::Transient(format!("{url}: {error}")))?;

    Ok(bytes)
}

/// Whether another attempt can succeed where this one failed.
///
/// A transport error is worth retrying; a server error or a throttle is worth
/// retrying; a 404 or a digest mismatch is not.
fn is_transient_download_error(error: &ureq::Error) -> bool {
    match error {
        ureq::Error::Status(status, _) => {
            matches!(*status, 408 | 429) || (500..600).contains(status)
        }
        ureq::Error::Transport(_) => true,
    }
}

/// Name and digest of a packaged tool; the bytes stay outside the binary.
fn generate_asset_module(
    name: &str,
    out_dir: &Path,
    relative_path: &str,
    digest: &str,
) -> Result<(), Box<dyn std::error::Error>> {
    let const_prefix = name.to_uppercase().replace('-', "_");

    fs::write(
        out_dir.join(format!("{name}-binary.rs")),
        format!(
            "pub const BUNDLED_{const_prefix}_FILENAME: &str = {filename:?};\n\
             pub const BUNDLED_{const_prefix}_SHA256: &str = {digest:?};\n",
            filename = relative_path,
            digest = digest,
        ),
    )?;
    Ok(())
}

fn generate_empty_asset_module(
    name: &str,
    out_dir: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    let const_prefix = name.to_uppercase().replace('-', "_");

    fs::write(
        out_dir.join(format!("{name}-binary.rs")),
        format!(
            "pub const BUNDLED_{const_prefix}_FILENAME: &str = \"\";\n\
             pub const BUNDLED_{const_prefix}_SHA256: &str = \"\";\n",
        ),
    )?;
    Ok(())
}

fn sha256_file(path: &Path) -> Result<String, Box<dyn std::error::Error>> {
    Ok(sha256_hex(&fs::read(path)?))
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut output = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut output, "{byte:02x}");
    }
    output
}

fn extract_target_binary(
    name: &str,
    archive_bytes: &[u8],
    format: &str,
    archive_path: &str,
) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    match format {
        "zip" => {
            let mut archive = zip::ZipArchive::new(Cursor::new(archive_bytes))?;
            let mut file = archive.by_name(archive_path)?;
            let mut extracted = Vec::new();
            file.read_to_end(&mut extracted)?;
            Ok(extracted)
        }
        "tar.gz" => {
            let decoder = GzDecoder::new(Cursor::new(archive_bytes));
            let mut archive = tar::Archive::new(decoder);
            for entry in archive.entries()? {
                let mut entry = entry?;
                if entry.path()?.to_string_lossy() == archive_path {
                    let mut extracted = Vec::new();
                    entry.read_to_end(&mut extracted)?;
                    return Ok(extracted);
                }
            }
            Err(format!("{name}: missing archive entry {archive_path}").into())
        }
        other => Err(format!("{name}: unsupported archive format: {other}").into()),
    }
}
