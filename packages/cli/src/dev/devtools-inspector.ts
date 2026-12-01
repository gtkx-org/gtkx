import type { InspectionConfig } from "@gtkx/react/internal";
import { injectGlobal } from "@gtkx/css";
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

const highlighted: Map<Gtk.Widget, bigint> = new Map();
const pickers: Map<Gtk.Widget, Gtk.GestureClick> = new Map();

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

const highlight = (hook: DevToolsHook, instances: HostInstance[]): void => {
    clearHighlight();
    injectGlobal(HIGHLIGHT_STYLE);

    for (const instance of instances) {
        const object = inspectionConfig(hook).getObjectForInstance(instance);

        if (object instanceof Gtk.Widget && !highlighted.has(object)) {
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

const toplevelNatives = (): Gtk.Widget[] => {
    const toplevels = Gtk.Window.getToplevels();
    const natives: Gtk.Widget[] = [];

    for (let position = 0; position < toplevels.getNItems(); position += 1) {
        const window = toplevels.getItem(position);

        if (window instanceof Gtk.Window) {
            natives.push(...descendants(window).filter((widget) => widget instanceof Gtk.Native));
        }
    }

    return natives;
};

const stopPicking = (): void => {
    for (const [native, gesture] of pickers) {
        native.removeController(gesture);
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

    for (const native of toplevelNatives()) {
        const gesture = new Gtk.GestureClick({ button: 0, propagationPhase: Gtk.PropagationPhase.CAPTURE });
        gesture.connect("pressed", (_nPress: number, x: number, y: number) => {
            gesture.setState(Gtk.EventSequenceState.CLAIMED);
            const picked = native.pick(x, y, Gtk.PickFlags.INSENSITIVE | Gtk.PickFlags.NON_TARGETABLE);
            agent.stopInspectingNative(select(hook, agent, picked));
            stopPicking();
        });
        native.addController(gesture);
        pickers.set(native, gesture);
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
            stopPicking();
        });
    });
};

export { type DevToolsHook, inspectWithDevTools };
