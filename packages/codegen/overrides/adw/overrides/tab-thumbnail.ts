import { TYPE_INVALID, typeFromName } from "@gtkx/runtime";
import { connectNativeSignal, getHandle, initializeWrapper, isNativeHandleAlive } from "@gtkx/runtime/internal";
import { ConnectFlags } from "@gtkx/gi/gobject";
import { Picture } from "@gtkx/gi/gtk";

/* TODO: libadwaita 1.9 leaves the live image of a page on the picture of its tab thumbnail after the thumbnail is
 * destroyed, so a picture that JavaScript still references goes on following the page. Take the image off the picture
 * when the thumbnail is destroyed. Remove once a libadwaita release that GTKX requires stops the image with its page.
 */
Object.defineProperty(Picture.prototype, initializeWrapper, {
    value: function (this: Picture): void {
        const type = typeFromName("AdwTabThumbnail");
        const thumbnail = type === TYPE_INVALID ? null : this.getAncestor(type);

        if (thumbnail === null) {
            return;
        }

        connectNativeSignal(
            thumbnail,
            "destroy",
            () => {
                if (isNativeHandleAlive(getHandle(this))) {
                    this.setPaintable(null);
                }
            },
            ConnectFlags.DEFAULT,
        );
    },
});
