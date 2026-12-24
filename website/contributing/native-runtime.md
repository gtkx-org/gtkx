---
title: "Native Runtime"
description: "GTKX's TypeScript runtime, Rust FFI bridge, native ownership model, callback handling, and GLib integration."
---

# Native Runtime

`@gtkx/runtime` implements JavaScript binding behavior. The Rust addon, `@gtkx/native`, handles ABI operations, native memory, and Node integration. Generated GI code supplies their signatures and metadata; JavaScript accesses native memory through checked handles.

Handles, descriptors, allocation and field access are exported only from `@gtkx/runtime/internal`, which generated bindings and GTKX's own packages import. The public `@gtkx/runtime` entry takes and returns JavaScript values, wrappers, classes, names and GType values, never a handle, a descriptor, an offset or a size; a test in the runtime suite lists its exports.

TypeScript describes ABI layouts, inspects fields through checked handles, prepares arguments, selects native functions, and implements library behavior. The addon uses transfer annotations and copy/ref/free operations to acquire, retain, transfer, and release native memory. JavaScript supplies those rules without manually balancing references.

Handles normally become eligible for native cleanup through JavaScript garbage collection. Native code owns temporary allocations, active-call leases, callback trampolines, and dependencies that must survive wrapper collection. Application operations such as closing a window, completing a stream, or finishing a Cairo surface remain available because they change library behavior independently of handle collection.

The Rust crate builds a Node addon through napi-rs and uses libffi for native calls, libloading for shared libraries, and the Rust GLib bindings for GLib and GObject operations. Its dependencies and supported addon targets are declared in [`packages/native/Cargo.toml`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/Cargo.toml) and [`packages/native/package.json`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/package.json).

## From a JavaScript method to a C call

A descriptor specifies a value's native representation and how it crosses the boundary. Descriptors distinguish scalars, strings, objects, boxed values, records, arrays, hash tables, callbacks, and references. They also carry details such as ownership, element layout, and native type names.

A call passes through these stages:

1. A generated adapter presents the public JavaScript signature and supplies a runtime function specification.
2. [`runtime/src/fn.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/fn.ts) plans inputs and outputs and wraps callbacks. Shared runtime conversion plans validate public numbers, encode strings as UTF-8 bytes into a [buffer shared with the addon](/contributing/native-ownership#text-transport), normalize reference cells, and lower booleans, Unicode characters, enums, and flags to their ABI representations.
3. Native `compileDescriptor` prepares reusable value codecs. [`native/src/api/bind.rs`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/api/bind.rs) combines those compiled descriptors with the argument layout to prepare a libffi call interface. Runtime resolves and caches the symbol or vtable slot lazily, then passes its executable handle alongside the compiled signature.
4. [`native/src/api/call.rs`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/api/call.rs) accepts normalized arguments or requests them one at a time from a runtime producer (see [Non-scalar reference storage](/contributing/native-ownership#non-scalar-reference-storage)), then prepares native storage, invokes the target, and returns the result while settling ownership transfers. It stores the value each reference receives in an outputs array the runtime passes, at the reference's argument index. When it refuses an argument's value as of the wrong type or length, it throws what the runtime's rejection function returns for that argument's index, so the error names the parameter.
5. The TypeScript runtime converts returned values, updates JavaScript references, reports errors, and combines output values into the public return shape.

Compiled value descriptors, function signatures, and executable targets have independent lifetimes and can be reused. A lazy runtime function specification defers creating the bound callable until its first invocation. [Library handles, lifecycle resolution, and binding targets](/contributing/native-ownership#library-handles-lifecycle-resolution-and-binding-targets) describes how targets are found.

`compileDescriptor` snapshots descriptor metadata into an owned native codec. Field reads and writes, pointer values, and function binding consume compiled descriptors, so repeated use avoids descriptor parsing. Function descriptors and vfunc registration consume compiled signatures, which retain their codecs independently of the JavaScript descriptor handles. Native calls check argument counts, and object codecs check declared native types when those types can be resolved.

Runtime also expands callback user-data and destroy-notify arguments, assigns their native positions, and calculates the expanded fixed-argument count for variadic calls. Reordering works within the fixed or the variadic region but cannot move an argument across the boundary between them. Native compilation validates the supplied permutation against the actual ABI argument count before building the call interface.

## Values, temporary storage, and ownership

The runtime's shared conversion plans serve calls, fields, callbacks, references, and collections. They normalize scalar and collection inputs, encode and decode strings, and choose their public JavaScript representations. The native [`ffi/codec`](https://github.com/gtkx-org/gtkx/tree/main/packages/native/src/ffi/codec) modules pack those normalized values into ABI storage and C or GLib containers, retaining responsibility for bounds, terminators, traversal, allocation, and ownership. A `Stash` holds an invocation's temporary allocations, callback state, and pending ownership transfers.

Ownership is directional. The generated descriptor supplies those rules, and the relevant codec acquires, copies, transfers, or releases memory accordingly.

Pending transfers are committed after the native call. Until then, temporary storage can release allocations if preparation fails. For asynchronous calls, runtime recognizes the GIO completion-callback signature and the addon retains the required argument storage and owners until completion. Runtime identifies completion callbacks heuristically; native code validates the selected callback and manages the retained memory.

This logic is especially relevant when changing byte arrays, string arrays, callback scopes, or inout parameters. The sources are [`ffi/stash.rs`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/ffi/stash.rs), [`ffi/stash/storage.rs`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/ffi/stash/storage.rs), and the asynchronous retention path in `api/call.rs`.

## Handles and wrapper identity

JavaScript wrappers hold native handles through the TypeScript runtime's registry. [`runtime/src/registry.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/registry.ts) maps GTypes to wrapper classes, resolves the nearest registered ancestor for native types, composes interface behavior, and associates JavaScript instances with handles.

