import type { ListModel } from "@gtkx/gi/gio";
import { ConnectFlags, signalAddEmissionHook, signalLookup, typeCheckValueHolds, typeClassRef } from "@gtkx/gi/gobject";
import {
    connectNativeSignal,
    getHandle,
    initializeWrapper,
    isNativeHandleAlive,
    keepWrapper,
} from "@gtkx/runtime/internal";
import {
    ColumnView,
    FileChooserDialog,
    FileChooserNative,
    FileChooserWidget,
    FileDialog,
    FilterListModel,
    MultiSelection,
    SingleSelection,
    SortListModel,
    Widget,
} from "../gtk.js";
import { keepPastedChoosers } from "./request-owner.js";
import { initializeWindow } from "./window.js";

const LOADING_TIME_MS = 60_000;
const keptLists: Set<ListModel> = new Set();
const wrapping = { isActive: false };

const findFileView = (widget: Widget): ColumnView | null => {
    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        const view = child instanceof ColumnView ? child : findFileView(child);

        if (view !== null) {
            return view;
        }
    }

    return null;
};

const findShownFiles = (chooser: FileChooserWidget): FilterListModel | null => {
    const selection = findFileView(chooser)?.getModel();
    const isSelection = selection instanceof SingleSelection || selection instanceof MultiSelection;
    const sorted = isSelection ? selection.getModel() : null;
    const files = sorted instanceof SortListModel ? sorted.getModel() : null;

    return files instanceof FilterListModel ? files : null;
};

const isShowingFolder = (chooser: FileChooserWidget): boolean =>
    !chooser.searchMode && chooser.getCurrentFolder() !== null;

const keepWhileLoading = (list: ListModel): void => {
    keptLists.add(list);
    setTimeout(() => keptLists.delete(list), LOADING_TIME_MS).unref();
};

/* TODO: A file chooser or file dialog can be closed, or show another folder, while it still loads its files. Keep each
 * list of recent or found files for a minute after the chooser last showed it, so that the list can finish loading. The
 * list of a folder has to go with its chooser, which stays connected to it. The chooser inside a file dialog gets its
 * wrapper when it appears. Remove once GTKX requires Glitter, or a GTK release that lets a chooser go at any time.
 * https://github.com/gtkx-org/gtkx/issues/4208
 */
const keepShownLists = (chooser: FileChooserWidget, files: FilterListModel): void => {
    const receiver = new WeakRef(chooser);
    let shown: ListModel | null = null;

    const follow = (): void => {
        if (shown !== null) {
            keepWhileLoading(shown);
        }

        const current = receiver.deref();

        shown =
            current === undefined || isShowingFolder(current) ? null : (findShownFiles(current)?.getModel() ?? null);
    };

    keepWrapper(chooser);
    follow();
    connectNativeSignal(files, "notify::model", follow, ConnectFlags.DEFAULT);
};

const wrapShownChoosers = (): void => {
    if (wrapping.isActive) {
        return;
    }

    wrapping.isActive = true;
    typeClassRef(Widget);

    signalAddEmissionHook(signalLookup("map", Widget), 0, (_hint, [shown]) => {
        if (shown !== undefined && typeCheckValueHolds(shown, FileChooserWidget)) {
            shown.getObject();
        }

        return true;
    });
};

/* TODO: GTK 4.22 leaves a file chooser connected to its list of files after it is destroyed, so a list that JavaScript
 * still references goes on following the folder on the chooser's behalf. Empty the list when the chooser is destroyed.
 * Remove once a GTK release disconnects the chooser and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/2461
 */
Object.defineProperty(FileChooserWidget.prototype, initializeWrapper, {
    value: function (this: FileChooserWidget): void {
        keepPastedChoosers();
        const files = findShownFiles(this);

        if (files === null) {
            return;
        }

        keepShownLists(this, files);

        connectNativeSignal(
            this,
            "destroy",
            () => {
                if (isNativeHandleAlive(getHandle(files))) {
                    files.setModel(null);
                }
            },
            ConnectFlags.DEFAULT,
        );
    },
});

Object.defineProperty(FileChooserDialog.prototype, initializeWrapper, {
    value: function (this: FileChooserDialog): void {
        initializeWindow.call(this);
        this.getContentArea().getFirstChild();
    },
});

for (const { prototype } of [FileChooserNative, FileDialog]) {
    Object.defineProperty(prototype, initializeWrapper, { value: wrapShownChoosers });
}
