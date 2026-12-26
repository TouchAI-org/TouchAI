// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::*;
use std::collections::BTreeMap;
use std::io::{Cursor, Read, Seek, SeekFrom, Write};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

const MAX_ARCHIVE_BYTES: u64 = MAX_PACKAGE_BYTES + 2 * 1024 * 1024;

fn selected_file(path: &Path) -> InspectionResult<(Dir, String)> {
    if !path
        .extension()
        .is_some_and(|value| value.eq_ignore_ascii_case("miniapp"))
    {
        return Err("INVALID_PACKAGE");
    }
    files::selected_parent(path)
}

/// Read only the selected container; extraction never touches the installed catalog.
pub(super) fn read(selected: &Path) -> InspectionResult<PackageBytes> {
    let (parent, name) = selected_file(selected)?;
    ordinary(
        &parent
            .symlink_metadata(&name)
            .map_err(|_| "PACKAGE_UNREADABLE")?,
    )?;
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    #[cfg(unix)]
    {
        use cap_fs_ext::OpenOptionsSyncExt;
        options.nonblock(true);
    }
    let mut input = parent
        .open_with(&name, &options)
        .map_err(|_| "PACKAGE_UNREADABLE")?;
    let metadata = input.metadata().map_err(|_| "PACKAGE_UNREADABLE")?;
    ordinary(&metadata)?;
    if !metadata.is_file() || metadata.nlink() != 1 {
        return Err("UNSAFE_PACKAGE");
    }
    if metadata.len() > MAX_ARCHIVE_BYTES {
        return Err("PACKAGE_LIMIT");
    }
    // Bound allocation before zip parses the central directory, as with .touchai backups.
    // Distribution packages need neither ZIP64 nor archive comments.
    if metadata.len() < 42 {
        return Err("INVALID_PACKAGE");
    }
    input
        .seek(SeekFrom::End(-42))
        .map_err(|_| "INVALID_PACKAGE")?;
    let mut tail = [0; 42];
    input.read_exact(&mut tail).map_err(|_| "INVALID_PACKAGE")?;
    let end = &tail[20..];
    let count = u16::from_le_bytes([end[10], end[11]]) as usize;
    let size = u32::from_le_bytes(end[12..16].try_into().map_err(|_| "INVALID_PACKAGE")?) as u64;
    let start = u32::from_le_bytes(end[16..20].try_into().map_err(|_| "INVALID_PACKAGE")?) as u64;
    if end[..4] != *b"PK\x05\x06"
        || end[4..8] != [0; 4]
        || end[8..10] != end[10..12]
        || end[20..22] != [0; 2]
        || tail[..4] == *b"PK\x06\x07"
        || start + size + 22 != metadata.len()
    {
        return Err("INVALID_PACKAGE");
    }
    if count > MAX_PACKAGE_ENTRIES + 2 || size > 1024 * 1024 {
        return Err("PACKAGE_LIMIT");
    }
    input
        .seek(SeekFrom::Start(0))
        .map_err(|_| "INVALID_PACKAGE")?;
    let mut archive = ZipArchive::with_config(
        zip::read::Config {
            archive_offset: zip::read::ArchiveOffset::Known(0),
        },
        input,
    )
    .map_err(|_| "INVALID_PACKAGE")?;
    if archive.has_duplicate_names() {
        return Err("UNSAFE_PACKAGE");
    }
    archive
        .validate_header_consistency()
        .map_err(|_| "INVALID_PACKAGE")?;
    let workspace = tempfile::tempdir().map_err(|_| "MINIAPP_IO")?;
    let destination = Dir::open_ambient_dir(workspace.path(), cap_std::ambient_authority())
        .map_err(|_| "MINIAPP_IO")?;
    let mut names = BTreeMap::new();
    let mut entries = std::collections::BTreeSet::new();
    let mut total = 0u64;
    let mut scan = budget();
    for index in 0..archive.len() {
        scan.check()?;
        let mut file = archive.by_index(index).map_err(|_| "INVALID_PACKAGE")?;
        let name = file.name().map_err(|_| "INVALID_PACKAGE")?.into_owned();
        let path = if file.is_dir() {
            name.strip_suffix('/').ok_or("UNSAFE_PACKAGE")?
        } else {
            &name
        };
        if file.encrypted()
            || file.is_symlink()
            || file.enclosed_name().is_none()
            || file.unix_mode().is_some_and(|mode| {
                let kind = mode & 0o170000;
                kind != 0 && kind != if file.is_dir() { 0o040000 } else { 0o100000 }
            })
            || !(path == "manifest.json" && !file.is_dir()
                || path == "app" && file.is_dir()
                || path.starts_with("app/"))
            || !entries.insert(path.to_lowercase())
        {
            return Err("UNSAFE_PACKAGE");
        }
        manifest::resource(path.strip_prefix("app/").unwrap_or(path))
            .map_err(|_| "UNSAFE_PACKAGE")?;
        let limit = if path == "manifest.json" {
            MAX_MANIFEST_BYTES
        } else {
            MAX_PACKAGE_BYTES
        };
        total = total.checked_add(file.size()).ok_or("PACKAGE_LIMIT")?;
        if file.size() > limit || total > MAX_PACKAGE_BYTES || (file.is_dir() && file.size() != 0) {
            return Err("PACKAGE_LIMIT");
        }
        let mut directory = destination.try_clone().map_err(|_| "MINIAPP_IO")?;
        let mut prefix = String::new();
        let mut parts = path.split('/').peekable();
        while let Some(part) = parts.next() {
            if !prefix.is_empty() {
                prefix.push('/');
            }
            prefix.push_str(part);
            let normalized = prefix.to_lowercase();
            if names
                .get(&normalized)
                .is_some_and(|previous| previous != &prefix)
            {
                return Err("UNSAFE_PACKAGE");
            }
            names.insert(normalized, prefix.clone());
            if names.len() > MAX_PACKAGE_ENTRIES + 2 {
                return Err("PACKAGE_LIMIT");
            }
            if parts.peek().is_some() || file.is_dir() {
                directory = ensure_directory(&directory, part)?;
            } else {
                let mut bytes = Vec::new();
                (&mut file)
                    .take(limit + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|_| "INVALID_PACKAGE")?;
                if bytes.len() as u64 != file.size() {
                    return Err("INVALID_PACKAGE");
                }
                write_new(&directory, part, &bytes)?;
            }
        }
    }
    let package = inspect_package(&destination, &mut scan, true)?;
    manifest::validate(&package.candidate)?;
    Ok(package)
}

