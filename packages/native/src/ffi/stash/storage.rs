use std::cell::Cell;
use std::ffi::c_void;

use glib::translate::IntoGlib as _;

use crate::handle::{Handle, RecordLease, UnrefFn};

pub struct StashStorage {
    ptr: *mut c_void,
    data: StashData,
    pending_transfer: Cell<Vec<PendingTransfer>>,
    reference: Option<Box<ReferenceHold>>,
}

/// What the storage a reference cell seeds keeps alive, and how many bytes of it a callee may
/// read.
#[derive(Default)]
struct ReferenceHold {
    owners: Vec<Handle>,
    leases: Vec<RecordLease>,
    extent: Option<usize>,
}

impl std::fmt::Debug for StashStorage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StashStorage")
            .field("ptr", &self.ptr)
            .field("data", &self.data)
            .finish_non_exhaustive()
    }
}

#[derive(Debug)]
#[must_use]
pub struct PendingTransfer {
    ptr: *mut c_void,
    release: ReleaseKind,
}

#[derive(Debug, Clone, Copy)]
pub enum ReleaseKind {
    GFree,
    ObjectUnref,
    BoxedFree(glib::Type),
    Function(UnrefFn),
    StrFreeV,
    StringElements,
    HashTableUnref,
    GArrayUnref,
    GPtrArrayUnref,
    GByteArrayUnref,
    GListFree,
    GSListFree,
}

impl PendingTransfer {
    pub fn new(ptr: *mut c_void, release: ReleaseKind) -> Self {
        Self { ptr, release }
    }

    pub fn disarm(mut self) {
        self.ptr = std::ptr::null_mut();
    }

    /// Storage that releases the value when it is dropped, and gives its pointer until then.
    #[must_use]
    pub fn into_stash(self) -> super::Stash {
        super::Stash::Storage(StashStorage::unit(self.ptr).with_pending_transfers(vec![self]))
    }
}

impl Drop for PendingTransfer {
    fn drop(&mut self) {
        if self.ptr.is_null() {
            return;
        }
        unsafe {
            match self.release {
                ReleaseKind::GFree => glib::ffi::g_free(self.ptr),
                ReleaseKind::ObjectUnref => {
                    glib::gobject_ffi::g_object_unref(
                        self.ptr.cast::<glib::gobject_ffi::GObject>(),
                    );
                }
                ReleaseKind::BoxedFree(type_) => {
                    glib::gobject_ffi::g_boxed_free(type_.into_glib(), self.ptr);
                }
                ReleaseKind::Function(unref) => unref(self.ptr),
                ReleaseKind::StrFreeV => {
                    glib::ffi::g_strfreev(self.ptr.cast::<*mut std::ffi::c_char>());
                }
                ReleaseKind::StringElements => {
                    let mut slot = self.ptr.cast::<*mut std::ffi::c_char>();
                    while !(*slot).is_null() {
                        glib::ffi::g_free((*slot).cast());
                        slot = slot.add(1);
                    }
                }
                ReleaseKind::HashTableUnref => {
                    glib::ffi::g_hash_table_unref(self.ptr.cast::<glib::ffi::GHashTable>());
                }
                ReleaseKind::GArrayUnref => {
                    glib::ffi::g_array_unref(self.ptr.cast::<glib::ffi::GArray>());
                }
                ReleaseKind::GPtrArrayUnref => {
                    glib::ffi::g_ptr_array_unref(self.ptr.cast::<glib::ffi::GPtrArray>());
                }
                ReleaseKind::GByteArrayUnref => {
                    glib::ffi::g_byte_array_unref(self.ptr.cast::<glib::ffi::GByteArray>());
                }
                ReleaseKind::GListFree => {
                    glib::ffi::g_list_free(self.ptr.cast::<glib::ffi::GList>());
                }
                ReleaseKind::GSListFree => {
                    glib::ffi::g_slist_free(self.ptr.cast::<glib::ffi::GSList>());
                }
            }
        }
    }
}

pub struct ListNode {
    pub data: *mut c_void,
    pub next: *mut c_void,
}

#[derive(Debug)]
pub struct ListOps {
    pub label: &'static str,
    pub pending: ReleaseKind,
    pub prepend: unsafe fn(*mut c_void, *mut c_void) -> *mut c_void,
    pub node: unsafe fn(*mut c_void) -> ListNode,
    pub free: unsafe fn(*mut c_void),
    pub free_full: unsafe fn(*mut c_void),
}

unsafe fn glist_prepend(list: *mut c_void, data: *mut c_void) -> *mut c_void {
    unsafe { glib::ffi::g_list_prepend(list.cast::<glib::ffi::GList>(), data).cast() }
}

