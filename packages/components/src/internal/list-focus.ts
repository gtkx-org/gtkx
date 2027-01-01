import * as Gtk from "@gtkx/gi/gtk";
import { findReleasedFocus, getAncestry, getFocusPath, regrabFocus } from "@gtkx/react/internal";
import { afterLayout } from "./layout.js";

type FocusedRow = {
    list: Gtk.ListBase;
    row: Gtk.Widget;
};

type RowTracker = {
    isShownBy: (row: Gtk.Widget) => boolean;
    isRemoved: (row: Gtk.Widget) => boolean;
    releaseCell: (row: Gtk.Widget, focus: Gtk.Widget) => void;
    getPosition: () => number;
};

type RowKeeper = {
    trackRow: (row: Gtk.Widget) => RowTracker | undefined;
    restoreRows?: () => void;
};

type ListFocus = {
    root: Gtk.Root;
    focus: Gtk.Widget;
    holder: Gtk.Widget;
    rows: Map<Gtk.ListBase, Gtk.Widget>;
    trackers: Map<Gtk.ListBase, RowTracker | undefined>;
};

type WaitingRow = {
    focus: Gtk.Widget;
    holder: Gtk.Widget;
    tracker: RowTracker | undefined;
};

const keptFocuses: Set<ListFocus> = new Set();
const waitingRows: WeakMap<Gtk.ListBase, WaitingRow> = new WeakMap();
let isKeepingFocus = false;

const isKeepingListFocus = (): boolean => isKeepingFocus;

function findFocusedRows(path: readonly Gtk.Widget[]): FocusedRow[] {
    return path.flatMap((list, index) => {
        const row = path[index - 1];

        return row !== undefined && list instanceof Gtk.ListBase ? [{ list, row }] : [];
    });
}

function findWaitingRow(list: Gtk.ListBase): WaitingRow | null {
    const waiting = waitingRows.get(list);

    return waiting !== undefined && list.getRoot()?.getFocus() === findReleasedFocus(waiting.holder) ? waiting : null;
}

const isKept = (focus: Gtk.Widget): boolean => keptFocuses.values().some((entry) => entry.focus === focus);
const isHolder = (list: Gtk.ListBase): boolean => keptFocuses.values().some(({ holder }) => holder === list);
const isWaitingForRow = (list: Gtk.ListBase): boolean => isHolder(list) || findWaitingRow(list) !== null;

function findTracker({ list, row }: FocusedRow, keeper?: RowKeeper): RowTracker | undefined {
    const waiting = findWaitingRow(list);

    return waiting === null ? keeper?.trackRow(row) : waiting.tracker;
}

function findListFocus(toplevel: Gtk.Widget, keeper?: RowKeeper): ListFocus | null {
    const root = toplevel.getRoot();
    const path = root === null ? [] : getFocusPath(root);
    const [focus] = path;

    if (root === null || focus === undefined || isKept(focus)) {
        return null;
    }

    const focused = findFocusedRows(path);
    const rows = new Map(focused.map(({ list, row }) => [list, row]));
    const trackers = new Map(focused.map((entry) => [entry.list, findTracker(entry, keeper)]));

    return focused.length === 0 ? null : { root, focus, holder: focus, rows, trackers };
}

function findFocusedRow(view: Gtk.Widget): Gtk.Widget | null {
    let list: Gtk.Widget = view;
    let row = view.getFocusChild();

    while (row !== null && !(list instanceof Gtk.ListBase)) {
        list = row;
        row = row.getFocusChild();
    }

    return row instanceof Gtk.Popover ? null : row;
}

function findScrollingViewports(list: Gtk.Widget): Gtk.Viewport[] {
    const viewports: Gtk.Viewport[] = [];

    for (let widget = list.getParent(); widget !== null; widget = widget.getParent()) {
        if (widget instanceof Gtk.Viewport && widget.getScrollToFocus()) {
            viewports.push(widget);
        }
    }

    return viewports;
}

function movingFocus(list: Gtk.ListBase, move: () => void): void {
    const viewports = findScrollingViewports(list);
    isKeepingFocus = true;

    for (const viewport of viewports) {
        viewport.setScrollToFocus(false);
    }

    try {
        move();
    } finally {
        isKeepingFocus = false;

        for (const viewport of viewports) {
            viewport.setScrollToFocus(true);
        }
    }
}

function focusPosition(list: Gtk.ListBase, position: number): void {
    if (position !== -1 && (list instanceof Gtk.ListView || list instanceof Gtk.GridView)) {
        const scroll = new Gtk.ScrollInfo();
        scroll.setEnableHorizontal(false);
        scroll.setEnableVertical(false);
        list.scrollTo(position, Gtk.ListScrollFlags.FOCUS, scroll);
    }

    list.grabFocus();
}

