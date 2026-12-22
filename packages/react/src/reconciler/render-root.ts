import type * as GObject from "@gtkx/gi/gobject";
import type * as Gtk from "@gtkx/gi/gtk";
import type { RootElement } from "./root-element.js";
import { type ElementNode, isUncommitted, type SignalTarget } from "./node.js";
import { applyMutation, disconnectAllHandlers } from "./signals.js";

/** What a tree is rendered into: any GObject, or the {@link RootElement} marker to render at the top level. */
type Container = RootElement | GObject.Object;

/** The container React knows a render root by, which sets the root apart from a portal into the same container. */
class RenderRoot {
    readonly container: Container;
    /** The windows that the renders of this root have created since React last committed it. */
    readonly uncommittedWindows: Map<ElementNode, Gtk.Window> = new Map();

    constructor(container: Container) {
        this.container = container;
    }
}

const rendering: { root: RenderRoot | null } = { root: null };

/**
 * Destroys a removed window once the commit has removed its content, so that content leaves a realized window:
 * libadwaita renders the thumbnail of a closing tab page with the window's renderer, which a destroyed window no
 * longer has. GTK keeps a window until it is destroyed, so this is how a window leaves the tree; hiding it, as an
 * `Activity` boundary does, keeps it. The window's handlers, held by `target`, are disconnected afterwards, so its own
 * `onUnmap` and `onUnrealize` run.
 */
const destroyWindow = (window: Gtk.Window, target: SignalTarget): void => {
    queueMicrotask(() => {
        applyMutation(() => {
            window.destroy();
        });
        disconnectAllHandlers(target);
    });
};

/**
 * Destroys the windows of the renders of `root` that React discarded, for which React makes no host call. Call it only
 * when no render of `root` is in progress or waits to be committed.
 */
const destroyDiscardedWindows = (root: RenderRoot): void => {
    for (const [node, window] of root.uncommittedWindows) {
        if (isUncommitted(node)) {
            destroyWindow(window, node);
        }
    }

    root.uncommittedWindows.clear();
};

/** Records that React starts to render `root`, which discards the renders of it that it has not committed. */
const startRender = (root: RenderRoot): void => {
    destroyDiscardedWindows(root);
    rendering.root = root;
};

/** Records that the render in progress created `window` for `node`. */
const trackWindow = (node: ElementNode, window: Gtk.Window): void => {
    rendering.root?.uncommittedWindows.set(node, window);
};

export { type Container, destroyDiscardedWindows, destroyWindow, RenderRoot, startRender, trackWindow };
