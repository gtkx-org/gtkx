import { GridView, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen } from "@gtkx/testing";
import { expect, it, onTestFinished, vi } from "vitest";

const items = ["Alpha", "Beta"].map((value) => ({ id: value, value }));

it("warns once that the deprecated estimates are set and keeps sizing empty cells with them", async () => {
    const stderr = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        stderr.mockRestore();
    });

    const { rerender } = await render(
        <ListView items={items} renderItem={({ item }) => <GtkLabel>{item}</GtkLabel>} />,
    );

    expect(stderr).not.toHaveBeenCalled();

    await rerender(
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <ListView items={items} estimatedItemHeight={40} renderItem={() => null} />
            <GridView
                items={items}
                estimatedItemHeight={50}
                estimatedItemWidth={60}
                renderItem={({ item }) => <GtkLabel>{item}</GtkLabel>}
            />
        </GtkBox>,
    );

    expect(stderr).toHaveBeenCalledOnce();
    const [row] = screen.getAllByRole(Gtk.AccessibleRole.LIST_ITEM);
    expect(row?.measure(Gtk.Orientation.VERTICAL, -1)[0]).toBeGreaterThanOrEqual(40);
});
