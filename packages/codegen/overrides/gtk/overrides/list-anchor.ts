import { FrameClockPhase } from "@gtkx/gi/gdk";
import { initializeWrapper } from "@gtkx/runtime/internal";
import { type Adjustment, checkVersion, ColumnView, GridView, ListScrollFlags, ListView } from "../gtk.js";

type ScrollableView = ColumnView | GridView | ListView;

/** The views that have got their first size and have not been scrolled to a row since. */
const unanchored = new WeakSet<ScrollableView>();

const anchorFirstRow = (view: ScrollableView): void => {
    if (!unanchored.has(view) || view.getVadjustment()?.getValue() !== 0 || (view.getModel()?.getNItems() ?? 0) === 0) {
        return;
    }

    if (view instanceof ColumnView) {
        view.scrollTo(0, null, ListScrollFlags.NONE, null);
    } else {
        view.scrollTo(0, ListScrollFlags.NONE, null);
    }
};

const anchorOnceSized = (view: ScrollableView): void => {
    const receiver = new WeakRef(view);
    let adjustment: Adjustment | null = null;

    const onPageSize = (): void => {
        const sized = receiver.deref();
        const clock = sized?.getFrameClock() ?? null;

        if (sized === undefined || clock === null || adjustment?.getPageSize() === 0) {
            return;
        }

        adjustment?.off("notify::page-size", onPageSize);
        sized.off("notify::vadjustment", follow);
        unanchored.add(sized);
        const onLayout = (): void => {
            clock.off("layout", onLayout);
            anchorFirstRow(sized);
        };
        clock.on("layout", onLayout).requestPhase(FrameClockPhase.LAYOUT);
    };
    const follow = (): void => {
        adjustment?.off("notify::page-size", onPageSize);
        adjustment = receiver.deref()?.getVadjustment() ?? null;
        adjustment?.on("notify::page-size", onPageSize);
    };

    view.on("notify::vadjustment", follow);
    follow();
};

const noteScrolls = <Args extends unknown[]>(prototype: { scrollTo: (...args: Args) => void }): void => {
    const { scrollTo } = prototype;

    prototype.scrollTo = function (this: ScrollableView, ...args): void {
        unanchored.delete(this);
        scrollTo.apply(this, args);
    };
};

/* TODO: A GTK 4.22 view that scrolls to a row before its first allocation, as when its window focuses the row or
 * a sectioned list shows its first header, divides by its empty viewport and anchors the row with a NaN alignment.
 * The view then stays at its start whenever the row moves, while it keeps widgets only around the row, so a re-sort
 * or an insertion above the row leaves it blank. A NaN alignment always places the view at its start, so scrolling
 * to the first row in the layout of the frame that first gives the view a size, while the view is at its start,
 * makes the alignment finite without moving the view, which then follows its top row as on GTK 4.24. A view that has
 * its size also gets a finite alignment from any other scroll, which moves its adjustment only in the next layout, so
 * a view that the app has scrolled by then is left alone. The list inside a column view scrolls as the column view
 * does, which anchors it. Remove once GTKX requires GTK 4.24.
 * https://github.com/gtkx-org/gtkx/issues/1802
 */
if (checkVersion(4, 24, 0) !== null) {
    for (const View of [ColumnView, GridView, ListView]) {
        Object.defineProperty(View.prototype, initializeWrapper, {
            value: function (this: ScrollableView): void {
                if (!(this.getParent() instanceof ColumnView)) {
                    anchorOnceSized(this);
                }
            },
        });
    }

    noteScrolls(ColumnView.prototype);
    noteScrolls(GridView.prototype);
    noteScrolls(ListView.prototype);
}