A handle is a Rust object exposed through Node's external-value mechanism. [`native/src/handle.rs`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/handle.rs) distinguishes several underlying lifetimes:

| Handle kind       | Lifetime behavior                                                                      |
| ----------------- | -------------------------------------------------------------------------------------- |
| GObject           | Holds or borrows a GObject reference and participates in wrapper tracking.             |
| Boxed value       | Uses the boxed type's copy and free behavior, or the supplied operations.              |
| Fundamental value | Uses native reference and release functions for a non-GObject reference-counted type.  |
| Owned record      | Owns an allocation released through its free function or GLib's allocator.             |
| Borrowed pointer  | Refers to memory owned elsewhere, with an explicitly limited or process-wide lifetime. |
| Owned pointer     | Holds an opaque instance a call handed over in full, which nothing frees.              |
| Field view        | Aliases an offset inside another handle and keeps that owner reachable.                |

A handle records the size of the memory it references when one is known: the allocation size, the record size a descriptor declares, the instance size of a fundamental's declared type, a class size, or an array extent that `readCountedArray` reads from the record that holds the array. Every field read and write, and every record passed by value, is checked against that size, and a handle without one refuses them; GObject instances, opaque boxed values, callback user data and pointers the buffer codec decodes have none. A handle also records whether its memory holds plain values only, with no pointer and no `GType`: a block `alloc` made without a type, a record whose descriptor marks it value-safe, or an inline field of one. `read`, `write`, `t.field` and `t.fieldAt` accept value descriptors only and refuse any other handle. Generated accessors and GTKX's own layouts reach every field through `readPointerField`, `writePointerField` and `pointerFieldAt`, with offsets and descriptors taken from the GIR or from GTKX's own code.

Tracked GObjects reuse an existing JavaScript wrapper when one is available. This matters for identity, JavaScript state attached to subclasses, and signal handlers. The native implementation stores wrapper information on the GObject and uses toggle references to coordinate native reference counts with the strength of Node's reference to the wrapper. Native ownership keeps a retained wrapper reachable; when the toggle reference is the remaining native reference, the JavaScript wrapper can become collectible. Every wrapper is retained unless the runtime's `collectWrappers` was called for `future.v3CollectWrappers`: then a wrapper is retained only once JavaScript state is stored on it, as in GJS, and other wrappers stay collectible while native code holds their objects.

