import { useItemFactory } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkColumnView,
    GtkColumnViewColumn,
    GtkLabel,
    GtkMultiSelection,
    GtkScrolledWindow,
    GtkSortListModel,
    GtkStringList,
    GtkStringSorter,
} from "@gtkx/jsx/gtk";
import { useState } from "react";

const cities = ["Lisbon", "Oslo", "Kyoto", "Accra", "Lima", "Quito"];
const name = Gtk.PropertyExpression.new(Gtk.StringObject, null, "string");

export function CityTable() {
    const [view, setView] = useState<Gtk.ColumnView | null>(null);
    const [factory, cells] = useItemFactory<Gtk.StringObject>(({ item }) => (
        <GtkLabel halign={Gtk.Align.START}>{item.getString()}</GtkLabel>
    ));

    return (
        <>
            <GtkScrolledWindow vexpand>
                <GtkColumnView
                    ref={setView}
                    model={
                        <GtkMultiSelection
                            model={
                                <GtkSortListModel
                                    model={<GtkStringList strings={cities} />}
                                    sorter={view?.getSorter()}
                                />
                            }
                        />
                    }
                >
                    <GtkColumnViewColumn
                        title="City"
                        expand
                        factory={factory}
                        sorter={<GtkStringSorter expression={name} />}
                    />
                </GtkColumnView>
            </GtkScrolledWindow>
            {cells}
        </>
    );
}
