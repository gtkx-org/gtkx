---
title: "Native Ownership Boundaries"
description: "The GTKX native addon's operations, why each stays in Rust, and how runtime and the addon split property, handle, numeric, library, reference, Cairo, event-loop, and shutdown work."
---

# Native Ownership Boundaries

Read [Native Runtime](/contributing/native-runtime) first. The native package is an implementation detail. Its interface keeps JavaScript binding behavior in runtime and native lifetime mechanics in the addon. ABI metadata, field offsets, and library selection can live in TypeScript; native code owns the memory those operations access. The sections after the table explain why each operation stays native and how runtime and the addon divide the work.

## Native operations

| Operation                                                                | Responsibility                                                                                                                                                                                                 |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compileDescriptor`, `bindFunction`, `createFunction`                    | Compile value codecs and signatures, and create native callback pointers or GClosures. Runtime supplies normalized descriptors and handlers.                                                                   |
| `alloc`, `readField`, `writeField`, `call`                               | Allocate storage, validate bounds and leases, invoke native functions, and settle ownership transfers.                                                                                                         |
| `reportExternalMemory`                                                   | Count native memory a handle keeps alive, such as an image surface's pixels, toward garbage collection until the handle is released.                                                                           |
| `releaseHandle`                                                          | Free an owned boxed value, or end a borrow, before collection when an API such as `Context[Symbol.dispose]()` asks; refuse while an operation still uses it.                                                   |
| `openLibrary`, `resolveSymbol`                                           | Open one library and resolve a symbol. Runtime chooses candidates and caches targets.                                                                                                                          |
| `getType`, `getTypeClass`, `registerClass`                               | Validate native types, own class and interface references, register GTypes, and retain callbacks. Runtime supplies class policy and metadata.                                                                  |
| `emitSignal`                                                             | Emit a signal from argument `GValue`s with an exact argument scope, so nested emissions of the same signal stay distinct. Runtime converts the arguments and return value.                                     |
| `getFundamentalIdentity`                                                 | Report a fundamental instance's identity and whether the handle owns a reference, for the runtime's fundamental wrapper cache.                                                                                 |
| `getWrapper`, `setWrapper`, `setWrapperBorrow`, `addWrapperHandler`      | Coordinate GObject references, JavaScript wrapper reachability, dependent borrows, the signal handlers connected through a wrapper, and cleanup ordering.                                                      |
| `retainWrapper`                                                          | Keep a wrapper that carries JavaScript state reachable while native code references its object, once the runtime lets other wrappers be collected.                                                             |
| `deferFinalization`                                                      | Keep a disposed object allocated until a dependent object is finalized, for upstream code that writes into it from the dependent's finalization.                                                               |
| `newObject`, `getObjectProperty`, `setObjectProperty`, `setValuePointer` | Preserve construction and property-storage lifetimes, including callback dependencies and reentrant calls.                                                                                                     |
| `init`, `quit`                                                           | Acquire and release native event-loop resources; `quit` first ends objects only their wrappers reference. Runtime initializes the addon, supplies its dispatch budget, and owns keep-alive and exit callbacks. |

See [`packages/native/main.d.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/main.d.ts) for the current addon contract. The CLI owns the binary locator so packaging tools can find the addon without loading it.

## Properties and wrapper dependencies

Runtime keeps property names, flags, value guards, JavaScript accessors, notification policy, and class/interface registration policy. Its `GParamSpec` field offsets and layout probes remain JavaScript ABI knowledge. Probe values, class references, and default-interface references use handles with native release operations instead of paired JavaScript ref/unref calls.

Property validation uses a fresh GC-owned `GValue` for each operation. A class-level scratch `GValue` would retain its last object or boxed payload after the instance that owned the property had been collected. Metadata caches retain metadata, not the last assigned value.

Pointer-valued `GValue`s own their encoded backing storage in native handles. Property assignment and construction attach callback storage to the receiving native object. Native-managed weak-key associations keep JavaScript callback dependencies visible to V8, including callbacks that capture their owner, while native attachment ownership keeps the executable storage valid through replacement and finalization.

