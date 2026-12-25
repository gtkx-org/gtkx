import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkCallbackAction,
    GtkCustomFilter,
    GtkCustomSorter,
    GtkDrawingArea,
    GtkDropDown,
    GtkFilterListModel,
    GtkLabel,
    GtkScale,
    GtkShortcut,
    GtkShortcutController,
    GtkShortcutTrigger,
    GtkSortListModel,
} from "@gtkx/jsx/gtk";
import { isNativeHandleAlive, type NativeHandle } from "@gtkx/runtime/internal";
import { render } from "@gtkx/testing";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { expect, it } from "vitest";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

type Watch = (object: GObject.Object) => void;

/** Renders elements with functions that refer to `object`, the object that `setObject` was given as their ref. */
type Elements = (object: GObject.Object | null, setObject: (object: GObject.Object | null) => void) => ReactNode;

const words = Gtk.StringList.new(["alpha", "bravo"]);

const SelfReferring = ({ elements, watch }: { elements: Elements; watch: Watch }): ReactNode => {
    const [object, setObject] = useState<GObject.Object | null>(null);

    useLayoutEffect(() => {
        if (object !== null) {
            watch(object);
        }
    }, [object, watch]);

    return elements(object, setObject);
};

it.each<{ name: string; elements: Elements }>([
    {
        name: "drawing area",
        elements: (object, setObject) => <GtkDrawingArea ref={setObject} drawFunc={() => void object} />,
    },
    {
        name: "scale",
        elements: (object, setObject) => (
            <GtkScale ref={setObject} drawValue formatValueFunc={() => String(object !== null)} />
        ),
    },
    {
        name: "custom filter",
        elements: (object, setObject) => (
            <GtkDropDown
                model={
                    <GtkFilterListModel
                        model={words}
                        filter={<GtkCustomFilter ref={setObject} filterFunc={() => object !== null} />}
                    />
                }
            />
        ),
    },
    {
        name: "custom sorter",
        elements: (object, setObject) => (
            <GtkDropDown
                model={
                    <GtkSortListModel
                        model={words}
                        sorter={<GtkCustomSorter ref={setObject} sortFunc={() => (object === null ? 1 : -1)} />}
                    />
                }
            />
        ),
    },
    {
        name: "callback action",
        elements: (object, setObject) => (
            <GtkLabel
                controllers={
                    <GtkShortcutController
                        shortcuts={
                            <GtkShortcut
                                trigger={<GtkShortcutTrigger accelerator="F5" />}
                                action={<GtkCallbackAction ref={setObject} callback={() => object !== null} />}
                            />
                        }
                    />
                }
            />
        ),
    },
])("frees a removed $name whose function refers to it", async ({ elements }) => {
    const witnesses: NativeHandle[] = [];
    const watch: Watch = (object) => {
        witnesses.push(finalizationWitness(object));
    };
    const { rerender } = await render(<SelfReferring elements={elements} watch={watch} />);
    expect(witnesses.map(isNativeHandleAlive)).toEqual([true]);
    await rerender(null);
    await gcUntil(() => !witnesses.some(isNativeHandleAlive));

    expect(witnesses.map(isNativeHandleAlive)).toEqual([false]);
});
