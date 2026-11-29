use super::*;
use std::{cell::RefCell, rc::Rc};

type FileHook = Box<dyn FnOnce(&Path)>;

thread_local! {
    static BEFORE_RENAME: RefCell<Option<FileHook>> = RefCell::new(None);
    static BEFORE_UNLINK: RefCell<Option<FileHook>> = RefCell::new(None);
}

pub(super) fn before_rename(path: &Path) {
    BEFORE_RENAME.with(|hook| {
        if let Some(hook) = hook.borrow_mut().take() {
            hook(path);
        }
    });
}

pub(super) fn before_unlink(path: &Path) {
    BEFORE_UNLINK.with(|hook| {
        if let Some(hook) = hook.borrow_mut().take() {
            hook(path);
        }
    });
}

#[test]
fn user_given_a_replaced_quarantine_name_when_cleaning_then_keeps_the_unrelated_replacement() {
    let root = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let original = root.path().join("original");
    fs::write(&original, b"selected content").unwrap();
    let identity = physical_file(&original).unwrap().identity.unwrap();
    let replacement = Rc::new(RefCell::new(None::<PathBuf>));
    let observed = replacement.clone();
    let selected = Rc::new(RefCell::new(None::<PathBuf>));
    let retained_selected = selected.clone();
    BEFORE_UNLINK.with(|hook| {
        *hook.borrow_mut() = Some(Box::new(move |quarantine| {
            let retained = quarantine.with_extension("retained");
            let directory = quarantine.is_dir();
            fs::rename(quarantine, &retained).unwrap();
            *retained_selected.borrow_mut() = Some(if directory {
                retained.join("original")
            } else {
                retained
            });
            let new_file = if directory {
                fs::create_dir(quarantine).unwrap();
                quarantine.join("entry")
            } else {
                quarantine.to_path_buf()
            };
            fs::write(&new_file, b"unrelated replacement").unwrap();
            *observed.borrow_mut() = Some(new_file);
        }));
    });

    remove_owned(root.path(), &original, &identity).unwrap();
    let replacement = replacement.borrow();
    assert_eq!(
        fs::read(replacement.as_ref().expect("concurrent replacement ran")).unwrap(),
        b"unrelated replacement"
    );
    assert!(!original.exists());
    assert!(!selected.borrow().as_ref().unwrap().exists());
}

#[test]
fn user_given_a_redirected_quarantine_name_when_cleaning_then_keeps_the_external_directory() {
    let root = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let external = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let original = root.path().join("original");
    fs::write(&original, b"selected content").unwrap();
    fs::write(external.path().join("original"), b"unrelated content").unwrap();
    let identity = physical_file(&original).unwrap().identity.unwrap();
    let replacement = Rc::new(RefCell::new(None::<PathBuf>));
    let observed = replacement.clone();
    let external_path = external.path().to_path_buf();
    BEFORE_UNLINK.with(|hook| {
        *hook.borrow_mut() = Some(Box::new(move |quarantine| {
            fs::rename(quarantine, quarantine.with_extension("retained")).unwrap();
            std::os::unix::fs::symlink(external_path, quarantine).unwrap();
            *observed.borrow_mut() = Some(quarantine.to_path_buf());
        }));
    });

    remove_owned(root.path(), &original, &identity).unwrap();

    assert_eq!(
        fs::read(external.path().join("original")).unwrap(),
        b"unrelated content"
    );
    assert!(fs::symlink_metadata(replacement.borrow().as_ref().unwrap())
        .unwrap()
        .file_type()
        .is_symlink());
    assert!(!original.exists());
}

#[test]
fn user_given_a_recreated_original_name_when_cleaning_then_keeps_the_new_file() {
    let root = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let original = root.path().join("original");
    fs::write(&original, b"selected content").unwrap();
    let identity = physical_file(&original).unwrap().identity.unwrap();
    let recreated = original.clone();
    BEFORE_UNLINK.with(|hook| {
        *hook.borrow_mut() = Some(Box::new(move |_| {
            fs::write(recreated, b"new content").unwrap();
        }));
    });

    remove_owned(root.path(), &original, &identity).unwrap();

    assert_eq!(fs::read(&original).unwrap(), b"new content");
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
}

