import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { useSignal } from "@gtkx/react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { EdgeReachedProps, ViewableItemsProps } from "../types.js";
import type { ItemView } from "./item-view.js";
import { findRowPosition } from "../item-factory.js";
import { type CollectionState, idsFrom } from "./collection.js";
import { findList, isSectionHeader } from "./first-header.js";
import { findRowPlace, getEnd, isCountedFromRight, isOnScreen, TOLERANCE } from "./scrolling.js";

type Edge = "start" | "end";

type ObserverProps = {
    view: ItemView | null;
    state: CollectionState;
};

type LayoutAction = (list: Gtk.ListBase, adjustment: Gtk.Adjustment) => void;

type ViewableItemsReporterProps = ObserverProps & {
    onChanged: (ids: string[]) => void;
};

type EdgeReporterProps = ObserverProps & {
    edge: Edge;
    /** How near the edge counts as reached, in lengths of the viewport. */
    threshold: number | undefined;
    onReached: () => void;
};

/** The way along the children of a list from one of its ends: `getInward` leads to the other end. */
type Walk = {
    getOutermost: (list: Gtk.ListBase) => Gtk.Widget | null;
    getInward: (child: Gtk.Widget) => Gtk.Widget | null;
    getOutward: (child: Gtk.Widget) => Gtk.Widget | null;
};

/** The first and the last child of a list that were on screen in the last frame. */
type ScreenEnds = { first: Gtk.Widget | null; last: Gtk.Widget | null };

type ViewabilityReportersProps = ObserverProps & EdgeReachedProps & ViewableItemsProps;

const DEFAULT_THRESHOLD = 2;

const fromStart: Walk = {
    getOutermost: (list) => list.getFirstChild(),
    getInward: (child) => child.getNextSibling(),
    getOutward: (child) => child.getPrevSibling(),
};

const fromEnd: Walk = {
    getOutermost: (list) => list.getLastChild(),
    getInward: (child) => child.getPrevSibling(),
    getOutward: (child) => child.getNextSibling(),
};

/** Whether a row or a section header of the list is on screen. The rubberband of a selection is a child of it too. */
const isChildOnScreen = (child: Gtk.Widget, list: Gtk.ListBase, adjustment: Gtk.Adjustment): boolean =>
    isOnScreen(findRowPlace(child, list, list.getOrientation()), adjustment) && child.getCssName() !== "rubberband";

function findOutermost(
    { getInward, getOutward }: Walk,
    start: Gtk.Widget | null,
    isShown: (child: Gtk.Widget) => boolean,
): Gtk.Widget | null {
    let outermost = start;

    while (outermost !== null && !isShown(outermost)) {
        outermost = getInward(outermost);
    }

    for (let child = outermost; child !== null && isShown(child); child = getOutward(child)) {
        outermost = child;
    }

    return outermost;
}

/**
 * Finds the first and the last child of the list on screen. GTK keeps many rows around those, so the search starts at
 * the ones of the last frame, which are near them unless the view has jumped.
 */
function findScreenEnds(list: Gtk.ListBase, adjustment: Gtk.Adjustment, previous: ScreenEnds): ScreenEnds {
    const isShown = (child: Gtk.Widget): boolean => isChildOnScreen(child, list, adjustment);
    const find = (walk: Walk, start: Gtk.Widget | null): Gtk.Widget | null =>
        findOutermost(walk, start, isShown) ?? findOutermost(walk, walk.getOutermost(list), isShown);

    return { first: find(fromStart, previous.first), last: find(fromEnd, previous.last) };
}

/**
 * Finds the position of the outermost row from the child of the list on. A row without content does not tell its
 * position, but the next one that does tells it, since the rows on screen follow one another.
 */
function findOutermostPosition({ getInward }: Walk, start: Gtk.Widget | null, step: 1 | -1): number | null {
    let empty = 0;

    for (let child = start; child !== null; child = getInward(child)) {
        const position = findRowPosition(child);

        if (position !== null) {
            return position - step * empty;
        }

        empty += isSectionHeader(child) ? 0 : 1;
    }

    return null;
}

/** Returns the ids of the items whose rows are on screen. */
function getViewableIds(state: CollectionState, { first, last }: ScreenEnds): string[] {
    const start = findOutermostPosition(fromStart, first, 1);
    const end = findOutermostPosition(fromEnd, last, -1);

    return start === null || end === null ? [] : idsFrom(state, start, end - start + 1);
}

