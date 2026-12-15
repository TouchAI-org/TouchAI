use std::path::{Path, PathBuf};

// A relative `CARGO_TARGET_DIR` resolves against the caller's cwd, so only OUT_DIR shows the root.
pub fn cargo_target_root(out_dir: &Path, target_triple: &str) -> Option<PathBuf> {
    let build = out_dir.parent()?.parent()?;
    if build.file_name()? != "build" {
        return None;
    }

    let root = build.parent()?.parent()?;
    let root = if root.file_name()? == target_triple {
        root.parent()?
    } else {
        root
    };

    Some(root.to_path_buf())
}
