---
title: "Code Generation"
description: "How GTKX turns GIR libraries into project-specific JavaScript bindings, JSX components, metadata, and reference documentation."
---

# Code Generation

`@gtkx/codegen` reads the [GObject Introspection](https://gi.readthedocs.io/en/latest/) (GIR) files of a project's libraries and emits executable ESM bindings, TypeScript declarations, JSX components, and reference pages. Its generated descriptors give `@gtkx/runtime` the native call signatures, so the runtime never loads libgirepository to discover them.

The public generation entry point is [`packages/codegen/src/runner.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/runner.ts). The CLI integrates it with project configuration in [`packages/cli/src/codegen/run-codegen.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/cli/src/codegen/run-codegen.ts). For command usage and library configuration, see [Configuration and Codegen](/guide/configuration-and-codegen).

## Inputs and outputs

| Input                                   | What it controls                                                                              |
| --------------------------------------- | --------------------------------------------------------------------------------------------- |
| Selected GIR roots                      | Which namespaces are bound, together with everything their GIR files include.                 |
| GIR search paths                        | Which installed or project-provided GIR files supply those namespaces.                        |
| GIR annotations                         | Types, nullability, argument directions, ownership, callback scopes, and native symbol names. |
| GTKX's element configuration            | Component wrappers, additional props, omitted props, and parent-created elements.             |
| Project element configuration           | Project-specific additions and overrides to those element definitions.                        |
| Installed runtime and renderer versions | Versions recorded in the generated stores and inputs to their freshness checks.               |

Adwaita's `Adw-1` is the default root. Its dependencies include GTK4, GDK, GIO, GObject, and GLib. Configuring additional libraries extends that dependency graph. The selection logic is in [`gir/libraries.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/gir/libraries.ts).

The main outputs are:

| Output                             | Contents                                                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `@gtkx/gi/<namespace>`             | JavaScript classes, records, interfaces, constants, functions, bootstrap code, and their `.d.ts` declarations. |
| `@gtkx/jsx/<namespace>`            | React element components and prop declarations, with references to the corresponding GI classes.               |
| Class metadata and element records | Property names, flags and defaults; signal mappings; generated element configuration.                          |
| `.gtkx/reference`                  | The project's generated element reference, when reference generation is enabled.                               |

The stores are normally under `node_modules/.gtkx/gi` and `node_modules/.gtkx/jsx`, with package links under `node_modules/@gtkx`. They are generated packages; there are no handwritten `packages/gi` or `packages/jsx` source packages to edit.

## Parsing a library graph

[`Library.load`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/gir/library.ts) starts with the requested roots and follows their GIR includes. It first discovers namespace headers and registers namespace shells, then populates their bodies and adds declarations to shared type tables. This lets the parser resolve references across namespaces and declarations that appear later in a file.

The parsed model in `src/gir` represents classes, interfaces, records, callbacks, callable parameters, properties, enums, and container types. A `TypeId` identifies a slot within a namespace's type table. Subsequent passes resolve those identities through the `Library` instead of repeatedly interpreting XML or comparing raw type strings.

[GIR annotations](https://gi.readthedocs.io/en/latest/annotations/giannotations.html) affect runtime correctness as well as documentation. Targeted annotation corrections are alongside the parser in files such as `transfer-overrides.ts` and `direction-overrides.ts`. GIR does not say whether a `GPtrArray` transferred in full releases its elements with it, and most libraries' arrays do, so codegen reads each as `transfer container`, and `transfer-overrides.ts` lists the functions that leave the elements to the caller. Under `future.v3NullableReturns`, codegen types a result as nullable when its documentation mentions `NULL`. `nullability-overrides.ts` corrects the wrong matches and lists the results that can be `NULL` although nothing in the GIR says so. `output-nullability.ts` drops the mark from numeric outputs, which GIR marks nullable because a C caller may pass `NULL` to skip them, and under `future.v3ExactOutputTypes` types an output as nullable where its callable returns `false` on failure. `constant-type-overrides.ts` types a constant that GIR can only type by its macro's value. A constant typed with a pointer alias is bound as `null` when it is 0 and omitted otherwise, because any other value would be an address. `array-length-overrides.ts` gives an array that GIR types as a pointer to one value, as a parameter or as the value a function returns, its length: the parameter that holds it, or its fixed number of elements, taken from the library's C declarations, documentation or source. `caller-allocated-parameters.ts` corrects caller allocations that the GIR's own types rule out. A caller-allocated opaque boxed record, such as HarfBuzz's `hb_set_t`, is an argument the caller creates and passes, since the caller cannot know its size. A caller-allocated list, array or hash table whose C type points to the container's pointer, such as a `GArray**`, is a result the callee allocates. A caller-allocated `GArray` or `GByteArray` that the C type passes by its pointer, such as the `GByteArray*` of `Gio.TlsConnection.getChannelBindingData`, is a result too, even where GIR marks it optional: the binding passes an empty container for the callee to grow in place, then returns its elements and frees it. A caller-allocated record that GIR declares a pointer type with `pointer="1"`, such as HarfBuzz's `hb_language_t`, is a result the callee stores through the caller's pointer.

## Type analysis and callable signatures {#type-analysis-and-callable-shaping}

The `src/analysis` modules turn the parsed model into TypeScript types and runtime descriptor expressions. Both describe the same native contract. A method's public signature may omit bookkeeping arguments while its native signature must retain them.

The callable pipeline accounts for these differences:

- Array lengths and callback bookkeeping can be derived or folded into the values exposed to JavaScript.
- Out parameters become returned values; a C return and output parameters may become a tuple.
- A trailing `GError**` becomes exception behavior while remaining an argument in the native call.
- Recognized asynchronous start/finish pairs gain promise-based wrappers. GTKX pairs an async method with a finish method on its own class. When GIR gives a finish function on another class, codegen looks for a matching sibling or an unambiguous generic finish method on the declaring class. For example, PackageKit sack operations use the sack's `mergeGenericFinish`. Under `future.v3AsyncVfuncs`, the vtable slots of such a pair become one `vfunc` member that returns a promise, and the runtime completes a `GTask` with its result.
- Records need field sizes, offsets, alignment, and ownership information in addition to their declared field types.

The mapping is implemented across [`analysis/param-structure.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/analysis/param-structure.ts), [`store/gi/param-marshal.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/store/gi/param-marshal.ts), [`store/gi/return-wrap.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/store/gi/return-wrap.ts), and [`store/gi/async.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/store/gi/async.ts). Descriptor construction and descriptor rendering are separate from the general TypeScript writer.

Codegen omits a call that no application can make, from the bindings and from the API reference. [`analysis/record-admission.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/analysis/record-admission.ts) omits a call that requires, as an argument that does not accept `null`, a record no application can construct or receive, or a handle a library declares with a pointer alias, such as `CudaGst.context`, that no bound call, callback or signal returns. Codegen also omits a call, callback or signal whose parameter or return value is typed with such an alias but has a C type behind more pointers than the alias, such as a `CUcontext *`, because GIR gives that pointer no length. A call that transfers a `GPtrArray` of records GTKX cannot copy is omitted too. A call whose hash table of plain pointers accepts `null`, such as `NM.Connection.normalize`, is bound and takes only `null` there. [`analysis/hidden-methods.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/analysis/hidden-methods.ts) omits a class's method that has the name of a property the class inherits, which keeps the name as it does in GJS. [`gir/hidden-symbols.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/gir/hidden-symbols.ts) lists the other functions to omit, those that stay deprecated until the next major because their callbacks can never do their work in JavaScript, and the vtable slots that a library requires: where the bindings omit one, `registerClass` refuses a subclass that would leave it empty.

## Emitting GI bindings

[`store/gi/pipeline.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/store/gi/pipeline.ts) emits namespace types and members. Interfaces are emitted before the classes that implement them, and classes within a namespace are ordered so their parent declarations are available. Generated class and interface registration connects their JavaScript representations to the runtime's GType registry.

Each namespace has its main binding module and a bootstrap module. The bootstrap first imports the package's own bootstrap, which opens the shared libraries of the project's `libraries` in their order, so a library that must be loaded before GTK is. Projects that share a store have different lists, so the store's `shared-libraries` module looks up the project that the process runs in, in the `project-libraries.json` beside it. `gtkx build` and Vitest replace that module with the list of the project they run for. Before it opens them, the package's bootstrap applies the `future` flags that change the runtime, such as `v3CollectWrappers`. The store's `future` module reads them from `project-future.json` in the same way, and `gtkx dev`, `gtkx build`, Vitest and the processes they start take them from the project's configuration instead. The bootstrap then imports dependent namespace bootstraps, applies runtime overrides, and performs required registration or retention work. It also calls the namespace's top-level `init` function when GIR lets it be called without arguments, so `gst_init` runs before any GStreamer plugin namespace loads. Bootstraps register no library teardown; process exit releases the libraries. The public namespace barrel imports that bootstrap and registers the names of the namespace's classes and interfaces, so a production build can warn about one it dropped. The generated package marks bootstrap, override, and index modules as side effects so bundling can preserve initialization while eliminating unused exports where possible.

Overrides under [`packages/codegen/overrides`](https://github.com/gtkx-org/gtkx/tree/main/packages/codegen/overrides) are TypeScript modules compiled into the generated package. They attach runtime helpers and library-specific adaptations to generated declarations, including application lifecycle methods, non-introspectable functions, and upstream compatibility fixes. The `OVERRIDES` catalog in [`store/gi/overrides.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/store/gi/overrides.ts) drives module discovery, bootstrap imports, and barrel exports. An override for a class that the oldest supported GTK or libadwaita lacks must name the class in `requires`: codegen leaves the module out when the GIR files do not declare it. The `cairo` namespace is not generated: bindings import it from the `@gtkx/cairo` package.

The runtime installs each class's interfaces as mixins, and the class declaration lists those interfaces. Registering an interface creates its members once, for every class that adopts it to share, and defines its methods on the interface's prototype, where a call on an object that does not implement the interface throws a `TypeError`. The signal methods (`connect`, `on`, `once`, `off`, `emit`, `disconnect`) are typed by shared runtime types; generated metadata lists each class's signals.

A class's property accessor calls the getter or setter GIR gives for its property when that function takes or returns the property's type, as GJS does, so it costs and throws what the method does. It reaches the function through the declaring class's prototype, so a subclass method of the same name does not run. Other accessors, including every interface's, read and write through GObject with the property's descriptor: an interface's function runs the implementation's virtual methods, which can disagree with its property, as `gtk_editable_get_position` on a `GtkEntry` returns the selection's end while `cursor-position` holds the cursor.

GI methods generally defer descriptor construction and native binding through runtime factories. Runtime resolves the native symbol lazily on the first call. Importing a namespace and calling one of its methods therefore have different initialization costs; see [Native Runtime](/contributing/native-runtime).

## Emitting JSX and renderer metadata

The JSX pipeline uses the same parsed library to identify element classes and derive prop and signal types. It combines those with GTKX's built-in element configuration and the project's custom configuration.

[`packages/config/src/builtin-elements.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/config/src/builtin-elements.ts) can be imported without loading native bindings. It describes which props an element adds or omits, which component factory wraps it, and whether its parent creates the underlying object. The renderer defines attachment and update behavior in `packages/react/src/element-behaviors.ts`.

Generated element components call the renderer's `createElementComponent` factory with the GType name and class reference. Each generated class registers its property and signal metadata, so retaining the class also preserves that metadata in production bundles and application subclasses. An inherited wrapper can add application, window, or dialog lifecycle behavior. The `createElementComponent` that apps import from `@gtkx/react` applies the same wrapper to a registered class, which it finds through the GType's ancestry. It also applies the `component` that an app sets in `elements.config`, to generated and registered elements alike. It does so when an element first renders, because the module of that `component` can itself import generated elements.

The main sources are [`store/jsx/pipeline.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/store/jsx/pipeline.ts), [`store/jsx/element-components.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/store/jsx/element-components.ts), and [`store/gi/element-metadata.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/store/gi/element-metadata.ts). The [React Renderer](/contributing/react-renderer) page follows these outputs into a mounted tree.

## Store placement, freshness, and publication

Each of these modules decides one part of the store:

- [`resolve-store.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/store/resolve-store.ts) selects a `node_modules` location that the consumers of the installed runtime and renderer can reach, keeps both generated packages there, and rejects a layout where a consumer cannot import them. Hoisted dependencies can therefore make several workspace projects share one store.
- [`store/store-views.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/store/store-views.ts) gives a project whose store sits in another `node_modules`, such as a pnpm workspace root, real `@gtkx/gi` and `@gtkx/jsx` packages in its own: its libraries' namespaces link into the shared store, and every other namespace is a declaration-only stub, so importing it fails to typecheck.
- [`staging.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/staging.ts) prepares new output in staging directories under store locks and publishes the stores and links together, in a directory named after a hash of its contents, so regenerating unchanged bindings keeps their path and the build caches keyed on it stay valid.
- [`fingerprint.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/fingerprint.ts) decides freshness from content. The GI fingerprint covers the code of the generator, `@gtkx/config` and `@gtkx/utils`, relevant dependency versions, overrides, selected roots, store version, and the names and contents of the GIR files, but not their paths, so a project that moves keeps its bindings; JSX has its own for the renderer version and element configuration, and regenerating GI also invalidates JSX. The runner checks freshness after it takes the store locks, so when several projects start codegen together, one generates and the others reuse its output.
- [`compile.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/compile.ts) emits JavaScript and isolated declarations with [Oxc](https://oxc.rs/), or with a TypeScript emitter where the native transformer bindings cannot load, without full semantic checking.

## Reference documentation and OpenGL

Element reference pages reuse the GIR model, type rendering, and element prop configuration. [`docs/pipeline.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/src/docs/pipeline.ts) produces pages for URL-based website navigation or file-based project references. The CLI writes `.gtkx/reference` through [`codegen/reference.ts`](https://github.com/gtkx-org/gtkx/blob/main/packages/cli/src/codegen/reference.ts).

OpenGL bindings have a separate input pipeline under [`src/khronos`](https://github.com/gtkx-org/gtkx/tree/main/packages/codegen/src/khronos). It parses the bundled [Khronos OpenGL registry](https://github.com/KhronosGroup/OpenGL-Registry) (`gl.xml`), the source of the OpenGL function signatures, then selects and plans supported bindings and renders the modules used by `@gtkx/gl`.

## Verifying a change

When investigating a binding, compare the GIR signature, the generated JavaScript adapter, its `.d.ts` signature, and the runtime descriptor. A declaration-only change cannot repair a native argument that is marshalled incorrectly.

The [codegen tests](https://github.com/gtkx-org/gtkx/blob/main/packages/codegen/tests/codegen.test.ts) generate stores in temporary projects and typecheck representative valid and invalid GI and JSX consumers. Those projects use `skipLibCheck: true` and link the built workspace packages, except `@gtkx/react`, which imports the bindings and is copied into pnpm's layout so it resolves the project's store. They don't cover an installed package; see [Consumer and packaging checks](/contributing/testing#consumer-and-packaging-checks). Codegen's `typecheck` target also generates bindings for the newest version of every installed GIR library and checks them without `skipLibCheck`: once as declarations, and once as the TypeScript sources the store keeps when `shouldKeepSources` is set, under the compiler options the store compiles them with.

After generation, typecheck the consuming project and exercise its native bindings.
