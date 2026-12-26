declare const undeclaredName: unique symbol;

/**
 * A property or signal name that no generated type declares, made with {@link undeclared}. The typed property and
 * signal functions accept it beside the names a type declares.
 */
type UndeclaredName = string & { readonly [undeclaredName]: true };

/**
 * Marks a property or signal name that no GIR declares, such as one a GStreamer plugin registers for its element at
 * run time, so the typed functions that take names accept it: `GObject.getProperty`, `GObject.signalConnect`,
 * `GObject.signalEmit`, an object's `connect`, `on`, `once`, `off` and `emit`, `once` from `@gtkx/runtime`, and the
 * `useProperty`, `useBindSetting` and `useSignal` hooks. Names the types declare need no marking, and a misspelt one stays a type
 * error.
 *
 * GObject looks the name up on the instance when it is used, and the call throws when the instance has no such
 * property or signal. What a marked name reads or hands a handler is typed `unknown`. A property's value is converted
 * as its `GObject.ParamSpec` says. A handler of a signal no generated class describes receives each argument as
 * `GObject.Value` reads it, whether or not `future.v3SignalHandlerArguments` is set, and an emission takes one value
 * for each of the signal's parameters.
 *
 * @param name The property's or signal's GLib name, such as `"volume"` or `"source-setup"`; a property also takes its
 * camelCase spelling.
 * @returns The same string.
 * @example
 * ```tsx
 * const Volume = ({ playbin }: { playbin: Gst.Element }) => {
 *     const volume = useProperty(playbin, GObject.undeclared("volume"));
 *
 *     useSignal(playbin, GObject.undeclared("source-setup"), (source) => {
 *         if (source instanceof Gst.Element) source.setProperty("blocksize", 65536);
 *     });
 *
 *     return <GtkLabel label={`Volume ${String(volume)}`} />;
 * };
 * ```
 */
const undeclared = (name: string): UndeclaredName => name as UndeclaredName;

export { undeclared, type UndeclaredName };
