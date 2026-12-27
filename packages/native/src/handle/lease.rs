use std::cell::RefCell;

use crate::value::wrapper::WrapperLease;

enum Lease {
    Object(glib::Object),
    Wrapper(WrapperLease),
    Record(RecordLease),
}

#[derive(Debug)]
pub(crate) struct RecordLease {
    owner: super::Handle,
}

impl RecordLease {
    pub(super) fn new(record: &super::Handle) -> Self {
        let leases = &record.inner.record_leases;
        leases.set(leases.get() + 1);
        Self {
            owner: record.clone(),
        }
    }
}

impl Drop for RecordLease {
    fn drop(&mut self) {
        let leases = &self.owner.inner.record_leases;
        leases.set(leases.get() - 1);
    }
}

#[derive(Default)]
struct Leases {
    held: Vec<Lease>,
    scopes: usize,
}

thread_local! {
    static LEASES: RefCell<Leases> = RefCell::default();
}

/// Holds the leases taken while it is open, and releases them when it closes. Scopes nest: one
/// opened while another is open closes first.
pub(crate) struct LeaseScope {
    start: usize,
}

impl LeaseScope {
    pub(crate) fn open() -> Self {
        LEASES.with_borrow_mut(|leases| {
            leases.scopes += 1;
            Self {
                start: leases.held.len(),
            }
        })
    }

    fn retain_lease(lease: Lease, access: &str) -> anyhow::Result<()> {
        LEASES.with_borrow_mut(|leases| {
            anyhow::ensure!(
                leases.scopes > 0,
                "{access} access requires an operation scope"
            );
            leases.held.push(lease);
            Ok(())
        })
    }

    pub(crate) fn retain(object: glib::Object) -> anyhow::Result<()> {
        Self::retain_lease(Lease::Object(object), "Object")
    }

    pub(crate) fn retain_wrapper(wrapper: WrapperLease) -> anyhow::Result<()> {
        Self::retain_lease(Lease::Wrapper(wrapper), "Object")
    }

    pub(crate) fn retain_record(record: RecordLease) -> anyhow::Result<()> {
        Self::retain_lease(Lease::Record(record), "Record")
    }
}

impl Drop for LeaseScope {
    fn drop(&mut self) {
        LEASES.with_borrow_mut(|leases| leases.scopes -= 1);
        while let Some(lease) = LEASES.with_borrow_mut(|leases| {
            if leases.held.len() > self.start {
                leases.held.pop()
            } else {
                None
            }
        }) {
            match lease {
                Lease::Object(object) => super::surface::release(object),
                Lease::Wrapper(wrapper) => wrapper.release(),
                Lease::Record(record) => drop(record),
            }
        }
    }
}
