import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { useListModelItems } from "@gtkx/react";
import { act, render, renderHook, screen } from "@gtkx/testing";
import { useEffect } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";

type ModelTargetProps = { model: Gio.ListModel | null };

const useMonitors = (display: Gdk.Display) => useListModelItems(display.getMonitors(), Gdk.Monitor);
const useItems = (model: Gio.ListModel) => useListModelItems(model);
const useOptionalMonitors = (model: Gio.ListModel | null) => useListModelItems(model, Gdk.Monitor);

const useSeenItems = (model: Gio.ListModel, seen: GObject.Object[][]): GObject.Object[] => {
    const items = useListModelItems(model);

    useEffect(() => {
        seen.push(items);
    }, [items, seen]);

    return items;
};

const Names = ({ model }: { model: Gtk.StringList }) => {
    const names = useListModelItems(model, Gtk.StringObject);

    return (
        <GtkBox>
            {names.map((name) => (
                <GtkLabel key={name.getString()} label={name.getString() ?? ""} />
            ))}
        </GtkBox>
    );
};

describe("useListModelItems", () => {
    it("renders again when an item is appended", async () => {
        const model = Gtk.StringList.new(["Ada"]);
        await render(<Names model={model} />);
        expect(screen.queryByText("Grace")).toBeNull();

        await act(() => {
            model.append("Grace");
        });

        expect(await screen.findByText("Grace")).toBeInstanceOf(Gtk.Label);
        expect(await screen.findByText("Ada")).toBeInstanceOf(Gtk.Label);
    });

    it("returns the model's items in order", async () => {
        const model = Gtk.StringList.new(["Ada", "Grace", "Linus"]);
        const { result } = await renderHook(() => useListModelItems(model, Gtk.StringObject));
        expect(result.current.map((item) => item.getString())).toEqual(["Ada", "Grace", "Linus"]);
    });

    it("follows removals and splices", async () => {
        const model = Gtk.StringList.new(["Ada", "Grace", "Linus"]);
        const { result } = await renderHook(() => useListModelItems(model, Gtk.StringObject));

        await act(() => {
            model.splice(0, 2, ["Margaret"]);
        });

        expect(result.current.map((item) => item.getString())).toEqual(["Margaret", "Linus"]);
    });

    it("keeps the array's identity until the model changes", async () => {
        const model = Gtk.StringList.new(["Ada"]);
        const seen: GObject.Object[][] = [];
        const { result, rerender } = await renderHook(() => useSeenItems(model, seen));
        await rerender();
        expect(seen).toEqual([result.current]);

        await act(() => {
            model.append("Grace");
        });

        expect(seen).toHaveLength(2);
        expect(seen[1]).toBe(result.current);
        expect(result.current).toHaveLength(2);
    });

    it("follows a model as it appears and clears", async () => {
        const model = Gtk.StringList.new(["Ada"]);
        const initialProps: ModelTargetProps = { model: null };

        const { result, rerender } = await renderHook(
            ({ model: target }: ModelTargetProps) => useListModelItems(target, Gtk.StringObject),
            { initialProps },
        );

        expect(result.current).toBeUndefined();
        await rerender({ model });
        expect(result.current?.map((item) => item.getString())).toEqual(["Ada"]);
        await rerender({ model: null });
        expect(result.current).toBeUndefined();
    });

    it("throws when an item is not an instance of the item class", async () => {
        const model = Gtk.StringList.new(["Ada"]);
        await expect(renderHook(() => useListModelItems(model, Gdk.Monitor))).rejects.toThrow(TypeError);
    });

    it("types the items with the item class", () => {
        expectTypeOf(useMonitors).returns.toEqualTypeOf<Gdk.Monitor[]>();
        expectTypeOf(useItems).returns.toEqualTypeOf<GObject.Object[]>();
        expectTypeOf(useOptionalMonitors).returns.toEqualTypeOf<Gdk.Monitor[] | undefined>();
    });
});
