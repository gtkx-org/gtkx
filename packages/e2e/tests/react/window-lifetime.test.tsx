import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import * as WebKit from "@gtkx/gi/webkit";
import { useProperty } from "@gtkx/react";
import { getHandle, isNativeHandleAlive, type NativeHandle } from "@gtkx/runtime/internal";
import { cleanup, renderHook, waitFor } from "@gtkx/testing";
import { expect, it } from "vitest";
import { finalizationWitness } from "../helpers/native-utils.js";

type DefaultWrite = (window: Gtk.Window, widget: Gtk.Widget | null) => void;

const writes: { name: string; write: DefaultWrite }[] = [
    {
        name: "method",
        write: (window, widget) => {
            window.setDefaultWidget(widget);
        },
    },
    {
        name: "property",
        write: (window, widget) => {
            window.defaultWidget = widget;
        },
    },
    {
        name: "GValue property",
        write: (window, widget) => {
            const value = new GObject.Value();
            value.init(GObject.TYPE_OBJECT);
            value.setObject(widget);
            window.setProperty("default-widget", value);
        },
    },
];

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function collectGarbage(): void {
    if (globalThis.gc === undefined) {
        throw new Error("Window lifetime tests require --expose-gc");
    }

    globalThis.gc();
}

async function collect(rounds: number): Promise<void> {
    for (let round = 0; round < rounds; round++) {
        await settle();
        collectGarbage();
        await settle();
    }
}

async function collectUntilReleased(...references: WeakRef<object>[]): Promise<void> {
    for (let round = 0; round < 30; round++) {
        await collect(1);
        if (references.every((reference) => reference.deref() === undefined)) {
            return;
        }
    }
}

async function closeAfterFocusedBreakpoint(): Promise<{
    binWitness: NativeHandle;
    focusedWitness: NativeHandle;
    focused: WeakRef<Gtk.Button>;
    retained: Set<Gtk.Button>;
    released: WeakRef<object>[];
}> {
    const focused = new Gtk.Button({ label: "Focused" });
    const breakpoint = new Adw.Breakpoint({ condition: Adw.BreakpointCondition.parse("max-width: 1px") });
    const window = new Adw.Window({ content: focused, defaultWidth: 400, defaultHeight: 300 });
    window.addBreakpoint(breakpoint);
    window.present();
    await waitFor(() => {
        expect(focused.getWidth()).toBeGreaterThan(0);
    });

    focused.grabFocus();
    breakpoint.setCondition(Adw.BreakpointCondition.parse("max-width: 10000px"));
    await waitFor(() => {
        expect(window.getCurrentBreakpoint()).toBe(breakpoint);
    });

    const bin = focused.getParent();
    expect(bin).toBeInstanceOf(Adw.BreakpointBin);
    window.destroy();

    return {
        binWitness: finalizationWitness(bin as GObject.Object),
        focusedWitness: finalizationWitness(focused),
        focused: new WeakRef(focused),
        retained: new Set([focused]),
        released: [new WeakRef(window), new WeakRef(bin as object)],
    };
}

type PagesRead = (notebook: Gtk.Notebook) => GObject.Object | null | Promise<GObject.Object | null>;

const pageReads: { name: string; read: PagesRead }[] = [
    { name: "getPages()", read: (notebook) => notebook.getPages() },
    { name: "the pages property", read: (notebook) => notebook.pages },
    {
        name: "a GValue property read",
        read: (notebook) => {
            const value = new GObject.Value();
            notebook.getProperty("pages", value);

            return value.getObject();
        },
    },
    { name: "GObject.getProperty", read: (notebook) => GObject.getProperty(notebook, "pages") },
    { name: "getv", read: (notebook) => notebook.getv(["pages"])[0]?.getObject() ?? null },
    {
        name: "useProperty",
        read: async (notebook) => {
            const { result } = await renderHook(() => useProperty(notebook, "pages"));
            await cleanup();

            return result.current;
        },
    },
];

