import { getHandle, initializeWrapper, isNativeHandleAlive } from "@gtkx/runtime/internal";
import { TabView } from "../adw.js";

/* TODO: When a page leaves its view, libadwaita 1.9 can select the pinned parent of the page although the parent has
 * left the view before. That fails, and the view goes on drawing the page that left, also after it is freed. Select a
 * page of the view. Remove once every libadwaita release that GTKX supports selects one, or GTKX requires Glitter,
 * which does.
 * https://github.com/gtkx-org/gtkx/issues/4249
 */
Object.defineProperty(TabView.prototype, initializeWrapper, {
    value: function (this: TabView): void {
        const receiver = new WeakRef(this);

        this.on("page-detached", (page, position) => {
            const view = receiver.deref();

            if (view && isNativeHandleAlive(getHandle(view)) && view.getSelectedPage() === page) {
                view.setSelectedPage(view.getNthPage(Math.min(position, view.getNPages() - 1)));
            }
        });
    },
});
