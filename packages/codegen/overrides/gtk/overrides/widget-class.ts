import { type AnyClass, type WrapperClass } from "@gtkx/runtime";
import { peekTypeClass, registerClassOption, wrapHandle } from "@gtkx/runtime/internal";
import { Widget, WidgetClass as GeneratedWidgetClass } from "../gtk.js";

/**
 * The class structure for the GtkWidget type.
 */
interface WidgetClass extends GeneratedWidgetClass {}

const peek = (type: bigint | AnyClass): WidgetClass => peekTypeClass(type, Widget) as WidgetClass;

/**
 * The class structure for the GtkWidget type, with a static `peek` that returns the class
 * struct of any widget type so class-level introspection such as `getCssName` works outside a
 * `classInit` hook.
 */
const WidgetClass: WrapperClass<typeof GeneratedWidgetClass, WidgetClass> & {
    /**
     * Returns the class struct of a widget type, referencing the class so it exists even before
     * the type's first instance. The reference is deliberately never released: once created, a
     * class struct lives for the rest of the process.
     *
     * @param type GType to peek the class struct of, or a registered wrapper class of the type.
     * @returns the widget type's class struct
     * @throws when `type` is not a type deriving from `Gtk.Widget`
     */
    peek: typeof peek;
} = Object.assign(GeneratedWidgetClass, { peek });

registerClassOption("cssName", (klass, name) => {
    if (!(klass.prototype instanceof Widget)) {
        throw new TypeError("cssName requires a GtkWidget parent");
    }

    return (handle) => {
        wrapHandle(handle, GeneratedWidgetClass).setCssName(name as string);
    };
});

export { WidgetClass };