pub(super) fn write(selected: &Path, package: &PackageBytes) -> InspectionResult<String> {
    let (parent, name) = selected_file(selected)?;
    let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    archive
        .start_file("manifest.json", options)
        .map_err(|_| "MINIAPP_IO")?;
    archive
        .write_all(&package.manifest_bytes)
        .map_err(|_| "MINIAPP_IO")?;
    for (path, bytes) in &package.assets {
        archive
            .start_file(format!("app/{path}"), options)
            .map_err(|_| "MINIAPP_IO")?;
        archive.write_all(bytes).map_err(|_| "MINIAPP_IO")?;
    }
    let bytes = archive.finish().map_err(|_| "MINIAPP_IO")?.into_inner();
    if bytes.len() as u64 > MAX_ARCHIVE_BYTES {
        return Err("PACKAGE_LIMIT");
    }
    let mut options = OpenOptions::new();
    options
        .write(true)
        .create_new(true)
        .follow(FollowSymlinks::No);
    let mut file = parent.open_with(&name, &options).map_err(|error| {
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            "FILE_EXISTS"
        } else {
            "FILE_UNWRITABLE"
        }
    })?;
    file.write_all(&bytes)
        .and_then(|_| file.sync_all())
        .map_err(|_| "FILE_EXPORT_UNCERTAIN")?;
    sync_directory(&parent).map_err(|_| "FILE_EXPORT_UNCERTAIN")?;
    Ok(name)
}
