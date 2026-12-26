import type { InspectionConfig } from "@gtkx/react/internal";
import type * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";

type HostInstance = Parameters<InspectionConfig["getWidgetsForInstance"]>[0];

type DevToolsAgent = {
    addListener(event: "showNativeHighlight", listener: (instances: HostInstance[]) => void): void;
    addListener(event: "drawTraceUpdates", listener: (updates: { node: HostInstance; color: string }[]) => void): void;
    addListener(
        event:
            | "hideNativeHighlight"
            | "disableTraceUpdates"
            | "startInspectingNative"
            | "stopInspectingNative"
            | "shutdown",
        listener: () => void,
    ): void;
    getIDForHostInstance(instance: HostInstance): object | null;
    selectNode(instance: HostInstance): void;
    stopInspectingNative(isSelected: boolean): void;
};

type DevToolsHook = {
    reactDevtoolsAgent?: DevToolsAgent | null;
    renderers: Map<number, { rendererPackageName: string; rendererConfig?: InspectionConfig }>;
    on(event: "renderer", listener: () => void): void;
    on(event: "react-devtools", listener: (agent: DevToolsAgent) => void): void;
};

type Outline = {
    cssClass: string;
    color: string;
    priority: number;
};

/** The outlined widgets, each with the function that removes its outline. */
type OutlinedWidgets = Map<Gtk.Widget, () => void>;

const RENDERER_PACKAGE_NAME = "@gtkx/react";
const HIGHLIGHT: Outline = {
    cssClass: "gtkx-devtools-highlight",
    color: "rgb(224, 27, 196)",
    priority: Gtk.STYLE_PROVIDER_PRIORITY_USER + 2,
};

const highlighted: OutlinedWidgets = new Map();
const updated: OutlinedWidgets = new Map();
const pickers: Map<Gtk.Widget, Gtk.GestureClick> = new Map();
const outlineStyles: Map<string, { display: Gdk.Display; provider: Gtk.CssProvider }> = new Map();

const inspectionConfig = (hook: DevToolsHook): InspectionConfig => {
    const config = hook.renderers
        .values()
        .find((renderer) => renderer.rendererPackageName === RENDERER_PACKAGE_NAME)?.rendererConfig;

    if (config === undefined) {
        throw new Error("React DevTools asked about widgets before @gtkx/react registered with it");
    }

    return config;
};

/** The outline of a widget that rendered, in the color that React DevTools picks by how often it did. */
const updateOutline = (color: string): Outline => ({
    cssClass: `gtkx-devtools-update-${color.slice(1)}`,
    color,
    priority: Gtk.STYLE_PROVIDER_PRIORITY_USER + 1,
});

const clearOutlines = (outlined: OutlinedWidgets): void => {
    for (const clear of outlined.values()) {
        clear();
    }
};

const addOutlineStyle = (display: Gdk.Display, { cssClass, color, priority }: Outline): void => {
    if (outlineStyles.has(cssClass)) {
        return;
    }

    const provider = new Gtk.CssProvider();
    provider.loadFromString(`.${cssClass} { outline: 2px solid ${color}; outline-offset: -2px; }`);
    Gtk.StyleContext.addProviderForDisplay(display, provider, priority);
    outlineStyles.set(cssClass, { display, provider });
};

const removeOutlineStyles = (): void => {
    for (const { display, provider } of outlineStyles.values()) {
        Gtk.StyleContext.removeProviderForDisplay(display, provider);
    }

    outlineStyles.clear();
};

const outlineInstances = (
    hook: DevToolsHook,
    outlined: OutlinedWidgets,
    instances: HostInstance[],
    outline: Outline,
): void => {
    for (const widget of instances.flatMap(inspectionConfig(hook).getWidgetsForInstance)) {
        if (!outlined.has(widget)) {
            addOutlineStyle(widget.getDisplay(), outline);
            widget.addCssClass(outline.cssClass);
            const clear = (): void => {
                widget.disconnect(handlerId);
                widget.removeCssClass(outline.cssClass);
                outlined.delete(widget);
            };
            const handlerId = widget.connect("unmap", clear);
            outlined.set(widget, clear);
        }
    }
};

const descendants = function* (widget: Gtk.Widget): Generator<Gtk.Widget> {
    yield widget;

    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        yield* descendants(child);
    }
};

const isEventLimit = (widget: Gtk.Widget): boolean => widget instanceof Gtk.Native || widget.getLimitEvents();

const eventLimits = (): Gtk.Widget[] => {
    const toplevels = Gtk.Window.getToplevels();
    const limits: Gtk.Widget[] = [];

    for (let position = 0; position < toplevels.getNItems(); position += 1) {
        const window = toplevels.getItem(position);

        if (window instanceof Gtk.Window) {
            limits.push(...descendants(window).filter(isEventLimit));
        }
    }

    return limits;
};

const stopPicking = (): void => {
    for (const [limit, gesture] of pickers) {
        limit.removeController(gesture);
    }

    pickers.clear();
};

const select = (hook: DevToolsHook, agent: DevToolsAgent, picked: Gtk.Widget | null): boolean => {
    for (let widget = picked; widget !== null; widget = widget.getParent()) {
        const instance = inspectionConfig(hook).getInstanceForObject(widget);

        if (instance !== null && agent.getIDForHostInstance(instance) !== null) {
            agent.selectNode(instance);

            return true;
        }
    }

    return false;
};

const startPicking = (hook: DevToolsHook, agent: DevToolsAgent): void => {
    stopPicking();

    for (const limit of eventLimits()) {
        const gesture = new Gtk.GestureClick({ button: 0, propagationPhase: Gtk.PropagationPhase.CAPTURE });
        gesture.connect("pressed", (_nPress: number, x: number, y: number) => {
            gesture.setState(Gtk.EventSequenceState.CLAIMED);
            const picked = limit.pick(x, y, Gtk.PickFlags.INSENSITIVE | Gtk.PickFlags.NON_TARGETABLE);
            agent.stopInspectingNative(select(hook, agent, picked));
            stopPicking();
        });
        limit.addController(gesture);
        pickers.set(limit, gesture);
    }
};

const inspectWithDevTools = (hook: DevToolsHook): void => {
    const inspect = (agent: DevToolsAgent): void => {
        agent.addListener("showNativeHighlight", (instances) => {
            clearOutlines(highlighted);
            outlineInstances(hook, highlighted, instances, HIGHLIGHT);
        });
        agent.addListener("hideNativeHighlight", () => {
            clearOutlines(highlighted);
        });
        agent.addListener("drawTraceUpdates", (updates) => {
            clearOutlines(updated);

            for (const { node, color } of updates) {
                outlineInstances(hook, updated, [node], updateOutline(color));
            }
        });
        agent.addListener("disableTraceUpdates", () => {
            clearOutlines(updated);
        });
        agent.addListener("startInspectingNative", () => {
            startPicking(hook, agent);
        });
        agent.addListener("stopInspectingNative", stopPicking);
        agent.addListener("shutdown", () => {
            clearOutlines(highlighted);
            clearOutlines(updated);
            removeOutlineStyles();
            stopPicking();
        });
    };

    if (hook.reactDevtoolsAgent) {
        inspect(hook.reactDevtoolsAgent);
    }

    hook.on("react-devtools", inspect);
};

export { type DevToolsHook, inspectWithDevTools };