Wrapper finalization schedules cleanup through the GLib context, including removal of the toggle reference. Cleanup runs at `G_PRIORITY_DEFAULT_IDLE` from a source attached after it was queued, so the idle callbacks already pending then run before it. One turn of the main loop runs a millisecond of it and leaves the rest to a source attached after it, so frames and input go on while a large batch is released. The turn after one that left cleanup behind may run half as long as the rest of the program ran in between, so cleanup keeps up with a program that drops objects faster. Cleanup first disconnects the signal handlers connected through the wrapper. Until it finishes, including while removing the toggle reference disposes the object, a JavaScript virtual function implementation or signal default handler called on the object runs the implementation it overrides instead, and closures and emission hooks do not run for its signals, as GJS refuses such calls, because the instance's JavaScript state is gone. An object that native code still held when its wrapper was collected gets a new wrapper for such a call instead, unless the toggle reference is already being removed. The implementation also tracks replacement generations so cleanup for an older wrapper cannot remove a newer association. See [`value/wrapper.rs`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/value/wrapper.rs) and [`ffi/codec/object.rs`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/ffi/codec/object.rs).

A wrapper whose instance holds a large buffer, such as a `GLib.Bytes`, a pixbuf, a texture or a Cairo image surface, counts the buffer toward the garbage collector's external memory through `reportExternalMemory` until its handle is released, so dropping such wrappers prompts a collection. The bytes, pixbuf and texture overrides measure their instance through its public API in the class's `initializeWrapper` method, and `@gtkx/cairo` measures an image surface when it creates one; a size they cannot determine is not counted.

Some callback arguments borrow memory valid only for the current invocation. A borrow scope records their handles; leaving the invocation invalidates those handles, including on an error path. Field views inherit their owner's invalidation, and so does a record read in place from such a handle, or filled or returned by a call that received it, unless it is a boxed instance with memory of its own. Holding the JavaScript wrapper after that point does not extend the native borrow. A callback takes a reference to a refcounted record instead, so it may keep the record, save that a virtual method borrows a GStreamer mini object, which its element may write to only while nothing else references it, and a callback or signal handler borrows a `Gst.Query`, which it answers in place, as it does one that a method called on an instance lent to it returns without handing it over. Only an owned pointer can be passed where a descriptor with full ownership hands the instance over; the handle then ends, so passing it again throws instead of handing C an instance it has already freed. A pointer type a library names, such as `Gst.ClockID`, has a named buffer descriptor: a handle decoded through it remembers the name, and a call through it accepts only a handle with the same name: it refuses a handle of another name, a handle without one and a typed array. The name is a symbol that only the runtime's internal `opaquePointerT` makes, so a descriptor written by hand cannot claim it; native code compares interned names, one address per argument. A record carries its type the same way: a generated constructor or caller-allocated output declares the boxed record's `GType` or the plain record's name when it allocates, a field view or a decoded record declares its descriptor's type, and a call refuses a record of another type, a pointer name never passing for a record name. A callback's result goes through the same check before anything is written for its C caller, which receives what it receives from a callback that throws.

Executable targets also use opaque handles. Library symbols remain available with their library, call-scoped callbacks expire when their enclosing call ends, and one-shot callback handles expire before invocation. The runtime passes those handles directly to the native binding API.