`setValuePointer` writes the encoded pointer and retains its backing storage together. `getObjectProperty` and `setObjectProperty` preserve these dependencies through reentrant native property calls and deferred object destruction. Replacing them with ordinary FFI calls and JavaScript retention maps would release some callback storage before native finalization finishes, so these ownership operations remain native.

Native retains candidate callback storage before entering a property setter. After the setter returns, including when it logs a GLib critical, native reads the resulting pointer of a readable property and reconciles retained storage with that value. This covers nested writes both before and after the outer setter stores its pointer. For write-only properties or getters that reenter a write, native conservatively retains candidates until a later reliable read or object finalization can release them.

Reading a callback property returns a snapshot that retains its trampoline independently of later property replacement or clearing. Constructor values remain retained through native construction, and final property reconciliation preserves the values actually stored after reentrant replacements or clearing.

Library overrides can identify a borrowed relationship that needs protection. The Window override supplies the native default-widget setter to `setWrapperBorrow`; native retains the dependent wrapper, leases both objects during cleanup, and clears the pointer directly before deferred wrapper teardown. The override neither keeps its own retention map nor constructs a JavaScript wrapper to perform cleanup.

Library compatibility workarounds remain in overrides; each override in [`packages/codegen/overrides/adw/overrides`](https://github.com/gtkx-org/gtkx/tree/main/packages/codegen/overrides/adw/overrides) explains the libadwaita behavior it works around beside its code. These workarounds are permanent. They change library behavior and are distinct from balancing references on runtime-owned handles.

## Fundamental cache, early release, and field views

Fundamental wrappers use a separate runtime weak cache. Native supplies a live instance identity and whether the handle owns a reference. Only owned handles populate the cache; valid borrowed handles can find an existing owner. Cache lookup checks the wrapper's current handle, handle replacement removes its old registration, and finalizer tokens prevent delayed cleanup from deleting a newer entry. Native still controls reference acquisition, release, and borrow invalidation.

An API that frees a value before collection, such as Cairo's `Context[Symbol.dispose]()`, goes through `releaseHandle`. Native frees an owned boxed value at once, or ends a borrow early, and later uses of the handle and its field views throw. A value that a running call or a pending asynchronous operation holds a lease on is refused, so C never sees freed memory.

Generated accessors read a record or union embedded by value in another record as a field view, as GJS does for nested boxed values. The view keeps its parent's handle, and therefore its memory, alive. When the embedded record holds pointers, the generated field has no setter: copying the record would alias pointers its parent owns.

## Descriptor normalization

Runtime owns callback and class-registration defaults, storage flags, reference direction, and array element ownership. Public descriptors remain concise, while the native schema requires explicit values. Function arguments, return values, fields, callbacks, references, nested collections, and record `abiFields` share the runtime conversion plans. Bootstrap scalar bindings already supply complete descriptors; enum lookup lowers its pointer and string descriptors when invoked, avoiding module-initialization cycles.

Native retains validation of ABI layouts, ownership combinations, callback retention, extents, and recursion bounds, without duplicating descriptor defaults. Runtime rejects cyclic descriptors before recursive lowering.

## Numeric policy and collection transport

Runtime validates JavaScript numbers, checks public integer ranges and finite float32 overflow, and converts between number and bigint. Number64 accepts the inclusive `-2^53..2^53` interval. Float32 accepts NaN and infinities. Native validates that normalized values fit their ABI storage.

Native 64-bit integer descriptors carry bigint values and an explicit `isDirectWord` flag. Runtime sets it for public Number64 descriptors, preserving direct hashing and signed pointer-word list entries. Ordinary bigint hash values use allocated scalars. Bigint keys are unsupported, and ordinary bigint pointer lists require nonnegative words. Contiguous C/GArray storage and matching typed-buffer passthrough remain distinct from pointer collections. Typed-array offsets and writes are preserved; incompatible views are rejected.

Array lengths are extracted exactly from integer and bigint arguments or references, then checked against platform sizes and native extents. Runtime validates hash-entry tuples and converts iterables before native allocation. Native retains traversal, terminators, stride/extent checks, backing-store validity, ownership/destructor pairing, duplicate replacement, and partial-encoding rollback. Nested records, references, callbacks, and collection elements use the same runtime conversion plans.

## Library handles, lifecycle resolution, and binding targets

Native [`ffi/library_cache.rs`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/ffi/library_cache.rs) provides owned `openLibrary(candidate)` and `resolveSymbol(libraryHandle, symbol, optional)` primitives. [`runtime/src/native-bindings.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/native-bindings.ts) chooses among comma-separated candidates and caches the chosen handle. Resolution uses the **first loadable library**: a missing symbol does not cause a search in subsequent candidates. Native retains the loader flags and process-wide library lifetime. Optional resolution suppresses only missing symbols; loading and malformed-name errors propagate.

Runtime supplies lazy functions for descriptor GTypes and copy/ref/free operations through [`descriptor-lifecycle.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/descriptor-lifecycle.ts). Native retains those functions directly from the descriptor and activates them at the codec's acquisition boundary, including during output or callback decoding, so types registered after descriptor creation or by the callee remain visible. Successful resolutions are cached; unregistered names and failed function lookups remain retryable. Native validates types, ref/unref pairs, and reusable library-backed function handles. Resolved destruction operations come from permanently loaded libraries and run as native function pointers, so they remain callable after their JavaScript wrappers or environment are released. Resolver callbacks belong to their Node environment and are released during its teardown. Foreign-record conversion strategies resolve native operations at the same acquisition boundary.

`bindFunction` accepts compiled argument and return descriptors and compiles a signature independently of its target. Runtime retains that signature and lazily caches the executable handle, passing both to native `call`. Compatible signatures also create callback trampolines through `createFunction`; nested callback descriptors reference a compiled signature instead of rebuilding their call interface for each callback instance. Native validates the signature's calling convention for its use, including variadic arguments and hidden callback error outputs. Descriptor compilation validates value layout; signature binding separately validates whether those values support calls or callbacks.

Native checks the target's borrow lifetime and acquires its lease on each invocation, consuming one-shot targets before calling them. Runtime validates vfunc offsets and lazily acquires a bounded class, implemented-interface, or default-interface handle through `getTypeClass`. It reads the executable target with `readField`, which checks the field extent and retains the owning vtable. Empty implementations fail when resolved. Class and interface references are released when no dependent handle remains.

## Non-scalar reference storage

Runtime requests storage for scalar references; native code owns the allocation. Non-scalar reference descriptors compile recursively through `compileDescriptor` and are retained by the call signature. Calls accept ordinary normalized `{ value }` cells, with storage derived from the descriptor and seed. Runtime supplies owned `alloc` handles for caller-allocated C arrays. Native validates their bounds and retains the owner; GLib containers still require their native container layout and lifecycle.

Native `call` accepts an argument array or an `(index) => value` producer. Runtime uses the producer so native can capture each converted reference seed and acquire its native owners before the next conversion can reenter JavaScript or trigger collection. ABI storage is prepared only after every argument has been normalized, so later conversions cannot invalidate an already-prepared typed-array pointer. Each invocation owns its temporary transaction; cells can be reused without exposing a separate storage handle or mode enum.

Native preserves synchronous typed-array views, checks returned extents against remaining capacity, distinguishes unchanged/null/replacement pointers, adopts or copies replacements, and settles transfers. Output decoding visits remaining outputs even after an earlier conversion fails, so their native allocations are released. Runtime updates public reference cells after decoding their results.

Asynchronous non-scalar references must borrow the output and its elements: the synchronous result API cannot release transferred outputs before completion. Native rejects incompatible transfer contracts before calling C and retains borrowed reference transactions, including independent buffer copies and native owners, until completion.

Callback references exchange normalized values through ordinary JavaScript cells. Runtime exposes the public reference object and converts its replacement; native writes each ABI output and retains its acquired storage. The cell carries JavaScript values rather than access to caller-owned ABI memory. Native handles borrowed by those values still expire with the invocation. Output writes are sequential.

## Cairo path conversion

Runtime selects the Cairo path conversion strategy and includes its options and lazy operation resolvers in the struct descriptor. `compileDescriptor` snapshots those options with the value codec; there is no separate converter factory or opaque converter handle. Native creates a temporary surface and context, appends and copies the source path, checks status, and releases temporary resources through Rust-owned scopes.

Native validates that the result uses the declared path destructor and transfers the copied allocation into the pending ownership transaction. Borrowed outputs and transfer-full inputs, including callback returns, share this acquisition boundary. Failure cleanup preserves the original source.

## Event-loop scheduling

Runtime controls initialization order and supplies the dispatch budget, as [GLib inside Node's event loop](/contributing/native-runtime#glib-inside-node-s-event-loop) describes. Native validates the budget before initialization and retains GLib context ownership, readiness storage, libuv handle reconciliation and close callbacks or the Node-API backend's helper thread, N-API callback/error scopes, thread confinement, and unconditional teardown. Its cleanup hooks still run when worker termination prevents JavaScript cleanup.

Bun and Deno provide no usable libuv: Deno lacks the symbols, and Bun's `uv_poll_*` functions abort the process. On those hosts [`runloop/node_api.rs`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/runloop/node_api.rs) replaces the libuv handles with a helper thread and an unreferenced threadsafe function. After each dispatch the owning thread runs the same query as the libuv backend and hands the helper a copy of GLib's descriptors and deadline; the helper polls them with an eventfd of its own, wakes the owning thread through the threadsafe function, and then waits for the next copy. Dispatch rounds run from a `setImmediate` that the threadsafe function schedules, because hosts run threadsafe function calls that arrive during one within the same turn; the immediate gives timers and I/O a turn between rounds, as libuv's zero timer does. A round that leaves sources ready asks the helper to wake the owning thread again, since only that wake rouses a host blocked in its poll. GLib signals its wakeup descriptor when another thread attaches a source or when descriptors or ready times change. JavaScript calls into native code that can run library code, and cleanup queued from garbage collection, request a dispatch for idle and timeout sources the owning thread attaches outside one. The helper never touches GLib state, and a descriptor GLib closes or reuses can cost at most one extra wakeup because nothing registers it.

The [scheduler benchmark](https://github.com/gtkx-org/gtkx/blob/main/packages/native/tools/scheduler-benchmark.ts) compares native scheduling with a copied readiness snapshot and a JavaScript callback per cycle. Run `node packages/native/tools/scheduler-benchmark.ts` from the repository root. It measures per-cycle copy and callback overhead, then the wakeup latency and busy dispatch rate of the backend `@gtkx/native` installs; preload a build of [`hide-libuv.c`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/tools/hide-libuv.c) with `LD_PRELOAD` to measure the Node-API backend under Node. Use application-level latency measurements as well when evaluating changes to the scheduling boundary.

## Shutdown order

Process shutdown in runtime ends with native `quit`, after the exit callbacks and the keep-alive timer. Native `quit` first runs pending cleanup, drops the object references that handles only JavaScript holds still keep (an owned object handle awaiting collection, a `GObject.Value`), and gives up the wrappers' toggle references while JavaScript can still run, so teardown can still call JavaScript vfuncs and signal handlers. Objects native code still references keep their wrappers, strongly held so their JavaScript state outlives disposal, but lose the toggle references, so each is disposed when its native owners let it go, as in C. Objects only their wrappers reference are then released, repeating as disposal leaves more of them: widgets first, then instances of registered classes, each in wrapping order, so teardown that calls back into JavaScript still finds the objects its JavaScript state holds, then other objects, newest first, so an object goes before the one it came from. A wrapper stays installed while its object is disposed, and a later wrapper for a surviving object starts afresh. Surfaces and objects in a wrapper borrow keep their toggle references for environment teardown, where callbacks are already retired.

## Verifying a change

Verify ownership and callback changes through the [native fixtures and sanitizers](/contributing/testing#native-fixtures-and-sanitizers). Runtime process tests cover startup, shutdown, worker isolation, and logging; generated-binding integration tests exercise value conversion and native lifetimes.
