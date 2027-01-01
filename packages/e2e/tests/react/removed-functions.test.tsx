import "../fixtures/list-box-headers.js";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkCallbackAction,
    GtkCustomFilter,
    GtkCustomLayout,
    GtkCustomSorter,
    GtkDrawingArea,
    GtkDropDown,
    GtkFilterListModel,
    GtkLabel,
    GtkListBox,
    GtkMenuButton,
    GtkPopover,
    GtkScale,
    GtkShortcut,
    GtkShortcutController,
    GtkShortcutTrigger,
    GtkSortListModel,
    GtkStack,
    GtkStackPage,
    GtkTreeListModel,
} from "@gtkx/jsx/gtk";
import { isNativeHandleAlive, type NativeHandle } from "@gtkx/runtime/internal";
import { render } from "@gtkx/testing";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { expect, it } from "vitest";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

type Watch = (object: GObject.Object) => void;
type Elements = (object: GObject.Object | null, setObject: (object: GObject.Object | null) => void) => ReactNode;

const words = Gtk.StringList.new(["alpha", "bravo"]);

const holding = (object: GObject.Object | null): Gio.ListStore => {
    const store = Gio.ListStore.new(GObject.Object);

    if (object !== null) {
        store.append(object);
    }

    return store;
};

const SelfReferring = ({ elements, watch }: { elements: Elements; watch: Watch }): ReactNode => {
    const [object, setObject] = useState<GObject.Object | null>(null);

    useLayoutEffect(() => {
        if (object !== null) {
            watch(object);
        }
    }, [object, watch]);

    return elements(object, setObject);
};

const countKept = async (elements: Elements): Promise<number> => {
    const witnesses: NativeHandle[] = [];

    const watch: Watch = (object) => {
        witnesses.push(finalizationWitness(object));
    };

    const { rerender } = await render(<SelfReferring elements={elements} watch={watch} />);
    expect(witnesses.map(isNativeHandleAlive)).toEqual([true]);
    await rerender(null);
    await gcUntil(() => !witnesses.some(isNativeHandleAlive));

    return witnesses.filter(isNativeHandleAlive).length;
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
                    <GtkShortcutController>
                        <GtkShortcut
                            trigger={<GtkShortcutTrigger accelerator="F5" />}
                            action={<GtkCallbackAction ref={setObject} callback={() => object !== null} />}
                        />
                    </GtkShortcutController>
                }
            />
        ),
    },
    {
        name: "tree list model",
        elements: (object, setObject) => (
            <GtkDropDown
                model={
                    <GtkTreeListModel
                        ref={setObject}
                        passthrough
                        model={words}
                        createFunc={() => {
                            void object;

                            return null;
                        }}
                    />
                }
            />
        ),
    },
    {
        name: "widget with a custom layout",
        elements: (object, setObject) => (
            <GtkBox
                ref={setObject}
                layoutManager={
                    <GtkCustomLayout
                        measure={() => (object === null ? [0, 0, -1, -1] : [9, 9, -1, -1])}
                        allocate={() => undefined}
                    />
                }
            />
        ),
    },
    {
        name: "list box with a function from an app's behavior",
        elements: (object, setObject) => <GtkListBox ref={setObject} headerFunc={() => void object} />,
    },
])("frees a removed $name whose function refers to it", async ({ elements }) => {
    expect(await countKept(elements)).toBe(0);
});

it.each<{ name: string; elements: Elements }>([
    {
        name: "button",
        elements: (object, setObject) => {
            const store = holding(object);

            return <GtkButton ref={setObject} onClicked={() => void store} />;
        },
    },
    {
        name: "popover",
        elements: (object, setObject) => {
            const store = holding(object);

            return <GtkMenuButton popover={<GtkPopover ref={setObject} onClosed={() => void store} />} />;
        },
    },
    {
        name: "stack page",
        elements: (object, setObject) => {
            const store = holding(object);

            return (
                <GtkStack>
                    <GtkStackPage ref={setObject} title="Page" onNotifyVisible={() => void store}>
                        <GtkLabel />
                    </GtkStackPage>
                </GtkStack>
            );
        },
    },
])("frees a removed $name whose handler refers to a store that holds it", async ({ elements }) => {
    expect(await countKept(elements)).toBe(0);
});