[Native Ownership Boundaries](/contributing/native-ownership#fundamental-cache-early-release-and-field-views) covers the fundamental wrapper cache, releasing a handle before collection, and field views of embedded records.

## Callbacks and signals

Callbacks reverse the FFI direction. A libffi closure supplies the C entry point, and the addon keeps callback state alive during each invocation. Runtime converts incoming values, invokes the JavaScript handler and prepares its return and output values. The addon reads and writes the corresponding ABI storage.

[`ffi/closure.rs`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/ffi/closure.rs) tracks callback invocations in flight and defers destruction when cleanup is requested from inside a callback. One-shot completion callbacks, destroy notifications, and callbacks with no release mechanism have different retention paths. The native signature must specify the callback lifetime so the addon can retain it for the required scope.

A callback called on another thread is handed to the owning thread through the GLib main context, and the calling thread waits until the owner has run it and written its return and output values into the caller's storage. The owner records when it enters and leaves native code that JavaScript or the main loop called. A waiting thread gives up on a call the owner has not started once the owner has stayed inside one native call for about 100 ms, since that call may be waiting for the calling thread; a call the owner has started always finishes, because it reads the waiting thread's arguments. A skipped call returns the signature's fallback return, which codegen sets for the enumerations whose zero member destroys data and which is zero otherwise, or the argument that codegen names for a callback whose null return discards it, such as a D-Bus message filter. It also releases the other arguments its caller handed over, as reading them would have, unless a virtual function's parent implementation runs in its place and takes them.

GObject signals use the runtime's [`signal.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/signal.ts), [`closure.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/closure.ts), and [`listeners.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/listeners.ts). These handle signal lookup, connection and disconnection, and JavaScript value marshalling. Native `createFunction` accepts a compiled signature and a pointer or closure descriptor. Its closure form allocates the `GClosure`, installs its marshal, and releases the callback trampoline when the closure is finalized. It sinks the closure, except one that a callback or vfunc result transfers to C, which stays floating as `g_cclosure_new` returns it. Runtime finalization callbacks only retire JavaScript connection bookkeeping. The React renderer builds signal props on top of that API.

Promise wrappers for GIO-style operations remain a separate layer. [`promisify.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/promisify.ts) invokes the start function, receives its asynchronous result, calls the finish function, and resolves or rejects the promise. The binding a generated promise form calls lends the ready callback its arguments, so the operation ends as the callback returns, not when JavaScript collects its result. See [Async Operations](/guide/calling-native-apis#async-operations) for the public behavior.

## Registering native subclasses

`registerClass` creates a native GType for a JavaScript subclass and installs the properties, signals, interfaces, and virtual-function overrides it declares. Generated metadata identifies vtable slots and their signatures. Runtime supplies each override's compiled `bindFunction` signature, slot offset, and handler. Native validates callback compatibility and retains the signature and callback through the registered type's lifetime. The runtime also provides calls back into parent implementations.

[`runtime/src/register-class.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/register-class.ts) owns signal rules, interface ordering, property overrides, class flags, and CSS naming. The runtime's `vfunc` modules supply the callback conventions; [`native/src/api/register_class.rs`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/api/register_class.rs) retains class allocation and callback lifetime mechanics. A JavaScript class hierarchy alone does not register a GType. The [Subclassing guide](/guide/subclassing) describes the application API.

## Glitter

With `future.v3UseGlitter` on, a process loads GTK and libadwaita from [Glitter](https://github.com/gtkx-org/glitter) through its addon, `glitter.node`, which takes each library they need from the system when that copy is new enough and from Glitter otherwise. The process must require `glitter.node` before `@gtkx/native`: the addon and the bindings open libraries by soname and get the copies that are already loaded.

- `gtkx dev`, `gtkx storybook` and the Vitest plugin start Node.js with `--require <directory>/glitter.node`, which forked processes inherit.
- [`gtkx build`](https://github.com/gtkx-org/gtkx/blob/main/packages/cli/src/vite-plugins/native.ts) copies Glitter into the output and requires it just before the addon.
- [`gtkx deploy`](https://github.com/gtkx-org/gtkx/blob/main/packages/cli/src/deploy/glitter.ts) stages the copy for each target architecture and reads the package's dependencies from its `depends.json`.

[`config/src/glitter.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/config/src/glitter.ts) finds a project's Glitter, and [`utils/src/glitter.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/utils/src/glitter.ts) pins the default release with its digests and downloads it.

## GLib inside Node's event loop

Importing the runtime initializes the native addon through [`runtime/src/native.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/native.ts) before runtime modules create bindings. Importing the addon alone does not acquire a GLib context. [`runloop.rs`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/runloop.rs) acquires GLib's default main context on that Node thread and connects it to the thread's libuv loop.

The integration uses these libuv handles:

| Handle  | Purpose                                                          |
| ------- | ---------------------------------------------------------------- |
| Prepare | Dispatch ready GLib work without blocking before libuv waits.    |
| Poll    | Wake libuv when file descriptors requested by GLib become ready. |
| Timer   | Wake libuv for GLib timeouts or immediately ready sources.       |

Runtime supplies a four-millisecond dispatch budget during initialization. Each prepare callback iterates the GLib context without blocking, stopping when there is no work, or a quarter of a millisecond after it first ran idle work, at `G_PRIORITY_DEFAULT_IDLE` or below, or spent that budget. GLib dispatches I/O sources at default priority before idle work, so Node's I/O and timers get their turn soon while idle work stays ready, and idle work still gets that quarter millisecond on every turn while Node is busy, also when each turn draws a frame that spends the whole budget: past the budget, an iteration polls no descriptors, so a compositor's request for the next frame waits for the next turn; GTK's frame clock and layout, above idle priority, keep the whole budget. The callback then queries GLib's next deadline and descriptors, updates poll handles, and arms the timer. The budget limits a batch of iterations; it cannot interrupt a long-running callback. Each iteration runs in its own Node callback scope, so the microtasks its callbacks queue run before the next iteration, as GJS runs them once per main-loop iteration.

On Bun and Deno, which provide no usable libuv, a helper thread replaces these handles; [Event-loop scheduling](/contributing/native-ownership#event-loop-scheduling) describes that backend.

The handles are unreferenced, so merely importing GTKX does not keep an otherwise idle Node process alive. Application activation calls runtime `keepAlive`, and each pending promise from runtime `promisify` holds the event loop until it settles; while either holds it, runtime keeps a Node timer, which shutdown clears. This controls event-loop liveness independently of application-object retention. The timer belongs to its JavaScript environment, and environment cleanup releases the native event-loop integration and its dispatch resources.

Only the owning thread can operate this GTKX runtime. Attempting to acquire the context from another thread while it is owned fails. Worker communication should carry plain data back to the owner; native objects and GTK operations stay there.

A standalone worker can initialize GTKX when no other thread has done so. [Workers and Helper Processes](/guide/workers#standalone-workers-that-own-gtkx) lists the cleanup such a worker must finish before its parent terminates it; terminating a worker with live native operations or registrations is unsupported.

## Application lifecycle and errors

The [GIO application override](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/overrides/gio/overrides/application.ts) implements `Application.runAsync(argv)` through GLib's local command-line handling. That preserves GLib option parsing, registration, activation, and forwarding to an existing application instance while keeping Node as the outer loop.

The override tracks application runs, windows, explicit JavaScript holds, inactivity deadlines, and shutdown. React waits for `startup`, which a remote process never reaches, before mounting the application's actions, and for activation before mounting its children. When an application element's run ends, React unmounts every root before the termination-signal handler shuts the runtime down. On teardown, GTKX detaches application windows and reaches GLib's shutdown path through an adapted `g_application_run()` call once it can complete without owning the normal application loop. It also releases the process-wide default application association.

Process shutdown in [`runtime/src/lifecycle.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/lifecycle.ts) runs registered exit callbacks, clears and disables its keep-alive timer, and tears down native integration before propagating cleanup errors. A failing callback cannot prevent the remaining cleanup, and repeated or reentrant shutdown does not run it twice. [Shutdown order](/contributing/native-ownership#shutdown-order) describes how native `quit` then releases objects. On `SIGINT`, `SIGTERM` or `SIGHUP` with no other listener, [`runtime/src/exit-hook.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/exit-hook.ts) first waits for the GIO override to quit its active applications, then shuts down and raises the signal again.

Throwing native functions report `GError` through an out parameter that the TypeScript runtime turns into an exception. Runtime converts callback exceptions into owned `GError` values when the signature supplies an error slot, and outside production prints those that are not a `GLib.Error` once native has stored them in that slot. Native retains error-slot ABI metadata, validates and copies the supplied handle, and preserves the original exception when the error slot is absent or occupied. The direct addon transport is `CallbackFailure` in [`native/main.d.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/main.d.ts). GTKX installs no GLib log handler: criticals and warnings reach GLib's default writer, as in C and GJS. Rust entry points guard unwinding at FFI boundaries; a panic in an exported addon function throws from that call, and a panic caught at a callback boundary is reported through Node's uncaught-exception channel.

The relevant sources are [`runtime/src/error.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/runtime/src/error.ts) and [`native/src/host/panic_handler.rs`](https://github.com/gtkx-org/gtkx/blob/main/packages/native/src/host/panic_handler.rs). The [Error Handling guide](/guide/error-handling) explains native exceptions, promise rejections, GLib criticals, and addon panics.

## Ownership boundaries {#native-boundary-audit}

<span id="export-dispositions"></span>[Native Ownership Boundaries](/contributing/native-ownership#native-operations) lists each native operation, explains why it stays native, and describes how runtime and the addon divide property storage, handles, numeric transport, library handles, reference storage, Cairo paths, event-loop scheduling, and shutdown.
