import type * as Gdk from "@gtkx/gi/gdk";
import type * as Gtk from "@gtkx/gi/gtk";

type Following = {
    surface: Gdk.Surface | null;
    isFollowing: boolean;
    isReported: boolean;
    onChanged: (isFollowing: boolean) => void;
};

function reportFollowing(follower: Following): void {
    const { isFollowing, isReported, onChanged } = follower;

    if (isFollowing !== isReported) {
        follower.isReported = isFollowing;
        onChanged(isFollowing);
    }
}

function reportAfterPaint(follower: Following, widget: Gtk.Widget): void {
    if (follower.isFollowing !== follower.isReported) {
        widget.getFrameClock()?.once("after-paint", () => {
            if (follower.surface !== null) {
                reportFollowing(follower);
            }
        });
    }
}

export { type Following, reportAfterPaint, reportFollowing };
