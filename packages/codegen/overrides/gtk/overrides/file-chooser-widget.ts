import { ConnectFlags } from "@gtkx/gi/gobject";
import { connectNativeSignal, getHandle, initializeWrapper, isNativeHandleAlive } from "@gtkx/runtime/internal";
import {
    ColumnView,
    FileChooserDialog,
    FileChooserWidget,
    FilterListModel,
    MultiSelection,
    SingleSelection,
    SortListModel,
    type Widget,
} from "../gtk.js";
import { keepPastedChoosers } from "./request-owner.js";
import { initializeWindow } from "./window.js";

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
