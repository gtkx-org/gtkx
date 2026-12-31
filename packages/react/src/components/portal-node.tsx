import * as Adw from "@gtkx/gi/adw";
import { type ReactNode, type RefCallback, useCallback, useState, useSyncExternalStore } from "react";
import { ParentWindowContext, useRootWindow } from "../hooks/use-parent-window.js";
import { createPortal } from "../reconciler/root.js";
import { DialogBaseContext } from "./dialog-base.js";
import { createElementComponent } from "./element.js";

/** A movable place for elements, which {@link usePortalNode} creates. */
type PortalNode = {
    /** The widget that GTKX moves with the elements inside it, and the places that can show it. */
    readonly [portalPlace]: PortalPlace;
};

type PortalPlace = {
    host: Adw.Bin;
    outlets: readonly Adw.Bin[];
    listeners: Set<() => void>;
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

const portalPlace: unique symbol = Symbol("portal place");
const Outlet = createElementComponent<{ ref: RefCallback<Adw.Bin> }>("AdwBin", Adw.Bin);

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

const setOutlets = (place: PortalPlace, outlets: readonly Adw.Bin[]): void => {
    place.outlets = outlets;
    const outlet = outlets.at(-1);

    if (outlet !== undefined) {
        moveHost(place.host, outlet);
    }

    for (const listener of place.listeners) {
        listener();
    }
};

const useOutlet = (place: PortalPlace): Adw.Bin | null => {
    const subscribe = useCallback(
        (listener: () => void) => {
            place.listeners.add(listener);

            return () => {
                place.listeners.delete(listener);
            };
        },
        [place],
    );

    return useSyncExternalStore(subscribe, () => place.outlets.at(-1) ?? null);
};

/**
 * Creates a node that moves elements from one parent to another without mounting them again: {@link InPortal} renders
 * them into it, and {@link OutPortal} shows it. The node stays the same for the lifetime of the component.
 */
const usePortalNode = (): PortalNode => {
    const [node] = useState((): PortalNode => ({
        [portalPlace]: { host: new Adw.Bin(), outlets: [], listeners: new Set() },
    }));

    return node;
};

/**
 * Renders its children into `node`. They keep their widgets and React state for as long as the `InPortal` is mounted,
 * wherever an {@link OutPortal} shows them, and also while none does.
 *
 * As with {@link createPortal}, contexts, error boundaries and Suspense boundaries reach the children from around the
 * `InPortal`, not from around the `OutPortal`.
 *
 * Dialogs among the children, and {@link useParentWindow}, use the window of the `OutPortal` that shows the children.
 * While no `OutPortal` shows them, `useParentWindow` returns `null` and their dialogs stay closed, and open once one
 * does.
 */
const InPortal = ({ node, children }: InPortalProps): ReactNode => {
    const place = node[portalPlace];
    const window = useRootWindow(useOutlet(place));

    return createPortal(
        <DialogBaseContext value={null}>
            <ParentWindowContext value={window}>{children}</ParentWindowContext>
        </DialogBaseContext>,
        place.host,
    );
};

/**
 * Shows the children of the {@link InPortal} that has the same `node`, and moves their widgets here from the `OutPortal`
 * that showed them before.
 *
 * The widgets have one place at a time: of several `OutPortal`s with the same `node`, the one that mounted last, or that
 * an `Activity` revealed last, shows them. Once that one unmounts or an `Activity` hides it, the last of the others
 * shows them. Moving a widget takes the keyboard focus out of it, as GTK does whenever a widget changes parents.
 */
const OutPortal = ({ node }: OutPortalProps): ReactNode => {
    const place = node[portalPlace];

    const show = useCallback(
        (outlet: Adw.Bin) => {
            setOutlets(place, [...place.outlets, outlet]);

            return () => {
                setOutlets(
                    place,
                    place.outlets.filter((other) => other !== outlet),
                );
            };
        },
        [place],
    );

    return <Outlet ref={show} />;
};

export { InPortal, type InPortalProps, OutPortal, type OutPortalProps, type PortalNode, usePortalNode };
