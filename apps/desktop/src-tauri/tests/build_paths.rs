#[path = "../build_paths.rs"]
mod build_paths;

use build_paths::{cargo_profile_dir, cargo_target_root};
use std::path::{Path, PathBuf};

const HOST: &str = "x86_64-pc-windows-msvc";

fn root(out_dir: &str, target_triple: &str) -> Option<PathBuf> {
    cargo_target_root(Path::new(out_dir), target_triple)
}

#[test]
fn user_resolves_the_cargo_profile_directory_given_nested_build_output_then_the_profile_is_returned(
) {
    assert_eq!(
        cargo_profile_dir(Path::new("/repo/target/ci-check/build/touchai-9f1c2a/out")),
        Some(PathBuf::from("/repo/target/ci-check"))
    );
    assert_eq!(
        cargo_profile_dir(Path::new(
            "/repo/target/x86_64-pc-windows-msvc/ci-check/build/touchai-9f1c2a/out"
        )),
        Some(PathBuf::from(
            "/repo/target/x86_64-pc-windows-msvc/ci-check"
        ))
    );
}

#[test]
fn user_rejects_a_cargo_profile_directory_given_an_invalid_output_path() {
    assert_eq!(cargo_profile_dir(Path::new("/repo/target/debug/out")), None);
    assert_eq!(
        cargo_profile_dir(Path::new("/repo/target/debug/build/out")),
        None
    );
}

#[test]
fn resolves_the_plain_target_root() {
    assert_eq!(
        root(
            "/repo/apps/desktop/src-tauri/target/release/build/touchai-9f1c2a/out",
            HOST
        ),
        Some(PathBuf::from("/repo/apps/desktop/src-tauri/target"))
    );
}

#[test]
fn steps_over_the_host_target_triple() {
    let out_dir = format!("/repo/target/{HOST}/release/build/touchai-1/out");

    assert_eq!(root(&out_dir, HOST), Some(PathBuf::from("/repo/target")));
}

#[test]
fn steps_over_a_cross_target_triple() {
    let cross = "aarch64-unknown-linux-gnu";
    let out_dir = format!("/repo/target/{cross}/debug/build/touchai-1/out");

    assert_eq!(root(&out_dir, cross), Some(PathBuf::from("/repo/target")));
    assert_eq!(
        root(&out_dir, HOST),
        Some(PathBuf::from(format!("/repo/target/{cross}"))),
        "a profile build for another triple keeps that directory as the root"
    );
}

#[test]
fn keeps_a_custom_profile_inside_the_root() {
    assert_eq!(
        root("/repo/target/dist/build/touchai-1/out", HOST),
        Some(PathBuf::from("/repo/target")),
        "a non-default profile stays inside the root"
    );

    let darwin = "aarch64-apple-darwin";
    let out_dir = format!("/repo/target/{darwin}/dist/build/touchai-1/out");

    assert_eq!(root(&out_dir, darwin), Some(PathBuf::from("/repo/target")));
}

#[test]
fn returns_the_root_a_relative_cargo_target_dir_resolved_to() {
    assert_eq!(
        root(
            "/repo/rust-target/ci-check/release/build/touchai-1/out",
            HOST
        ),
        Some(PathBuf::from("/repo/rust-target/ci-check"))
    );
    assert_eq!(
        root("/repo/rust-target/target/release/build/touchai-1/out", HOST),
        Some(PathBuf::from("/repo/rust-target/target"))
    );
}

#[test]
fn user_resolves_the_cargo_target_root_given_a_nested_build_output_when_the_root_is_found_then_the_profile_is_removed(
) {
    assert_eq!(
        root(
            "/repo/rust-target/ci-check/ci-check/build/touchai/d79d2a71fda732cc/out",
            HOST
        ),
        Some(PathBuf::from("/repo/rust-target/ci-check"))
    );
}

#[test]
fn keeps_spaces_and_non_ascii_segments() {
    assert_eq!(
        root(
            "/repo/build out/中文/rust-target/target/release/build/touchai-1/out",
            HOST
        ),
        Some(PathBuf::from("/repo/build out/中文/rust-target/target"))
    );
}

#[test]
fn rejects_paths_that_are_not_an_out_dir() {
    assert_eq!(root("/out", HOST), None);
    assert_eq!(root("/repo/target/release/build/out", HOST), None);
    assert_eq!(root("/repo/build/touchai-1/out", HOST), None);
    assert_eq!(root("", HOST), None);
}
