// Copyright (c) 2026. 千诚. Licensed under GPL v3.

use std::io;
use std::mem::size_of;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};

use process_wrap::tokio::ChildWrapper;
use windows::core::HRESULT;
use windows::Win32::{
    Foundation::{ERROR_NO_MORE_FILES, ERROR_SUCCESS, HANDLE},
    System::{
        Diagnostics::{
            ProcessSnapshotting::{
                PssCaptureSnapshot, PssFreeSnapshot, PssQuerySnapshot, PssWalkMarkerCreate,
                PssWalkMarkerFree, PssWalkSnapshot, HPSS, HPSSWALK, PSS_CAPTURE_THREADS,
                PSS_QUERY_THREAD_INFORMATION, PSS_THREAD_ENTRY, PSS_THREAD_INFORMATION,
                PSS_WALK_THREADS,
            },
            ToolHelp::{
                CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD,
                THREADENTRY32,
            },
        },
        Threading::{
            GetCurrentProcess, GetProcessId, GetProcessIdOfThread, OpenThread, ResumeThread,
            THREAD_QUERY_LIMITED_INFORMATION, THREAD_SUSPEND_RESUME,
        },
    },
};

struct Snapshot(HPSS);

impl Drop for Snapshot {
    fn drop(&mut self) {
        let status = unsafe { PssFreeSnapshot(GetCurrentProcess(), self.0) };
        if status != ERROR_SUCCESS.0 {
            log::warn!("Failed to release a process thread snapshot: {status}");
        }
    }
}

struct Cursor(HPSSWALK);

impl Drop for Cursor {
    fn drop(&mut self) {
        let status = unsafe { PssWalkMarkerFree(self.0) };
        if status != ERROR_SUCCESS.0 {
            log::warn!("Failed to release a process snapshot cursor: {status}");
        }
    }
}

fn check_status(code: u32) -> io::Result<()> {
    if code == ERROR_SUCCESS.0 {
        Ok(())
    } else {
        Err(io::Error::from_raw_os_error(code as i32))
    }
}

// The byte-slice binding writes a native PSS_THREAD_ENTRY. The union keeps
// the buffer initialized and aligned for that write on every architecture.
#[repr(C)]
union ThreadEntryBuffer {
    bytes: [u8; size_of::<PSS_THREAD_ENTRY>()],
    entry: PSS_THREAD_ENTRY,
}

fn initial_thread(process: HANDLE, pid: u32) -> io::Result<u32> {
    let mut handle = HPSS::default();
    check_status(unsafe { PssCaptureSnapshot(process, PSS_CAPTURE_THREADS, None, &mut handle) })?;
    let snapshot = Snapshot(handle);
    let mut info = PSS_THREAD_INFORMATION::default();
    check_status(unsafe {
        PssQuerySnapshot(
            snapshot.0,
            PSS_QUERY_THREAD_INFORMATION,
            (&raw mut info).cast(),
            size_of::<PSS_THREAD_INFORMATION>() as u32,
        )
    })?;
    if info.ThreadsCaptured != 1 {
        return Err(io::Error::other(
            "expected one thread in the suspended child",
        ));
    }

    let mut handle = HPSSWALK::default();
    check_status(unsafe { PssWalkMarkerCreate(None, &mut handle) })?;
    let cursor = Cursor(handle);
    let mut buffer = ThreadEntryBuffer {
        bytes: [0; size_of::<PSS_THREAD_ENTRY>()],
    };
    check_status(unsafe {
        PssWalkSnapshot(
            snapshot.0,
            PSS_WALK_THREADS,
            cursor.0,
            Some(&mut buffer.bytes),
        )
    })?;
    let entry = unsafe { buffer.entry };
    if entry.ProcessId == pid && entry.SuspendCount > 0 && entry.ThreadId != 0 {
        Ok(entry.ThreadId)
    } else {
        Err(io::Error::other(
            "the snapshot did not contain the suspended child thread",
        ))
    }
}

fn resume_thread(pid: u32, id: u32) -> io::Result<bool> {
    let thread = unsafe {
        OpenThread(
            THREAD_QUERY_LIMITED_INFORMATION | THREAD_SUSPEND_RESUME,
            false,
            id,
        )
    }?;
    let _thread_handle = unsafe { OwnedHandle::from_raw_handle(thread.0) };
    // The snapshot only holds IDs; validate the owner of the opened thread.
    if unsafe { GetProcessIdOfThread(thread) } != pid {
        return Err(io::Error::other(
            "the thread no longer belongs to the child",
        ));
    }
    match unsafe { ResumeThread(thread) } {
        u32::MAX => Err(io::Error::last_os_error()),
        count => Ok(count > 0),
    }
}

fn resume_from_system_snapshot(pid: u32) -> io::Result<()> {
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0) }?;
    let _snapshot_handle = unsafe { OwnedHandle::from_raw_handle(snapshot.0) };
    let mut entry = THREADENTRY32 {
        dwSize: size_of::<THREADENTRY32>() as u32,
        ..Default::default()
    };
    unsafe { Thread32First(snapshot, &mut entry) }?;
    let mut resumed = false;
    loop {
        if entry.th32OwnerProcessID == pid {
            resumed |= resume_thread(pid, entry.th32ThreadID)?;
        }
        match unsafe { Thread32Next(snapshot, &mut entry) } {
            Ok(()) => {}
            Err(error) if error.code() == HRESULT::from_win32(ERROR_NO_MORE_FILES.0) => break,
            Err(error) => return Err(error.into()),
        }
    }
    if resumed {
        Ok(())
    } else {
        Err(io::Error::other("no suspended child thread was resumed"))
    }
}

/// Find the initial thread without scanning every thread on the machine.
/// The caller must hold the child's job before calling this function.
pub(super) fn resume_suspended_child(child: &dyn ChildWrapper) -> io::Result<()> {
    let handle = child
        .process_handle()
        .ok_or_else(|| io::Error::other("missing child process handle"))?;
    let process = HANDLE(handle.as_raw_handle());
    let pid = unsafe { GetProcessId(process) };
    if pid == 0 {
        return Err(io::Error::last_os_error());
    }
    match initial_thread(process, pid) {
        Ok(id) if resume_thread(pid, id)? => Ok(()),
        Ok(_) => Err(io::Error::other("the child thread was already running")),
        Err(error) => {
            // Keep the previous lookup for hosts that deny a process snapshot.
            log::debug!("Could not capture the suspended child thread: {error}");
            resume_from_system_snapshot(pid)
        }
    }
}
