import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import * as WebKit from "@gtkx/gi/webkit";
import { useProperty } from "@gtkx/react";
import { getHandle, isNativeHandleAlive, type NativeHandle } from "@gtkx/runtime/internal";
import { cleanup, renderHook, waitFor } from "@gtkx/testing";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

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

type PagesOwner = Adw.Leaflet | Adw.Squeezer | Adw.ViewStack | Gtk.Assistant | Gtk.Notebook | Gtk.Stack;
type PagesRead = (owner: PagesOwner) => GObject.Object | null | Promise<GObject.Object | null>;
type PagesReadCase = { name: string; read: PagesRead };
type PagesOwnerCase = {
    owner: string;
    create: (page: Gtk.Widget) => PagesOwner;
    /**
     * The reads whose model is finalized once JavaScript drops it, by default all: GtkAssistant's `pages` property
     * adds a reference that it never releases.
     */
    finalizedReads?: PagesReadCase[];
};

const getterRead: PagesReadCase = { name: "getPages()", read: (owner) => owner.getPages() };

const pageReads: PagesReadCase[] = [
    getterRead,
    { name: "the pages property", read: (owner) => owner.pages },
    {
        name: "a GValue property read",
        read: (owner) => {
            const value = new GObject.Value();
            owner.getProperty("pages", value);

            return value.getObject();
        },
    },
    { name: "GObject.getProperty", read: (owner) => GObject.getProperty(owner, "pages") },
    { name: "getv", read: (owner) => owner.getv(["pages"])[0]?.getObject() ?? null },
    {
        name: "useProperty",
        read: async (owner) => {
            const { result } = await renderHook(() => useProperty(owner, "pages"));
            await cleanup();

            return result.current;
        },
    },
];

const pagesOwners: PagesOwnerCase[] = [
    {
        owner: "GtkAssistant",
        create: (page) => {
            const assistant = new Gtk.Assistant();
            assistant.appendPage(page);

            return assistant;
        },
        finalizedReads: [getterRead],
    },
    {
        owner: "GtkNotebook",
        create: (page) => {
            const notebook = new Gtk.Notebook();
            notebook.appendPage(page, null);

            return notebook;
        },
    },
    {
        owner: "GtkStack",
        create: (page) => {
            const stack = new Gtk.Stack();
            stack.addChild(page);

            return stack;
        },
    },
    {
        owner: "AdwLeaflet",
        create: (page) => {
            const leaflet = new Adw.Leaflet();
            leaflet.append(page);

            return leaflet;
        },
    },
    {
        owner: "AdwSqueezer",
        create: (page) => {
            const squeezer = new Adw.Squeezer();
            squeezer.add(page);

            return squeezer;
        },
    },
    {
        owner: "AdwViewStack",
        create: (page) => {
            const stack = new Adw.ViewStack();
            stack.add(page);

            return stack;
        },
    },
];

async function readPagesOfReleasedOwner(
    create: (page: Gtk.Widget) => PagesOwner,
    read: PagesRead,
): Promise<{
    ownerWitness: NativeHandle;
    pagesWitness: NativeHandle;
    owner: WeakRef<PagesOwner>;
    pages: Gio.ListModel;
}> {
    const owner = create(new Gtk.Label({ label: "Page" }));
    const pages = await read(owner);
    if (!(pages instanceof Gio.ListModel)) {
        throw new Error("The widget handed out no pages model");
    }
    expect(pages.getNItems()).toBe(1);

    if (owner instanceof Gtk.Window) {
        owner.destroy();
    }

    return {
        ownerWitness: finalizationWitness(owner),
        pagesWitness: finalizationWitness(pages),
        owner: new WeakRef(owner),
        pages,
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

describe.each(pagesOwners)("the pages model of $owner", ({ create, finalizedReads = pageReads }) => {
    it.each(pageReads)("keeps its owner allocated when read through $name", async ({ read }) => {
        const criticals = await collectCriticals(async () => {
            const { ownerWitness, owner, pages } = await readPagesOfReleasedOwner(create, read);
            await collectUntilReleased(owner);
            await collect(5);

            expect(owner.deref()).toBeUndefined();
            expect(isNativeHandleAlive(ownerWitness)).toBe(true);
            expect(pages.getNItems()).toBe(0);
        });

        expect(criticals).toEqual([]);
    });

    it.each(finalizedReads)("releases its owner with it when read through $name", async ({ read }) => {
        const { ownerWitness, pagesWitness } = await readPagesOfReleasedOwner(create, read);
        await gcUntil(() => !isNativeHandleAlive(ownerWitness));

        expect(isNativeHandleAlive(pagesWitness)).toBe(false);
        expect(isNativeHandleAlive(ownerWitness)).toBe(false);
    });
});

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

it("releases a collected object while a callback spends the dispatch budget on every turn of a busy host", async () => {
    const witness = finalizationWitness(new GObject.Object());

    for (let turn = 0; turn < 50; turn++) {
        GLib.idleAdd(GLib.PRIORITY_DEFAULT, () => {
            GLib.usleep(5_000);

            return GLib.SOURCE_REMOVE;
        });
        await settle();
        collectGarbage();
    }

    expect(isNativeHandleAlive(witness)).toBe(false);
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