#[test]
fn user_given_a_replaced_candidate_when_cleaning_then_reports_failure_and_preserves_both_files() {
    let root = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let original = root.path().join("original");
    fs::write(&original, b"selected content").unwrap();
    let identity = physical_file(&original).unwrap().identity.unwrap();
    BEFORE_RENAME.with(|hook| {
        *hook.borrow_mut() = Some(Box::new(move |original| {
            fs::rename(original, original.with_extension("retained")).unwrap();
            fs::write(original, b"replacement content").unwrap();
        }));
    });

    assert_eq!(
        remove_owned(root.path(), &original, &identity),
        Err("storage_invalid_path".into())
    );

    let mut remaining = walk(root.path(), 10)
        .unwrap()
        .into_iter()
        .map(|path| fs::read(path).unwrap())
        .collect::<Vec<_>>();
    remaining.sort();
    assert_eq!(
        remaining,
        [
            b"replacement content".to_vec(),
            b"selected content".to_vec()
        ]
    );
}

#[test]
fn user_given_a_redirected_candidate_when_cleaning_fails_then_keeps_the_recoverable_link() {
    let root = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let external = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let original = root.path().join("original");
    let external_file = external.path().join("external");
    fs::write(&original, b"selected content").unwrap();
    fs::write(&external_file, b"external content").unwrap();
    let identity = physical_file(&original).unwrap().identity.unwrap();
    let redirected = external_file.clone();
    BEFORE_RENAME.with(|hook| {
        *hook.borrow_mut() = Some(Box::new(move |original| {
            fs::rename(original, original.with_extension("retained")).unwrap();
            std::os::unix::fs::symlink(redirected, original).unwrap();
        }));
    });

    assert_eq!(
        remove_owned(root.path(), &original, &identity),
        Err("storage_io_failed".into())
    );

    let quarantine = fs::read_dir(root.path())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| path.is_dir())
        .expect("failed deletion remains recoverable");
    assert_eq!(
        fs::read_link(quarantine.join("original")).unwrap(),
        external_file
    );
    assert_eq!(fs::read(&external_file).unwrap(), b"external content");
    assert_eq!(
        fs::read(original.with_extension("retained")).unwrap(),
        b"selected content"
    );
}

#[test]
fn user_given_shared_storage_when_cleaning_then_keeps_pending_deletion_private() {
    use std::os::unix::fs::PermissionsExt;

    let root = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    fs::set_permissions(root.path(), fs::Permissions::from_mode(0o777)).unwrap();
    let original = root.path().join("original");
    fs::write(&original, b"selected content").unwrap();
    let identity = physical_file(&original).unwrap().identity.unwrap();
    let permissions = Rc::new(RefCell::new(None));
    let observed = permissions.clone();
    BEFORE_UNLINK.with(|hook| {
        *hook.borrow_mut() = Some(Box::new(move |quarantine| {
            *observed.borrow_mut() = Some(fs::metadata(quarantine).unwrap().permissions().mode());
        }));
    });

    remove_owned(root.path(), &original, &identity).unwrap();

    assert_eq!(
        permissions.borrow().expect("deletion was staged") & 0o077,
        0
    );
    assert!(!original.exists());
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 0);
}

#[test]
fn user_given_a_selected_hard_link_when_cleaning_then_keeps_other_links_without_leaving_quarantine()
{
    let root = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let original = root.path().join("original");
    let retained = root.path().join("retained");
    fs::write(&original, b"shared content").unwrap();
    fs::hard_link(&original, &retained).unwrap();
    let identity = physical_file(&original).unwrap().identity.unwrap();

    remove_owned(root.path(), &original, &identity).unwrap();

    assert_eq!(fs::read(&retained).unwrap(), b"shared content");
    assert!(!original.exists());
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
}
