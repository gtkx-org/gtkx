import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkLinkButton, GtkNotebook, GtkNotebookPage, GtkScale } from "@gtkx/jsx/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "./criticals.js";

const clickWithControl = async (target: Gtk.Widget): Promise<void> => {
    const user = userEvent.setup();
    await user.keyboard("{Control>}");
    await user.click(target);
};

const pressAndRelease = async (target: Gtk.Widget): Promise<void> => {
    await userEvent.pointer(target, "[MouseLeft>]");
    await userEvent.pointer(target, "[/MouseLeft]");
};

/** The header of a notebook with its tabs, which GTK does not expose as an accessible object. */
const getHeader = (notebook: Gtk.Widget): Gtk.Widget => {
    const header = notebook.getFirstChild();

    if (header === null) {
        throw new TypeError("Expected the notebook to start with a header");
    }

    return header;
};

describe("presses on widgets whose own press handling reads a real event", () => {
    it.each([
        { name: "click", press: (button: Gtk.Widget) => userEvent.click(button), activations: 1 },
        { name: "double click", press: (button: Gtk.Widget) => userEvent.dblClick(button), activations: 2 },
        { name: "click with Control held", press: clickWithControl, activations: 1 },
        { name: "separate press and release", press: pressAndRelease, activations: 1 },
    ])("activates and focuses a link button by a $name without GTK criticals", async ({ press, activations }) => {
        const onActivateLink = vi.fn(() => true);
        const criticals = await collectCriticals(async () => {
            await render(
                <GtkLinkButton
                    uri="https://example.com"
                    label="Docs"
                    focusOnClick={false}
                    onActivateLink={onActivateLink}
                />,
            );
            await press(screen.getByRole(Gtk.AccessibleRole.LINK, { name: "Docs" }));
        });

        expect(criticals).toEqual([]);
        expect(onActivateLink).toHaveBeenCalledTimes(activations);
        expect(screen.getByRole(Gtk.AccessibleRole.LINK, { name: "Docs" })).toHaveFocus();
    });

    it.each([
        { name: "click with Control held", press: clickWithControl },
        { name: "separate press and release", press: pressAndRelease },
    ])("focuses a scale by a $name on the label of a mark without GTK criticals", async ({ press }) => {
        const criticals = await collectCriticals(async () => {
            await render(
                <GtkScale
                    name="volume"
                    hexpand
                    ref={(scale: Gtk.Scale | null) => scale?.addMark(0, Gtk.PositionType.BOTTOM, "Mute")}
                />,
            );
            await press(screen.getByText("Mute"));
        });

        expect(criticals).toEqual([]);
        expect(screen.getByName("volume")).toHaveFocus();
    });

    it("presses beside the tabs of a notebook with a popup menu without GTK criticals", async () => {
        const criticals = await collectCriticals(async () => {
            await render(
                <GtkNotebook name="pages" enablePopup>
                    <GtkNotebookPage tabLabel="One">
                        <GtkLabel label="First page" />
                    </GtkNotebookPage>
                </GtkNotebook>,
            );
            await pressAndRelease(getHeader(screen.getByName("pages")));
        });

        expect(criticals).toEqual([]);
    });
});
