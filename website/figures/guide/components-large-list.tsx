import { useItemFactory } from "@gtkx/components";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import type { GObjectProps } from "@gtkx/jsx/gobject";
import {
    GtkBox,
    GtkButton,
    GtkLabel,
    GtkListView,
    GtkNoSelection,
    GtkScrolledWindow,
} from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { useLayoutEffect, useState } from "react";

const COUNT = 1_000_000;

class ReadingsBase extends GObject.Object implements Gio.ListModelImpl {
    declare itemsChanged: Gio.ListModel["itemsChanged"];
    values = Float64Array.from({ length: COUNT }, (_, i) => (i * 7919) % 400);
    size = COUNT;

    vfuncGetItemType(): typeof Gtk.StringObject {
        return Gtk.StringObject;
    }

    vfuncGetNItems(): number {
        return this.size;
    }

    vfuncGetItem(position: number): Gtk.StringObject | null {
        const value = this.values[position];

        return position < this.size && value !== undefined
            ? Gtk.StringObject.new(`${String(value / 10)} °C`)
            : null;
    }

    sort(): void {
        const size = this.size;
        this.size = 0;
        this.itemsChanged(0, size, 0);
        this.values.sort();
        this.size = size;
        this.itemsChanged(0, 0, size);
    }
}

const Readings = registerClass(ReadingsBase, {
    typeName: "ExampleReadings",
    implements: [Gio.ListModel],
});

type Readings = InstanceType<typeof Readings>;

const ReadingsModel = createElementComponent<GObjectProps<Readings>>(
    "ExampleReadings",
    Readings,
);

type ReadingCellProps = { reading: string; listItem: Gtk.ListItem };

function ReadingCell({ reading, listItem }: ReadingCellProps) {
    useLayoutEffect(() => {
        listItem.setAccessibleLabel(reading);
    }, [listItem, reading]);

    return (
        <GtkLabel
            halign={Gtk.Align.START}
            marginStart={12}
            marginEnd={12}
            marginTop={6}
            marginBottom={6}
        >
            {reading}
        </GtkLabel>
    );
}

export function ReadingList() {
    const [readings, setReadings] = useState<Readings | null>(null);
    const [factory, cells] = useItemFactory<Gtk.StringObject>(
        ({ item, listItem }) => (
            <ReadingCell reading={item.getString()} listItem={listItem} />
        ),
    );

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkButton
                label="Sort"
                halign={Gtk.Align.START}
                marginStart={12}
                marginTop={12}
                marginBottom={12}
                onClicked={() => readings?.sort()}
            />
            <GtkScrolledWindow vexpand>
                <GtkListView
                    model={
                        <GtkNoSelection
                            model={<ReadingsModel ref={setReadings} />}
                        />
                    }
                    factory={factory}
                />
            </GtkScrolledWindow>
            {cells}
        </GtkBox>
    );
}
