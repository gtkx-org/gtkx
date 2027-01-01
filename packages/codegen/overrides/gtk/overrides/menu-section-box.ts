import { getInstanceType, typeName } from "@gtkx/runtime";
import { getHandle, initializeWrapper, isNativeHandleAlive } from "@gtkx/runtime/internal";
import { Box } from "../gtk.js";

const sectionBoxTypes: Map<bigint, boolean> = new Map();

const isSectionBox = (box: Box): boolean =>
    sectionBoxTypes.getOrInsertComputed(getInstanceType(box), (type) => typeName(type) === "GtkMenuSectionBox");

const childBoxes = (box: Box): Box[] => {
    const boxes: Box[] = [];

    for (let child = box.getFirstChild(); child !== null; child = child.getNextSibling()) {
        if (child instanceof Box) {
            boxes.push(child);
        }
    }

    return boxes;
};

const disposeBoxes = (box: Box): void => {
    const children = childBoxes(box);
    box.runDispose();

    for (const child of children) {
        if (isNativeHandleAlive(getHandle(child))) {
            disposeBoxes(child);
        }
    }
};

/* TODO: A box that shows a menu or one of its sections follows its menu model until it is disposed, so one that
 * JavaScript still references goes on adding entries after it left its menu. Dispose it when it leaves, together with
 * the boxes of its sections. Remove once a GTK release stops following the model there and GTKX requires it.
 * https://github.com/gtkx-org/gtkx/issues/4160
 */
Object.defineProperty(Box.prototype, initializeWrapper, {
    value: function (this: Box): void {
        if (!isSectionBox(this)) {
            return;
        }

        const receiver = new WeakRef(this);

        this.on("notify::parent", () => {
            const box = receiver.deref();

            if (box?.getParent() === null) {
                disposeBoxes(box);
            }
        });
    },
});