unsafe fn glist_node(node: *mut c_void) -> ListNode {
    let node = node.cast::<glib::ffi::GList>();
    unsafe {
        ListNode {
            data: (*node).data,
            next: (*node).next.cast(),
        }
    }
}

unsafe fn glist_free(list: *mut c_void) {
    unsafe { glib::ffi::g_list_free(list.cast::<glib::ffi::GList>()) };
}

unsafe fn glist_free_full(list: *mut c_void) {
    unsafe {
        glib::ffi::g_list_free_full(list.cast::<glib::ffi::GList>(), Some(glib::ffi::g_free));
    }
}

pub static GLIST_OPS: ListOps = ListOps {
    label: "GList",
    pending: ReleaseKind::GListFree,
    prepend: glist_prepend,
    node: glist_node,
    free: glist_free,
    free_full: glist_free_full,
};

unsafe fn gslist_prepend(list: *mut c_void, data: *mut c_void) -> *mut c_void {
    unsafe { glib::ffi::g_slist_prepend(list.cast::<glib::ffi::GSList>(), data).cast() }
}

unsafe fn gslist_node(node: *mut c_void) -> ListNode {
    let node = node.cast::<glib::ffi::GSList>();
    unsafe {
        ListNode {
            data: (*node).data,
            next: (*node).next.cast(),
        }
    }
}

unsafe fn gslist_free(list: *mut c_void) {
    unsafe { glib::ffi::g_slist_free(list.cast::<glib::ffi::GSList>()) };
}

unsafe fn gslist_free_full(list: *mut c_void) {
    unsafe {
        glib::ffi::g_slist_free_full(list.cast::<glib::ffi::GSList>(), Some(glib::ffi::g_free));
    }
}

pub static GSLIST_OPS: ListOps = ListOps {
    label: "GSList",
    pending: ReleaseKind::GSListFree,
    prepend: gslist_prepend,
    node: gslist_node,
    free: gslist_free,
    free_full: gslist_free_full,
};

pub fn build_list(ops: &ListOps, ptrs: &[*mut c_void]) -> *mut c_void {
    let mut list: *mut c_void = std::ptr::null_mut();
    for ptr in ptrs.iter().rev() {
        list = unsafe { (ops.prepend)(list, *ptr) };
    }
    list
}

#[derive(Debug)]
pub enum ListPayload {
    Handles(Vec<Handle>),
    Strings { strings: Vec<u8>, items_duped: bool },
}

#[derive(Debug)]
pub struct ListData {
    pub ops: &'static ListOps,
    pub ptr: *mut c_void,
    pub should_free: bool,
    pub payload: ListPayload,
}

#[derive(Debug)]
pub struct GArrayData {
    pub ptr: *mut glib::ffi::GArray,
    pub should_free: bool,
}

#[derive(Debug)]
pub struct GPtrArrayData {
    pub ptr: *mut glib::ffi::GPtrArray,
    pub should_free: bool,
}

#[derive(Debug)]
pub enum StashData {
    Unit,
    Handle(Handle),
    U8Vec(Vec<u8>),
    I8Vec(Vec<i8>),
    U16Vec(Vec<u16>),
    I16Vec(Vec<i16>),
    U32Vec(Vec<u32>),
    I32Vec(Vec<i32>),
    U64Vec(Vec<u64>),
    I64Vec(Vec<i64>),
    F32Vec(Vec<f32>),
    F64Vec(Vec<f64>),
    /// Strings packed into one block, each ending with a NUL, and the pointers a callee reads.
    StringArray(Vec<u8>, Vec<*mut c_void>),
    ObjectArray(Vec<Handle>, Vec<*mut c_void>),
    NestedArray(Vec<super::Stash>, Vec<*mut c_void>),
    List(ListData),
    CString(std::ffi::CString),
    GArray(GArrayData),
    GPtrArray(GPtrArrayData),
    GByteArray(Option<glib::ByteArray>),
    Buffer(Vec<u8>),
    PtrSlot(Vec<*mut c_void>, Option<Box<StashStorage>>),
    HashTable(HashTableData),
}

/// A `GHashTable` built here and passed to a callee.
///
/// A callee that takes the table but not its contents (transfer container) steals the entries
/// out of it without running the destroy notifies, so the keys and values allocated here stay
/// this side's to free. `retained_entries` holds exactly those allocations, and is empty both
/// when the table is only borrowed, where unreferencing it frees the entries through its destroy
/// notifies, and when the callee takes the entries along with the table.
#[derive(Debug)]
pub struct HashTableData {
    pub owns_table: bool,
    pub retained_entries: Vec<*mut c_void>,
}

impl StashStorage {
    pub fn new(ptr: *mut c_void, data: StashData) -> Self {
        Self {
            ptr,
            data,
            pending_transfer: Cell::new(Vec::new()),
            reference: None,
        }
    }