async function readPagesOfReleasedNotebook(read: PagesRead): Promise<{
    notebookWitness: NativeHandle;
    pagesWitness: NativeHandle;
    notebook: WeakRef<Gtk.Notebook>;
    pages: WeakRef<Gio.ListModel>;
    retained: Set<Gio.ListModel>;
}> {
    const notebook = new Gtk.Notebook();
    notebook.appendPage(new Gtk.Label({ label: "Page" }), null);
    const pages = await read(notebook);
    if (!(pages instanceof Gio.ListModel)) {
        throw new Error("The notebook handed out no pages model");
    }

    return {
        notebookWitness: finalizationWitness(notebook),
        pagesWitness: finalizationWitness(pages),
        notebook: new WeakRef(notebook),
        pages: new WeakRef(pages),
        retained: new Set([pages]),
    };
}

const webViewReads: { name: string; read: (operation: WebKit.PrintOperation) => GObject.Object | null }[] = [
    { name: "the webView property", read: (operation) => operation.webView },
    { name: "GObject.getProperty", read: (operation) => GObject.getProperty(operation, "webView") },
    ...["web-view", "web_view"].map((propertyName) => ({
        name: `a GValue property read of ${propertyName}`,
        read: (operation: WebKit.PrintOperation) => {
            const value = new GObject.Value();
            operation.getProperty(propertyName, value);

            return value.getObject();
        },
    })),
    { name: "getv", read: (operation) => operation.getv(["web-view"])[0]?.getObject() ?? null },
];

function setDefault(window: Gtk.Window, write: DefaultWrite, label: string): WeakRef<Gtk.Button> {
    const widget = new Gtk.Button({ label });
    write(window, widget);

    return new WeakRef(widget);
}

it.each(writes)("retains only the current default widget through $name writes", async ({ write }) => {
    const window = new Gtk.Window({});

    try {
        const first = setDefault(window, write, "First");
        await collect(3);

        expect(first.deref()).toBeInstanceOf(Gtk.Button);
        expect(window.getDefaultWidget()).toBe(first.deref());

        const second = setDefault(window, write, "Second");
        await collectUntilReleased(first);

        expect(first.deref()).toBeUndefined();
        expect(second.deref()).toBeInstanceOf(Gtk.Button);
        expect(window.getDefaultWidget()).toBe(second.deref());

        write(window, null);
        await collectUntilReleased(second);

        expect(second.deref()).toBeUndefined();
        expect(window.getDefaultWidget()).toBeNull();
    } finally {
        window.setDefaultWidget(null);
        window.destroy();
    }
});

it("collects a destroyed window and a default widget that refers back to it", async () => {
    const references = (() => {
        const window = new Gtk.Window({});
        const widget = Object.assign(new Gtk.Button({ label: "Default" }), { owner: window });
        window.setDefaultWidget(widget);
        window.destroy();

        return { window: new WeakRef(window), widget: new WeakRef(widget) };
    })();

    await collectUntilReleased(references.window, references.widget);

    expect(references.window.deref()).toBeUndefined();
    expect(references.widget.deref()).toBeUndefined();
});

it("keeps a breakpoint bin allocated until the widget focused across its breakpoint is finalized", async () => {
    const { binWitness, focusedWitness, focused, retained, released } = await closeAfterFocusedBreakpoint();
    await collectUntilReleased(...released);
    await collect(5);

    expect(released.map((reference) => reference.deref())).toEqual([undefined, undefined]);
    expect(isNativeHandleAlive(binWitness)).toBe(true);

    retained.clear();
    await collectUntilReleased(focused);
    await collect(5);

    expect(isNativeHandleAlive(focusedWitness)).toBe(false);
    expect(isNativeHandleAlive(binWitness)).toBe(false);
});