function enterRow(list: Gtk.ListBase): boolean {
    const waiting = findWaitingRow(list);
    waitingRows.delete(list);

    if (waiting === null) {
        return false;
    }

    const { focus, tracker } = waiting;
    const row = findFocusedRows(getAncestry(focus)).find((entry) => entry.list === list)?.row;

    movingFocus(list, () => {
        if (row !== undefined && tracker?.isShownBy(row) !== false) {
            list.getRoot()?.setFocus(null);
            regrabFocus(focus);
        } else {
            focusPosition(list, tracker?.getPosition() ?? -1);
        }
    });

    return true;
}

function enterRowOnLayout(list: Gtk.ListBase, waiting: WaitingRow): void {
    const keys = new Gtk.EventControllerKey({ propagationPhase: Gtk.PropagationPhase.CAPTURE });
    waitingRows.set(list, waiting);

    keys.connect("key-pressed", () => {
        enterRow(list);

        return false;
    });

    list.addController(keys);

    afterLayout(list, () => {
        list.removeController(keys);

        if (enterRow(list)) {
            list.getVadjustment()?.emit("value-changed");
        }
    });
}

function focusList(root: Gtk.Root, list: Gtk.ListBase): void {
    movingFocus(list, () => {
        Gtk.Root.prototype.setFocus.call(root, list);
    });
}

function findKeptFocus({ root, holder }: ListFocus): Gtk.Widget | null {
    const focus = root.getFocus();

    return focus === holder || focus === findReleasedFocus(holder) ? focus : null;
}

function leaveRemovedRow(entry: ListFocus): void {
    const { root, rows, trackers } = entry;
    const focus = findKeptFocus(entry);

    const removed = findFocusedRows(focus === null ? [] : getAncestry(focus)).find(
        ({ list, row }) => trackers.get(list)?.isRemoved(row) === true,
    );

    if (focus === null || removed === undefined) {
        return;
    }

    const { list, row } = removed;
    rows.delete(list);
    trackers.get(list)?.releaseCell(row, focus);

    if (focus.getRoot() === null) {
        list.setFocusChild(null);
    } else {
        entry.holder = list;
        focusList(root, list);
    }
}

function leaveRemovedRows(): void {
    for (const entry of keptFocuses) {
        leaveRemovedRow(entry);
    }
}

function replaceFocus({ root, focus, trackers }: ListFocus): void {
    const list = trackers.keys().find((candidate) => candidate.getRoot() !== null);

    if (list === undefined) {
        return;
    }

    const tracker = trackers.get(list);
    const position = tracker?.getPosition() ?? -1;

    if (position === -1) {
        movingFocus(list, () => list.grabFocus());
    } else {
        focusList(root, list);
    }

    if (tracker !== undefined) {
        enterRowOnLayout(list, { focus, holder: root.getFocus() ?? list, tracker });
    }
}

function isLost({ focus, trackers }: ListFocus): boolean {
    return (
        focus.getRoot() === null ||
        findFocusedRows(getAncestry(focus)).some(({ list, row }) => trackers.get(list)?.isShownBy(row) === false)
    );
}

function restoreFocus(entry: ListFocus): void {
    const { focus, holder, rows, trackers } = entry;

    if (findKeptFocus(entry) === null) {
        return;
    }

    if (holder !== focus || isLost(entry)) {
        replaceFocus(entry);

        return;
    }

    for (const { list, row } of findFocusedRows(getAncestry(focus))) {
        if (rows.get(list) !== row) {
            regrabFocus(focus);
            enterRowOnLayout(list, { focus, holder: focus, tracker: trackers.get(list) });
        }
    }
}

function keepingListFocus(change: () => void, keeper?: RowKeeper): void {
    const focused = Gtk.Window.listToplevels()
        .map((toplevel) => findListFocus(toplevel, keeper))
        .filter((entry) => entry !== null);

    for (const entry of focused) {
        keptFocuses.add(entry);
    }

    try {
        change();

        if (focused.some(isLost)) {
            keeper?.restoreRows?.();
        }
    } finally {
        for (const entry of focused) {
            keptFocuses.delete(entry);
            restoreFocus(entry);
        }
    }
}

function leaveUnfocusableRows(): void {
    for (const toplevel of Gtk.Window.listToplevels()) {
        const focus = toplevel.getRoot()?.getFocus() ?? null;

        if (focus?.getParent() instanceof Gtk.ListBase && !focus.getFocusable()) {
            focus.grabFocus();
        }
    }
}

export {
    findFocusedRow,
    isKeepingListFocus,
    isWaitingForRow,
    keepingListFocus,
    leaveRemovedRows,
    leaveUnfocusableRows,
    type RowKeeper,
    type RowTracker,
};
