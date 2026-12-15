import { VariantType } from "@gtkx/gi/glib";
import { type AnyClass, type WrapperClass } from "@gtkx/runtime";
import { peekTypeClass, registerClassOption, wrapHandle } from "@gtkx/runtime/internal";
import { Widget, WidgetClass as GeneratedWidgetClass } from "../gtk.js";

declare module "../gtk.js" {
    interface WidgetClass {
        /**
         * Adds an action for all instances of a widget class.
         *
         * This function should be called at class initialization time.
         *
         * Actions installed by this function are stateless. The only state
         * they have is whether they are enabled or not (which can be changed
         * with `Gtk.Widget.actionSetEnabled()`).
         *
         * @param actionName a prefixed action name, such as "clipboard.paste"
         * @param parameterType the GVariant type string of the parameter, or `null` for an action without one
         * @param activate callback to use when the action is activated
         * @throws An `Error` when `GLib.VariantType.stringIsValid` rejects `parameterType`.
         */
        installAction(actionName: string, parameterType: string | null, activate: WidgetActionActivateFunc): void;
    }
}

const methods: { installAction: GeneratedWidgetClass["installAction"] } = GeneratedWidgetClass.prototype;
const { installAction } = methods;

GeneratedWidgetClass.prototype.installAction = function (actionName, parameterType, activate): void {
    if (parameterType !== null && !VariantType.stringIsValid(parameterType)) {
        throw new Error(`Invalid GVariant type string "${parameterType}"`);
    }

    installAction.call(this, actionName, parameterType, activate);
};

registerClassOption("cssName", (klass, name) => {
    if (!(klass.prototype instanceof Widget)) {
        throw new TypeError("cssName requires a GtkWidget parent");
    }

    if (typeof name !== "string") {
        throw new TypeError("cssName must be a string");
    }

    return (handle) => {
        wrapHandle(handle, GeneratedWidgetClass).setCssName(name);
    };
});

const peek = (type: bigint | AnyClass): WidgetClass => peekTypeClass(type, Widget) as WidgetClass;

/**
 * The class structure for the GtkWidget type, with a static `peek` that hands back the class
 * struct of any widget type so class-level introspection such as `getCssName` works outside a
 * `classInit` hook.
 */
export const WidgetClass: WrapperClass<typeof GeneratedWidgetClass, WidgetClass> & {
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

/**
 * The class structure for the GtkWidget type.
 */
export interface WidgetClass extends GeneratedWidgetClass {}
