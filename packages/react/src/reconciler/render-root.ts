import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import type { RootElement } from "./root-element.js";
import { type ElementNode, isUncommitted, type SignalTarget } from "./node.js";
import { applyMutation, disconnectAllHandlers } from "./signals.js";

/** What a tree is rendered into: any GObject, or the {@link RootElement} marker to render at the top level. */
type Container = RootElement | GObject.Object;

const rendering: { root: RenderRoot | null } = { root: null };

const destroyWindow = (window: Gtk.Window, target: SignalTarget): void => {
    queueMicrotask(() => {
        applyMutation(() => {
            window.destroy();
        });

        disconnectAllHandlers(target);
    });
};

const destroyDiscardedWindows = (root: RenderRoot): void => {
    for (const [node, window] of root.uncommittedWindows) {
        if (isUncommitted(node)) {
            destroyWindow(window, node);
        }
    }

    root.uncommittedWindows.clear();
};

const startRender = (root: RenderRoot): void => {
    destroyDiscardedWindows(root);
    rendering.root = root;
};

const trackWindow = (node: ElementNode, window: Gtk.Window): void => {
    rendering.root?.uncommittedWindows.set(node, window);
};

class RenderRoot {
    readonly container: Container;
    readonly uncommittedWindows: Map<ElementNode, Gtk.Window> = new Map();

    constructor(container: Container) {
        this.container = container;
    }
}

export { type Container, destroyDiscardedWindows, destroyWindow, RenderRoot, startRender, trackWindow };
