import * as Adw from "@gtkx/gi/adw";
import { type ReactNode, type Ref, useCallback, useState } from "react";
import { createPortal } from "../reconciler/root.js";
import { createElementComponent } from "./element.js";

const portalHost: unique symbol = Symbol("portal host");

/** A movable place for elements, which {@link usePortalNode} creates. */
type PortalNode = {
    /** The widget that GTKX moves with the elements inside it. */
    readonly [portalHost]: Adw.Bin;
};

/** Props of {@link InPortal}. */
type InPortalProps = {
    /** The node that holds the children. */
    node: PortalNode;
    /** The elements to keep mounted. A node shows one widget, so wrap several in a container such as `GtkBox`. */
    children?: ReactNode;
};

/** Props of {@link OutPortal}. */
type OutPortalProps = {
    /** The node whose elements to show. */
    node: PortalNode;
};

const Outlet = createElementComponent<{ ref: Ref<Adw.Bin> }>("AdwBin", Adw.Bin);

const moveHost = (host: Adw.Bin, outlet: Adw.Bin): void => {
    const previous = host.getParent();

    if (previous === outlet) {
        return;
    }

    if (previous instanceof Adw.Bin) {
        previous.setChild(null);
    }

    outlet.setChild(host);
};

/**
 * Creates a node that carries elements from one parent to another without mounting them again: {@link InPortal} renders
 * them into it, and {@link OutPortal} shows it. The node stays the same for the lifetime of the component.
 */
const usePortalNode = (): PortalNode => {
    const [node] = useState((): PortalNode => ({ [portalHost]: new Adw.Bin() }));

    return node;
};

/**
 * Renders its children into `node`. They keep their widgets and React state for as long as the `InPortal` is mounted,
 * wherever an {@link OutPortal} shows them, and also while none does.
 *
 * As with {@link createPortal}, contexts, error boundaries and Suspense boundaries reach the children from around the
 * `InPortal`, not from around the `OutPortal`.
 */
const InPortal = ({ node, children }: InPortalProps): ReactNode => createPortal(children, node[portalHost]);

/**
 * Shows the children of the {@link InPortal} that has the same `node`, and moves their widgets here from the `OutPortal`
 * that showed them before.
 *
 * The widgets have one place at a time: of several `OutPortal`s with the same `node`, the one that mounted last, or that
 * an `Activity` revealed last, shows them. Moving a widget takes the keyboard focus out of it, as GTK does whenever a
 * widget changes parents.
 */
const OutPortal = ({ node }: OutPortalProps): ReactNode => {
    const host = node[portalHost];
    const show = useCallback(
        (outlet: Adw.Bin | null) => {
            if (outlet !== null) {
                moveHost(host, outlet);
            }
        },
        [host],
    );

    return <Outlet ref={show} />;
};

export { InPortal, type InPortalProps, OutPortal, type OutPortalProps, type PortalNode, usePortalNode };
