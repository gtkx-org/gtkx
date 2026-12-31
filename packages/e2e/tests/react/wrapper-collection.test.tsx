import type { ReactElement, RefCallback } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkEntry,
    GtkEntryBuffer,
    GtkLabel,
    GtkPicture,
    GtkScrolledWindow,
    GtkTextBuffer,
    GtkTextView,
} from "@gtkx/jsx/gtk";
import { GtkSourceBuffer, GtkSourceCompletion, GtkSourceView } from "@gtkx/jsx/gtksource";
import { registerClass } from "@gtkx/runtime";
import { isNativeHandleAlive, type NativeHandle } from "@gtkx/runtime/internal";
import { render } from "@gtkx/testing";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { initialPageSizes } from "../fixtures/completion-init.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

type Tagged<T> = T & { tag?: string };

const onDestroy = vi.fn<() => void>();
const destroyedLabels: Gtk.Label[] = [];
const destroyedTexts: string[] = [];

const BUFFER_ELEMENT_WIDGETS: { name: string; element: (ref: RefCallback<Gtk.Widget>) => ReactElement }[] = [
    {
        name: "a text view",
        element: (ref) => <GtkTextView ref={ref} buffer={<GtkTextBuffer>Hello</GtkTextBuffer>} />,
    },
    {
        name: "a source view",
        element: (ref) => <GtkSourceView ref={ref} buffer={<GtkSourceBuffer>Hello</GtkSourceBuffer>} />,
    },
    {
        name: "an entry",
        element: (ref) => <GtkEntry ref={ref} buffer={<GtkEntryBuffer text="Hello" />} />,
    },
];

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const collect = async (): Promise<void> => {
    if (globalThis.gc === undefined) {
        throw new Error("Wrapper collection tests require --expose-gc");
    }

    for (let round = 0; round < 6; round++) {
        await settle();
        globalThis.gc();
        await settle();
    }
};

const tagAdjustment = (window: Gtk.ScrolledWindow | null): void => {
    const adjustment: Tagged<Gtk.Adjustment> | undefined = window?.getVadjustment();

    if (adjustment !== undefined) {
        adjustment.tag = "top";
    }
};

class HandlingBox extends Gtk.Box {
    onDestroy(): void {
        onDestroy();
    }
}

registerClass(HandlingBox, { typeName: "GtkxHandlingBox" });

class HandlingLabel extends Gtk.Label {
    onDestroy(): void {
        destroyedLabels.push(this);
        destroyedTexts.push(this.getLabel());
    }
}

registerClass(HandlingLabel, { typeName: "GtkxHandlingLabel" });

it("keeps a property the app sets on an object GTK created and holds", async () => {
    const scrolled = createRef<Gtk.ScrolledWindow>();

    await render(
        <GtkScrolledWindow ref={scrolled}>
            <GtkLabel label="Content" />
        </GtkScrolledWindow>,
    );

    tagAdjustment(scrolled.current);
    await collect();
    const adjustment: Tagged<Gtk.Adjustment> | undefined = scrolled.current?.getVadjustment();
    expect(adjustment?.tag).toBe("top");
});

it("keeps the callbacks of a custom layout that a rendered widget owns", async () => {
    const box = createRef<Gtk.Box>();
    await render(<GtkBox ref={box} />);

    box.current?.setLayoutManager(
        Gtk.CustomLayout.new(
            null,
            () => [17, 29, -1, -1],
            () => undefined,
        ),
    );

    await collect();
    expect(box.current?.measure(Gtk.Orientation.HORIZONTAL, -1)).toEqual([17, 29, -1, -1]);
});

it("collects the first value of a prop that has changed", async () => {
    const textures: WeakRef<Gdk.Texture>[] = [];

    const nextPicture = () => {
        const bytes = GLib.Bytes.new(new Uint8Array(4));
        const texture = Gdk.MemoryTexture.new(1, 1, Gdk.MemoryFormat.R8G8B8A8, bytes, 4);
        textures.push(new WeakRef(texture));

        return <GtkPicture paintable={texture} />;
    };

    const { rerender } = await render(nextPicture());
    await rerender(nextPicture());
    await rerender(nextPicture());
    await rerender(nextPicture());
    await gcUntil(() => textures[0]?.deref() === undefined);
    expect(textures[0]?.deref()).toBeUndefined();
    expect(textures.at(-1)?.deref()).toBeDefined();
});

it("runs a behavior's init hook once for an object that outlives its element", async () => {
    const view = (completion?: ReactElement) => <GtkSourceView completion={completion} />;
    const { rerender } = await render(view(<GtkSourceCompletion pageSize={3} />));
    await rerender(view());
    await collect();
    await rerender(view(<GtkSourceCompletion pageSize={8} />));
    expect(initialPageSizes).toHaveLength(1);
});

it("finalizes a removed widget without its destroy override once its wrapper is collected", async () => {
    onDestroy.mockClear();

    const witness = (() => {
        const parent = new Gtk.Box();
        const box = new HandlingBox();
        parent.append(box);
        parent.remove(box);

        return finalizationWitness(box);
    })();

    await gcUntil(() => !isNativeHandleAlive(witness));
    expect(isNativeHandleAlive(witness)).toBe(false);
    expect(onDestroy).not.toHaveBeenCalled();
});

it("lends a widget that JavaScript never referenced to its destroy override", async () => {
    (() => {
        const builder = new Gtk.Builder();

        builder.addFromString(
            '<interface><object class="GtkxHandlingLabel"><property name="label">Built by GTK</property></object></interface>',
            -1,
        );
    })();

    await gcUntil(() => destroyedLabels.length > 0);
    expect(destroyedTexts).toEqual(["Built by GTK"]);
    expect(() => destroyedLabels.map((label) => label.getLabel())).toThrow();
});

it("runs the destroy override of a widget disposed while JavaScript references it", () => {
    onDestroy.mockClear();
    const box = new HandlingBox();
    box.runDispose();
    expect(onDestroy).toHaveBeenCalledOnce();
});

it.each(BUFFER_ELEMENT_WIDGETS)("frees $name with a buffer element once it is removed", async ({ element }) => {
    const witnesses: NativeHandle[] = [];

    const recordWitness = (widget: Gtk.Widget | null): void => {
        if (widget !== null) {
            witnesses.push(finalizationWitness(widget));
        }
    };

    const { rerender } = await render(<GtkBox />);

    for (let round = 0; round < 10; round++) {
        await rerender(<GtkBox>{element(recordWitness)}</GtkBox>);
        await rerender(<GtkBox />);
    }

    await gcUntil(() => !witnesses.some(isNativeHandleAlive));
    expect(witnesses).toHaveLength(10);
    expect(witnesses.filter(isNativeHandleAlive)).toEqual([]);
});
