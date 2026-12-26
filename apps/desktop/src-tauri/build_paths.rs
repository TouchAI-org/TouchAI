use std::path::{Path, PathBuf};

// A relative `CARGO_TARGET_DIR` resolves against the caller's cwd, so only OUT_DIR shows the root.
pub fn cargo_profile_dir(out_dir: &Path) -> Option<PathBuf> {
    let build = out_dir
        .ancestors()
        .find(|path| path.file_name().is_some_and(|name| name == "build"))?;
    let output_path = out_dir.strip_prefix(build).ok()?;
    if out_dir.file_name()? != "out" || output_path.components().count() < 2 {
        return None;
    }

    Some(build.parent()?.to_path_buf())
}

pub fn cargo_target_root(out_dir: &Path, target_triple: &str) -> Option<PathBuf> {
    let profile_dir = cargo_profile_dir(out_dir)?;
    let root = profile_dir.parent()?;
    let root = if root.file_name()? == target_triple {
        root.parent()?
    } else {
        root
    };

    Some(root.to_path_buf())
}