it.each(pageReads)(
    "keeps a notebook allocated until the pages model read through $name is finalized",
    async ({ read }) => {
        const { notebookWitness, pagesWitness, notebook, pages, retained } = await readPagesOfReleasedNotebook(read);
        await collectUntilReleased(notebook);
        await collect(5);

        expect(notebook.deref()).toBeUndefined();
        expect(isNativeHandleAlive(notebookWitness)).toBe(true);
        expect(pages.deref()?.getNItems()).toBe(0);

        retained.clear();
        await collectUntilReleased(pages);
        await collect(5);

        expect(isNativeHandleAlive(pagesWitness)).toBe(false);
        expect(isNativeHandleAlive(notebookWitness)).toBe(false);
    },
);

it.each(webViewReads)(
    "keeps a web view in its window and usable after reading it from its print operation through $name",
    async ({ read }) => {
        const webView = new WebKit.WebView();
        const window = new Gtk.Window({ child: webView });
        const operation = new WebKit.PrintOperation({ webView });

        for (let reads = 0; reads < 5; reads++) {
            expect(read(operation)).toBe(webView);
        }
        await collect(5);

        expect(window.getChild()).toBe(webView);
        webView.setZoomLevel(2);
        expect(webView.getZoomLevel()).toBe(2);
        window.destroy();
    },
);

function detachButtonLabel(): { handle: NativeHandle; held: Set<Gtk.Widget>; wrapper: WeakRef<Gtk.Widget> } {
    const button = new Gtk.Button({ label: "Released" });
    const label = button.getChild();
    if (label === null) {
        throw new Error("A button given a label has a label child");
    }
    button.setChild(null);

    return { handle: getHandle(label), held: new Set([label]), wrapper: new WeakRef(label) };
}

it("runs the idle callbacks queued before a release was queued ahead of that release", async () => {
    const { handle, held, wrapper } = detachButtonLabel();
    await collect(3);

    const earlier = new WeakRef(new GObject.Object());
    let isAliveInIdle: boolean | undefined;
    let isIdleHeld = true;
    await settle();
    collectGarbage();
    await settle();
    expect(earlier.deref()).toBeUndefined();

    GLib.idleAdd(GLib.PRIORITY_DEFAULT_IDLE, () => {
        isAliveInIdle = isNativeHandleAlive(handle);
        return false;
    });
    GLib.timeoutAdd(GLib.PRIORITY_DEFAULT, 0, () => isIdleHeld);
    held.clear();
    collectGarbage();
    await settle();
    expect(wrapper.deref()).toBeUndefined();
    expect(isAliveInIdle).toBeUndefined();

    isIdleHeld = false;
    await collect(3);

    expect(isAliveInIdle).toBe(true);
    expect(isNativeHandleAlive(handle)).toBe(false);
});

it("releases a collected object while an idle callback at default priority stays ready", async () => {
    const witness = finalizationWitness(new GObject.Object());
    const busy = GLib.idleAdd(GLib.PRIORITY_DEFAULT_IDLE, () => true);

    try {
        await collect(10);
        expect(isNativeHandleAlive(witness)).toBe(false);
    } finally {
        GLib.sourceRemove(busy);
    }
});

it("gives an idle callback turns while it releases a large batch of collected objects", async () => {
    const labels = Array.from({ length: 10_000 }, () => new Gtk.Label());
    const handles = labels.map(getHandle);
    const countAlive = (): number => handles.filter(isNativeHandleAlive).length;
    let isIdleHeld = true;
    GLib.timeoutAdd(GLib.PRIORITY_DEFAULT, 0, () => isIdleHeld);
    labels.length = 0;
    await collect(3);
    expect(countAlive()).toBe(handles.length);

    const aliveWhileReleasing = new Set<number>();
    GLib.idleAdd(GLib.PRIORITY_DEFAULT_IDLE, () => {
        const alive = countAlive();
        if (alive > 0 && alive < handles.length) {
            aliveWhileReleasing.add(alive);
        }

        return alive > 0;
    });
    isIdleHeld = false;
    await waitFor(() => {
        expect(countAlive()).toBe(0);
    });

    expect(aliveWhileReleasing.size).toBeGreaterThan(1);
});
