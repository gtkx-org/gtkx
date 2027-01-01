import type { ReactElement, ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkCustomSorter,
    GtkListView,
    GtkNoSelection,
    GtkSignalListItemFactory,
    GtkSortListModel,
    GtkStringList,
} from "@gtkx/jsx/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { ItemFactory } from "../helpers/list-view-render.js";

const NAMES = ["Ada", "Alan", "Grace"];
const names = <GtkNoSelection model={<GtkStringList strings={NAMES} />} />;

const getText = (item: unknown): string => (item instanceof Gtk.StringObject ? item.getString() : "");
const getInitial = (item: unknown): string => getText(item).charAt(0);
const compareInitials = (a: unknown, b: unknown): number => getInitial(a).localeCompare(getInitial(b));

const labels = (canFocus: (name: string) => boolean = () => true): ReactElement => (
    <GtkSignalListItemFactory
        onBind={(item) => {
            if (item instanceof Gtk.ListItem) {
                const name = getText(item.getItem());
                item.setChild(new Gtk.Label({ label: name }));
                item.setFocusable(canFocus(name));
            }
        }}
    />
);

const buttons = (title: string): ReactElement => (
    <ItemFactory renderItem={(item) => <GtkButton label={`${title} of ${getText(item)}`} />} />
);

const beside = (view: ReactNode): ReactNode => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
        <GtkButton label="Before" />
        {view}
        <GtkButton label="After" />
    </GtkBox>
);

const findText = (widget: Gtk.Widget | null | undefined): string | null => {
    if (widget instanceof Gtk.Button || widget instanceof Gtk.Label) {
        return widget.getLabel();
    }

    return widget ? findText(widget.getFirstChild()) : null;
};

const getFocusedText = (): string | null => findText(screen.getByText("Before").getRoot()?.getFocus());

const tabFrom = async (label: string, presses: number, isShiftHeld = false): Promise<(string | null)[]> => {
    const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: label });
    const focused: (string | null)[] = [];
    button.grabFocus();

    for (let press = 0; press < presses; press++) {
        await userEvent.tab(button, { isShiftHeld });
        focused.push(getFocusedText());
    }

    return focused;
};

describe.runIf(future.v3UseGlitter)("the keyboard focus in a list view", () => {
    it("goes on to the widget that the app chooses when an arrow key has no row left", async () => {
        const onKeynavFailed = vi.fn(() => screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "After" }).grabFocus());
        await render(beside(<GtkListView model={names} factory={labels()} onKeynavFailed={onKeynavFailed} />));
        await tabFrom("Before", 1);
        await userEvent.keyboard("{End}");
        expect(getFocusedText()).toBe("Grace");
        expect(onKeynavFailed).not.toHaveBeenCalled();
        await userEvent.keyboard("{ArrowDown}");
        expect(onKeynavFailed).toHaveBeenCalledOnce();
        expect(getFocusedText()).toBe("After");
    });

    it("passes a row that cannot take it", async () => {
        await render(beside(<GtkListView model={names} factory={labels((name) => name !== "Alan")} />));
        await expect(tabFrom("Before", 3)).resolves.toEqual(["Ada", "Grace", "After"]);
        await tabFrom("Before", 1);
        await userEvent.keyboard("{ArrowDown}");
        expect(getFocusedText()).toBe("Grace");
    });

    it("enters the view at its last row with Shift+Tab", async () => {
        await render(beside(<GtkListView model={names} factory={labels()} />));
        await expect(tabFrom("After", 1, true)).resolves.toEqual(["Grace"]);
    });

    it("stops at every cell of a column view", async () => {
        await render(
            beside(
                <GtkColumnView model={names}>
                    {["Name", "Mail"].map((title) => (
                        <GtkColumnViewColumn key={title} title={title} factory={buttons(title)} />
                    ))}
                </GtkColumnView>,
            ),
        );

        const focused = new Set(await tabFrom("Before", 7));
        expect([...focused]).toEqual(NAMES.flatMap((name) => [`Name of ${name}`, `Mail of ${name}`]));
    });

    it("stops at the buttons in section headers", async () => {
        await render(
            beside(
                <GtkListView
                    model={
                        <GtkNoSelection
                            model={
                                <GtkSortListModel
                                    model={<GtkStringList strings={NAMES} />}
                                    sectionSorter={<GtkCustomSorter sortFunc={compareInitials} />}
                                />
                            }
                        />
                    }
                    factory={labels()}
                    headerFactory={<ItemFactory renderItem={(item) => <GtkButton label={getInitial(item)} />} />}
                />,
            ),
        );

        await expect(tabFrom("Before", 5)).resolves.toEqual(["A", "Ada", "Alan", "G", "Grace"]);
    });
});