    pub(crate) fn with_reference_owner(
        mut self,
        owner: &Handle,
        independent: bool,
    ) -> anyhow::Result<Self> {
        let reference = self.reference.get_or_insert_default();
        if let Some(lease) = owner.acquire_record_lease()? {
            reference.leases.push(lease);
        }
        reference.owners.push(if independent {
            owner.retain_owned()?
        } else {
            owner.clone()
        });
        Ok(self)
    }

    pub(crate) fn with_reference_extent(mut self, byte_len: usize) -> Self {
        self.reference.get_or_insert_default().extent = Some(byte_len);
        self
    }

    /// Whether a callee that borrows this storage reads the same values from `other`: the same
    /// numbers, strings or objects in the same order. Storage of any other kind never does.
    pub(crate) fn reads_same_as(&self, other: &Self) -> bool {
        match (&self.data, &other.data) {
            (StashData::U8Vec(a), StashData::U8Vec(b)) => a == b,
            (StashData::I8Vec(a), StashData::I8Vec(b)) => a == b,
            (StashData::U16Vec(a), StashData::U16Vec(b)) => a == b,
            (StashData::I16Vec(a), StashData::I16Vec(b)) => a == b,
            (StashData::U32Vec(a), StashData::U32Vec(b)) => a == b,
            (StashData::I32Vec(a), StashData::I32Vec(b)) => a == b,
            (StashData::U64Vec(a), StashData::U64Vec(b)) => a == b,
            (StashData::I64Vec(a), StashData::I64Vec(b)) => a == b,
            (StashData::F32Vec(a), StashData::F32Vec(b)) => a
                .iter()
                .map(|x| x.to_bits())
                .eq(b.iter().map(|x| x.to_bits())),
            (StashData::F64Vec(a), StashData::F64Vec(b)) => a
                .iter()
                .map(|x| x.to_bits())
                .eq(b.iter().map(|x| x.to_bits())),
            (StashData::StringArray(a_bytes, a), StashData::StringArray(b_bytes, b)) => {
                a_bytes == b_bytes
                    && a.len() == b.len()
                    && a.iter().zip(b).all(|(&a, &b)| {
                        // SAFETY: each pointer of a string array is null or points at a
                        // NUL-terminated string its storage owns, in its bytes or as a copy.
                        unsafe { same_c_string(a, b) }
                    })
            }
            (StashData::ObjectArray(_, a), StashData::ObjectArray(_, b)) => !a.is_empty() && a == b,
            _ => false,
        }
    }

    pub fn unit(ptr: *mut c_void) -> Self {
        Self::new(ptr, StashData::Unit)
    }

    #[must_use]
    pub fn with_pending_transfer(self, ptr: *mut c_void, release: ReleaseKind) -> Self {
        let mut transfers = self.pending_transfer.take();
        transfers.push(PendingTransfer::new(ptr, release));
        self.pending_transfer.set(transfers);
        self
    }

    #[must_use]
    pub fn with_pending_transfers(self, transfers: Vec<PendingTransfer>) -> Self {
        let mut existing = self.pending_transfer.take();
        existing.extend(transfers);
        self.pending_transfer.set(existing);
        self
    }

    pub fn disarm_pending_transfer(&self) {
        for pending in self.pending_transfer.take() {
            pending.disarm();
        }

        if let StashData::PtrSlot(_, Some(inner)) = &self.data {
            inner.disarm_pending_transfer();
        }
        if let StashData::NestedArray(items, _) = &self.data {
            for item in items {
                item.disarm_pending_transfer();
            }
        }
    }

    #[inline]
    pub fn ptr(&self) -> *mut c_void {
        self.ptr
    }

    #[inline]
    pub fn ptr_ref(&self) -> &*mut c_void {
        &self.ptr
    }

    pub fn data(&self) -> &StashData {
        &self.data
    }

    pub fn owns_element_buffer(&self) -> bool {
        matches!(
            self.data,
            StashData::Handle(_) | StashData::NestedArray(_, _) | StashData::PtrSlot(_, _)
        ) || self.byte_len().is_some()
    }

