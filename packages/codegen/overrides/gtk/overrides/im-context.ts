import { t } from "@gtkx/runtime/internal";
import { IMMulticontext } from "../gtk.js";

type SurroundingMethods = Pick<IMMulticontext, "getSurrounding" | "getSurroundingWithSelection">;

const methods: SurroundingMethods = IMMulticontext.prototype;
const { getSurroundingWithSelection } = methods;

const readKeptText = t.fn("libgtk-4.so.1", "gtk_im_context_get_surrounding_with_selection", () => ({
    args: [
        { type: t.object("borrowed", undefined, "GtkIMContext"), isRequired: true },
        { type: t.string("borrowed"), direction: "out" },
        { type: t.int32, direction: "out" },
        { type: t.int32, direction: "out" },
    ],
    returns: t.boolean,
})) as (context: IMMulticontext) => ReturnType<IMMulticontext["getSurroundingWithSelection"]>;

/* TODO: The input method context of GTK 4.22 for Wayland returns the surrounding text that it goes on using itself,
 * although the caller is meant to free it. Leave the text to that context. Remove once every GTK release that GTKX
 * supports returns a copy, or GTKX requires Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/4229
 */
methods.getSurroundingWithSelection = function (this: IMMulticontext) {
    return this.getContextId() === "wayland" ? readKeptText(this) : getSurroundingWithSelection.call(this);
};

methods.getSurrounding = function (this: IMMulticontext) {
    const [isSet, text, cursorIndex] = this.getSurroundingWithSelection();

    return [isSet, text, cursorIndex];
};
