import type { JsValue, NativeInstance } from "@gtkx/runtime";
import { Pixbuf } from "@gtkx/gi/gdkpixbuf";
import { type Cancellable, File, type OutputStream } from "@gtkx/gi/gio";
import { TYPE_OBJECT, typeCheckValueHolds, Value } from "@gtkx/gi/gobject";
import { registerVfuncGuard } from "@gtkx/runtime/internal";
import { Clipboard, ContentProvider, FileList, contentSerializeAsync as serializeAsync, Texture } from "../gdk.js";

type ValueGetter = (this: object, value: Value) => [boolean, Value];

const clipboardMethods: { set: Clipboard["set"] } = Clipboard.prototype;
const providerStatics: { newForValue: typeof ContentProvider.newForValue } = ContentProvider;
const { set } = clipboardMethods;
const { newForValue } = providerStatics;

/* TODO: GTK 4.22 ends the app when it turns a value of the type `GdkTexture`, `GdkPixbuf` or `GFile` into data while the
 * value holds nothing. Use an empty file list for a file, and a type that has no data formats for the others. Remove once
 * every GTK release that GTKX supports accepts these values, or GTKX requires Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/4228
 */
const getSubstituteType = (value: Value): typeof FileList | typeof TYPE_OBJECT | null => {
    const isFile = typeCheckValueHolds(value, File);
    const isPicture = typeCheckValueHolds(value, Texture) || typeCheckValueHolds(value, Pixbuf);

    if (!(isFile || isPicture) || value.getObject() !== null) {
        return null;
    }

    return isFile ? FileList : TYPE_OBJECT;
};

const replaceEmptyValue = (value: Value | JsValue): Value | JsValue => {
    const substituteType = value instanceof Value ? getSubstituteType(value) : null;

    if (substituteType === null) {
        return value;
    }

    const replacement = new Value();
    replacement.init(substituteType);

    return replacement;
};

const replaceProvidedValue = (getValue: ValueGetter): ValueGetter =>
    function (value) {
        const [isProvided, provided] = getValue.call(this, value);
        const substituteType = getSubstituteType(provided);

        if (substituteType === null) {
            return [isProvided, provided];
        }

        value.unset();
        value.init(substituteType);

        return [isProvided, value];
    };

/**
 * Serialize content and write it to the given output stream, asynchronously.
 *
 * The default I/O priority is `GLib.PRIORITY_DEFAULT` (i.e. 0), and lower numbers
 * indicate a higher priority.
 *
 * @param stream a `GOutputStream` to write the serialized content to
 * @param mimeType the mime type to serialize to
 * @param value the content to serialize
 * @param ioPriority the I/O priority of the operation
 * @param cancellable a `Gio.Cancellable`, or an `AbortSignal`, that cancels the operation; the promise then rejects with
 * the library's own error, such as `Gio.IOErrorEnum.CANCELLED`, or with the `reason` of the signal
 * @returns `true` if the operation was successful
 * @throws A `GLib.Error` with the failing operation's domain, code, and message, such as `Gio.IOErrorEnum.NOT_FOUND` for
 * a `GObject.Value` of the type `Gdk.Texture` or `GdkPixbuf.Pixbuf` that holds `null`.
 */
const contentSerializeAsync = (
    stream: NativeInstance<OutputStream>,
    mimeType: string,
    value: Value | JsValue,
    ioPriority: number,
    cancellable?: NativeInstance<Cancellable> | null | AbortSignal,
): Promise<boolean> => serializeAsync(stream, mimeType, replaceEmptyValue(value), ioPriority, cancellable);

clipboardMethods.set = function (this: Clipboard, value): void {
    set.call(this, replaceEmptyValue(value));
};

providerStatics.newForValue = (value): ContentProvider => newForValue(replaceEmptyValue(value));
registerVfuncGuard("ContentProviderClass.get_value", (getValue) => replaceProvidedValue(getValue as ValueGetter));

export { contentSerializeAsync };