    pub fn byte_len(&self) -> Option<usize> {
        match &self.data {
            StashData::U8Vec(v) | StashData::Buffer(v) => Some(size_of_val(v.as_slice())),
            StashData::I8Vec(v) => Some(size_of_val(v.as_slice())),
            StashData::U16Vec(v) => Some(size_of_val(v.as_slice())),
            StashData::I16Vec(v) => Some(size_of_val(v.as_slice())),
            StashData::U32Vec(v) => Some(size_of_val(v.as_slice())),
            StashData::I32Vec(v) => Some(size_of_val(v.as_slice())),
            StashData::U64Vec(v) => Some(size_of_val(v.as_slice())),
            StashData::I64Vec(v) => Some(size_of_val(v.as_slice())),
            StashData::F32Vec(v) => Some(size_of_val(v.as_slice())),
            StashData::F64Vec(v) => Some(size_of_val(v.as_slice())),
            StashData::Unit
            | StashData::Handle(_)
            | StashData::StringArray(_, _)
            | StashData::ObjectArray(_, _)
            | StashData::NestedArray(_, _)
            | StashData::List(_)
            | StashData::CString(_)
            | StashData::GArray(_)
            | StashData::GPtrArray(_)
            | StashData::GByteArray(_)
            | StashData::PtrSlot(_, _)
            | StashData::HashTable(_) => self
                .reference
                .as_ref()
                .and_then(|reference| reference.extent),
        }
    }
}

impl StashStorage {
    fn free_hashtable(&self, data: &HashTableData) {
        for entry in &data.retained_entries {
            if !entry.is_null() {
                unsafe { glib::ffi::g_free(*entry) };
            }
        }
        if data.owns_table && !self.ptr.is_null() {
            unsafe {
                glib::ffi::g_hash_table_unref(self.ptr.cast::<glib::ffi::GHashTable>());
            }
        }
    }

    fn free_list(data: &ListData) {
        if !data.should_free || data.ptr.is_null() {
            return;
        }
        let free = match &data.payload {
            ListPayload::Strings {
                items_duped: true, ..
            } => data.ops.free_full,
            ListPayload::Handles(_) | ListPayload::Strings { .. } => data.ops.free,
        };
        unsafe { free(data.ptr) };
    }

    fn free_garray(data: &GArrayData) {
        if data.should_free && !data.ptr.is_null() {
            unsafe { glib::ffi::g_array_unref(data.ptr) };
        }
    }

    fn free_gptrarray(data: &GPtrArrayData) {
        if data.should_free && !data.ptr.is_null() {
            unsafe { glib::ffi::g_ptr_array_unref(data.ptr) };
        }
    }
}

impl Drop for StashStorage {
    fn drop(&mut self) {
        drop(self.pending_transfer.take());
        match &self.data {
            StashData::HashTable(data) => self.free_hashtable(data),
            StashData::List(data) => Self::free_list(data),
            StashData::GArray(data) => Self::free_garray(data),
            StashData::GPtrArray(data) => Self::free_gptrarray(data),
            StashData::GByteArray(_)
            | StashData::Unit
            | StashData::Handle(_)
            | StashData::U8Vec(_)
            | StashData::I8Vec(_)
            | StashData::U16Vec(_)
            | StashData::I16Vec(_)
            | StashData::U32Vec(_)
            | StashData::I32Vec(_)
            | StashData::U64Vec(_)
            | StashData::I64Vec(_)
            | StashData::F32Vec(_)
            | StashData::F64Vec(_)
            | StashData::StringArray(_, _)
            | StashData::ObjectArray(_, _)
            | StashData::NestedArray(_, _)
            | StashData::CString(_)
            | StashData::Buffer(_)
            | StashData::PtrSlot(_, _) => {}
        }
    }
}

/// Whether `a` and `b` are both null or point at equal strings.
///
/// # Safety
///
/// Each of `a` and `b` must be null or point at a NUL-terminated string.
unsafe fn same_c_string(a: *mut c_void, b: *mut c_void) -> bool {
    if a.is_null() || b.is_null() {
        return a.is_null() && b.is_null();
    }
    // SAFETY: neither is null, so the caller guarantees both point at NUL-terminated strings.
    unsafe { std::ffi::CStr::from_ptr(a.cast()) == std::ffi::CStr::from_ptr(b.cast()) }
}

fn allocated_ptr<T>(vec: &mut Vec<T>) -> *mut c_void {
    if vec.capacity() == 0 {
        return std::ptr::null_mut();
    }

    vec.as_mut_ptr().cast::<c_void>()
}

macro_rules! impl_stash_storage_from_vec {
    ($($descriptor:ty => $vec_variant:ident),+ $(,)?) => {
        $(
            impl From<Vec<$descriptor>> for StashStorage {
                fn from(mut vec: Vec<$descriptor>) -> Self {
                    let ptr = allocated_ptr(&mut vec);
                    Self::new(ptr, StashData::$vec_variant(vec))
                }
            }
        )+
    };
}

impl_stash_storage_from_vec! {
    u8 => U8Vec,
    i8 => I8Vec,
    u16 => U16Vec,
    i16 => I16Vec,
    u32 => U32Vec,
    i32 => I32Vec,
    u64 => U64Vec,
    i64 => I64Vec,
    f32 => F32Vec,
    f64 => F64Vec,
}
