import { Picture } from "@gtkx/gi/gtk";
import { TYPE_INVALID, typeFromName } from "@gtkx/runtime";
import { deferFinalization, getHandle, getObjectProperty, initializeWrapper } from "@gtkx/runtime/internal";
import { TabPage } from "../adw.js";

/* TODO: libadwaita 1.9 leaves the live image of a page on its tab thumbnail following the page after the page is gone,
 * when the container of the page's content goes and whenever the image is drawn. Keep the page as long as JavaScript
 * keeps its container or its image. Remove once a libadwaita release that GTKX requires stops the image with its page.
 * https://github.com/gtkx-org/gtkx/issues/4158
 */
Object.defineProperty(TabPage.prototype, initializeWrapper, {
    value: function (this: TabPage): void {
        const container = this.getChild().getParent();

        if (container !== null) {
            deferFinalization(getHandle(this), getHandle(container));
        }
    },
});

Object.defineProperty(Picture.prototype, initializeWrapper, {
    value: function (this: Picture): void {
        const type = typeFromName("AdwTabThumbnail");
        const thumbnail = type === TYPE_INVALID ? null : this.getAncestor(type);

        if (thumbnail === null) {
            return;
        }

        const page = getObjectProperty(thumbnail, "page");
        const image = this.getPaintable();

        if (page instanceof TabPage && image !== null) {
            deferFinalization(getHandle(page), getHandle(image));
        }
    },
});
