import type { ContentProvider } from "@gtkx/gi/gdk";
import type { AnyClass, NativeInstance } from "@gtkx/runtime";
import { keepWrapper } from "@gtkx/runtime/internal";
import { treeCreateRowDragContent as createRowContent, type TreeModel, type TreePath } from "../gtk.js";

type DragSourceLayer = { dragDataGet: (path: TreePath) => ContentProvider | null };

const rowModels: WeakMap<ContentProvider, object> = new WeakMap();

/* TODO: The content that GTK 4.22 creates for a tree row does not keep the model of the row. Keep the model as long as the
 * content. Remove once GTKX requires a GTK release whose row content keeps its model.
 * https://github.com/gtkx-org/gtkx/issues/4146
 */
const keepModel = <T extends ContentProvider | null>(content: T, model: object): T => {
    if (content !== null) {
        keepWrapper(content);
        rowModels.set(content, model);
    }

    return content;
};

/**
 * Creates a content provider for dragging `path` from `treeModel`.
 *
 * @param treeModel a `GtkTreeModel`
 * @param path a row in `treeModel`
 * @returns a new `GdkContentProvider`
 * @deprecated Since 4.10. Use list models instead
 */
const treeCreateRowDragContent = (treeModel: NativeInstance<TreeModel>, path: TreePath): ContentProvider =>
    keepModel(createRowContent(treeModel, path), treeModel);

function extendTreeDragSource<T extends AnyClass<DragSourceLayer>>(layer: T): T {
    const { dragDataGet } = layer.prototype;

    Object.defineProperty(layer.prototype, "dragDataGet", {
        value: function (this: DragSourceLayer, path: TreePath): ContentProvider | null {
            return keepModel(dragDataGet.call(this, path), this);
        },
        writable: true,
        configurable: true,
    });

    return layer;
}

export { extendTreeDragSource, treeCreateRowDragContent };
