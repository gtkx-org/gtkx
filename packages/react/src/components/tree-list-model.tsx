import type * as Gtk from "@gtkx/gi/gtk";
import { isValidElement, type ReactNode, type Ref, useCallback, useInsertionEffect } from "react";
import type { GtkTreeListModelElementProps } from "../prop-types.js";
import type { Props } from "../reconciler/registry.js";
import { useLatestRef } from "../hooks/use-latest-ref.js";
import { useBuildKey } from "./element.js";
import { nameComponent, type NamedComponent } from "./named-component.js";

type TreeListModelProps = GtkTreeListModelElementProps & { ref?: Ref<Gtk.TreeListModel> | undefined };

const createTreeListModelComponent = (Component: NamedComponent<Props>): NamedComponent<TreeListModelProps> => {
    const Tree = ({ createFunc, ...props }: TreeListModelProps): ReactNode => {
        const latest = useLatestRef(createFunc);

        const createModel = useCallback<Gtk.TreeListModelCreateModelFunc>(
            (item) => latest.current?.(item) ?? null,
            [latest],
        );

        useInsertionEffect(
            () => () => {
                latest.current = null;
            },
            [latest],
        );

        return Component({ ...props, createFunc: createModel });
    };

    const TreeListModel = (props: TreeListModelProps): ReactNode => {
        const { model } = props;
        const key = useBuildKey(isValidElement(model) ? [model.type, model.key] : [model]);

        return <Tree key={key} {...props} />;
    };

    return nameComponent(TreeListModel, Component.displayName);
};

export { createTreeListModelComponent };