/** Returns how far the viewport is from an edge of the items, in pixels. */
function getDistance(edge: Edge, list: Gtk.ListBase, adjustment: Gtk.Adjustment): number {
    const isMirrored =
        list.getOrientation() === Gtk.Orientation.HORIZONTAL && list.getDirection() === Gtk.TextDirection.RTL;
    const firstEdge: Edge = isMirrored && !isCountedFromRight() ? "end" : "start";
    const value = adjustment.getValue();

    return edge === firstEdge ? value : getEnd(adjustment) - value;
}

/**
 * Runs `action` at the end of each frame that lays out the window of a view, with the list that holds the view's rows
 * and the adjustment it scrolls by. GTK first lays out the new rows of a frame without their content, so only the end
 * of the frame tells which rows it shows. Once rows arrive or leave, `action` waits until GTK has laid them out.
 */
function useFrameLayout({ view, state }: ObserverProps, action: LayoutAction): void {
    const list = view instanceof Gtk.ColumnView ? findList(view) : view;
    const [clock, setClock] = useState<Gdk.FrameClock | null>(null);
    const isLaidOut = useRef(false);

    useSignal(list, "realize", () => setClock(list?.getFrameClock() ?? null), { isImmediate: true });
    useSignal(list, "unrealize", () => setClock(null));
    useSignal(state.model, "items-changed", () => {
        isLaidOut.current = false;
    });
    useSignal(clock, "layout", () => {
        isLaidOut.current = true;
    });
    useSignal(clock, "after-paint", () => {
        if (!isLaidOut.current || list?.getMapped() !== true) {
            return;
        }

        const isVertical = list.getOrientation() === Gtk.Orientation.VERTICAL;
        const adjustment = isVertical ? list.getVadjustment() : list.getHadjustment();
        isLaidOut.current = false;

        if (adjustment !== null) {
            action(list, adjustment);
        }
    });
    useLayoutEffect(() => {
        clock?.requestPhase(Gdk.FrameClockPhase.LAYOUT);
    }, [clock]);
}

/** Reports the ids of the items on screen each time they change. */
function ViewableItemsReporter({ onChanged, ...observed }: ViewableItemsReporterProps): ReactNode {
    const ends = useRef<ScreenEnds>({ first: null, last: null });
    const reported = useRef<string[]>([]);

    useFrameLayout(observed, (list, adjustment) => {
        ends.current = findScreenEnds(list, adjustment, ends.current);
        const ids = getViewableIds(observed.state, ends.current);
        const previous = reported.current;

        if (ids.length !== previous.length || ids.some((id, index) => id !== previous[index])) {
            reported.current = ids;
            onChanged([...ids]);
        }
    });

    return null;
}

/**
 * Reports that the view is near an edge of its items: once when it gets there, and again each time items have arrived
 * or left while it is still there.
 */
function EdgeReporter({ edge, threshold = DEFAULT_THRESHOLD, onReached, ...observed }: EdgeReporterProps): ReactNode {
    const { model } = observed.state;
    const isReported = useRef(false);

    useSignal(model, "items-changed", () => {
        isReported.current = false;
    });
    useFrameLayout(observed, (list, adjustment) => {
        const pageSize = adjustment.getPageSize();

        if (pageSize === 0 || model.getNItems() === 0) {
            return;
        }

        const isNear = getDistance(edge, list, adjustment) <= Math.max(threshold * pageSize, TOLERANCE);
        const isDue = isNear && !isReported.current;
        isReported.current = isNear;

        if (isDue) {
            onReached();
        }
    });

    return null;
}

/** Renders what follows the frames of a view for the handlers that it was given, and nothing for a view without any. */
function ViewabilityReporters(props: ViewabilityReportersProps): ReactNode {
    const { view, state, onViewableItemsChanged, onEndReached, onStartReached } = props;

    return (
        <>
            {onViewableItemsChanged == null ? null : (
                <ViewableItemsReporter view={view} state={state} onChanged={onViewableItemsChanged} />
            )}
            {onEndReached == null ? null : (
                <EdgeReporter
                    view={view}
                    state={state}
                    edge="end"
                    threshold={props.onEndReachedThreshold}
                    onReached={onEndReached}
                />
            )}
            {onStartReached == null ? null : (
                <EdgeReporter
                    view={view}
                    state={state}
                    edge="start"
                    threshold={props.onStartReachedThreshold}
                    onReached={onStartReached}
                />
            )}
        </>
    );
}

export { ViewabilityReporters };
