//! What the runloop's helper threads wait with.

use std::os::fd::{AsRawFd as _, FromRawFd as _, OwnedFd};
use std::os::raw::c_int;
use std::time::Instant;

/// An eventfd that interrupts a helper thread's wait.
pub(super) struct Signal(OwnedFd);

impl Signal {
    pub(super) fn new() -> std::io::Result<Self> {
        // SAFETY: `eventfd` only allocates a descriptor.
        let fd = unsafe { libc::eventfd(0, libc::EFD_CLOEXEC | libc::EFD_NONBLOCK) };
        if fd < 0 {
            return Err(std::io::Error::last_os_error());
        }
        // SAFETY: `fd` is a descriptor that was just created and that nothing else owns.
        Ok(Self(unsafe { OwnedFd::from_raw_fd(fd) }))
    }

    pub(super) fn raise(&self) {
        let increment: u64 = 1;
        // SAFETY: an eventfd write takes exactly the eight bytes of a live `u64`.
        unsafe {
            libc::write(
                self.0.as_raw_fd(),
                (&raw const increment).cast(),
                size_of::<u64>(),
            )
        };
    }

    pub(super) fn clear(&self) {
        let mut counter: u64 = 0;
        // SAFETY: an eventfd read fills exactly the eight bytes of a live `u64`.
        unsafe {
            libc::read(
                self.0.as_raw_fd(),
                (&raw mut counter).cast(),
                size_of::<u64>(),
            )
        };
    }

    pub(super) fn pollfd(&self) -> libc::pollfd {
        readable(self.0.as_raw_fd())
    }
}

/// An entry that waits until `fd` is readable.
pub(super) fn readable(fd: c_int) -> libc::pollfd {
    libc::pollfd {
        fd,
        events: libc::POLLIN,
        revents: 0,
    }
}

/// Waits until a descriptor is ready or the deadline passes.
pub(super) fn wait(fds: &mut [libc::pollfd], deadline: Option<Instant>) -> std::io::Result<()> {
    loop {
        let timeout = deadline.map_or(-1, |deadline| {
            let remaining = deadline.saturating_duration_since(Instant::now());
            c_int::try_from(remaining.as_micros().div_ceil(1_000)).unwrap_or(c_int::MAX)
        });
        // SAFETY: `fds` is an exclusively borrowed array of `fds.len()` entries.
        let ready = unsafe { libc::poll(fds.as_mut_ptr(), fds.len() as libc::nfds_t, timeout) };
        if ready >= 0 {
            return Ok(());
        }
        let error = std::io::Error::last_os_error();
        if error.kind() != std::io::ErrorKind::Interrupted {
            return Err(error);
        }
    }
}
