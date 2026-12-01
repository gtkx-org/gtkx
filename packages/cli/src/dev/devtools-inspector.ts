import type { InspectionConfig } from "@gtkx/react/internal";
import type * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";

type HostInstance = Parameters<InspectionConfig["getObjectForInstance"]>[0];

type DevToolsAgent = {
    addListener(event: "showNativeHighlight", listener: (instances: HostInstance[]) => void): void;
    addListener(
        event: "hideNativeHighlight" | "startInspectingNative" | "stopInspectingNative" | "shutdown",
        listener: () => void,
    ): void;
    getIDForHostInstance(instance: HostInstance): object | null;
    selectNode(instance: HostInstance): void;
    stopInspectingNative(isSelected: boolean): void;
};

type DevToolsHook = {
    renderers: Map<number, { rendererPackageName: string; rendererConfig?: InspectionConfig }>;
    on(event: "react-devtools", listener: (agent: DevToolsAgent) => void): void;
};

const RENDERER_PACKAGE_NAME = "@gtkx/react";
const HIGHLIGHT_CLASS = "gtkx-devtools-highlight";
const HIGHLIGHT_STYLE = `.${HIGHLIGHT_CLASS} { outline: 2px solid rgb(224, 27, 196); outline-offset: -2px; }`;
const HIGHLIGHT_PRIORITY = Gtk.STYLE_PROVIDER_PRIORITY_USER + 1;

const highlighted: Map<Gtk.Widget, bigint> = new Map();
const pickers: Map<Gtk.Widget, Gtk.GestureClick> = new Map();
let highlightStyle: { display: Gdk.Display; provider: Gtk.CssProvider } | null = null;

const inspectionConfig = (hook: DevToolsHook): InspectionConfig => {
    const config = hook.renderers
        .values()
        .find((renderer) => renderer.rendererPackageName === RENDERER_PACKAGE_NAME)?.rendererConfig;

    if (config === undefined) {
        throw new Error("React DevTools asked about widgets before @gtkx/react registered with it");
    }

    return config;
};

const unhighlight = (widget: Gtk.Widget, handlerId: bigint): void => {
    widget.disconnect(handlerId);
    widget.removeCssClass(HIGHLIGHT_CLASS);
    highlighted.delete(widget);
};

const clearHighlight = (): void => {
    for (const [widget, handlerId] of highlighted) {
        unhighlight(widget, handlerId);
    }
};

const addHighlightStyle = (display: Gdk.Display): void => {
    if (highlightStyle !== null) {
        return;
    }

    const provider = new Gtk.CssProvider();
    provider.loadFromString(HIGHLIGHT_STYLE);
    Gtk.StyleContext.addProviderForDisplay(display, provider, HIGHLIGHT_PRIORITY);
    highlightStyle = { display, provider };
};

const removeHighlightStyle = (): void => {
    if (highlightStyle !== null) {
        Gtk.StyleContext.removeProviderForDisplay(highlightStyle.display, highlightStyle.provider);
        highlightStyle = null;
    }
};

const highlight = (hook: DevToolsHook, instances: HostInstance[]): void => {
    clearHighlight();

    for (const instance of instances) {
        const object = inspectionConfig(hook).getObjectForInstance(instance);

        if (object instanceof Gtk.Widget && !highlighted.has(object)) {
            addHighlightStyle(object.getDisplay());
            const handlerId = object.connect("unmap", () => {
                unhighlight(object, handlerId);
            });
            object.addCssClass(HIGHLIGHT_CLASS);
            highlighted.set(object, handlerId);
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
    hook.on("react-devtools", (agent) => {
        agent.addListener("showNativeHighlight", (instances) => {
            highlight(hook, instances);
        });
        agent.addListener("hideNativeHighlight", clearHighlight);
        agent.addListener("startInspectingNative", () => {
            startPicking(hook, agent);
        });
        agent.addListener("stopInspectingNative", stopPicking);
        agent.addListener("shutdown", () => {
            clearHighlight();
            removeHighlightStyle();
            stopPicking();
        });
    });
};

export { type DevToolsHook, inspectWithDevTools };
