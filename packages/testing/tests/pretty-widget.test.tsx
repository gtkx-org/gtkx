import type * as GObject from "@gtkx/gi/gobject";
import type { AnyClass } from "@gtkx/utils";
import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwActionRow, AdwPasswordEntryRow } from "@gtkx/jsx/adw";
import { GMenu } from "@gtkx/jsx/gio";
import {
    GtkBox,
    GtkButton,
    GtkCheckButton,
    GtkEntry,
    GtkExpander,
    GtkLabel,
    GtkListBox,
    GtkMenuButton,
    GtkPasswordEntry,
    GtkToggleButton,
} from "@gtkx/jsx/gtk";
import { registerClass } from "@gtkx/runtime";
import { getHandle, wrapHandle } from "@gtkx/runtime/internal";
import { prettyRoles, prettyWidget, render, screen, userEvent } from "@gtkx/testing";
import { useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import { VBox } from "./widget-fixtures.js";

const SECRET = "hunter2-secret";
const ANONYMOUS_TYPE_NAME = "GtkxAnonymousTagProbe";
const AnonymousBox = registerClass(class extends Gtk.Box {}, { typeName: ANONYMOUS_TYPE_NAME });

const wrapAs = <T extends object>(object: GObject.Object, cls: AnyClass<T>): T => wrapHandle(getHandle(object), cls);

const openMenuPopover = async (): Promise<Gtk.Widget> => {
    await render(
        <GtkMenuButton
            tooltipText="Main Menu"
            menuModel={<GMenu items={[{ label: "New Task", action: "win.missing" }]} />}
        />,
    );

    await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Main Menu" }));
    const item = await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "New Task" });

    for (let ancestor = item.getParent(); ancestor !== null; ancestor = ancestor.getParent()) {
        if (ancestor instanceof Gtk.Popover) {
            return ancestor;
        }
    }

    throw new Error("The menu item is not inside a popover");
};

const printTree = (widget: Gtk.Widget): string => prettyWidget(widget, { shouldHighlight: false });

class UnregisteredButton extends Gtk.Button {}

describe("prettyWidget", () => {
    it("summarizes descendants past maxDepth and renders them in full otherwise", async () => {
        const { container } = await render(
            <VBox>
                <VBox>
                    <GtkButton label="Deep" />
                </VBox>
            </VBox>,
        );

        const shallow = prettyWidget(container, { maxDepth: 1 });
        expect(shallow).toContain("child widget");
        expect(shallow).toContain("hidden");
        expect(shallow).not.toContain("Deep");
        expect(prettyWidget(container)).toContain("Deep");
    });

    it("names widgets that have no generated wrapper class after their own GType", async () => {
        const dump = prettyWidget(await openMenuPopover(), { shouldHighlight: false });
        expect(dump).toContain("<GtkModelButton");
        expect(dump).toContain("</GtkModelButton>");
        expect(dump).toContain("<GtkPopoverContent");
        expect(dump).not.toContain("< ");
        expect(dump).not.toContain("</>");
    });

    it("names a widget whose registered wrapper class is anonymous by its GType", () => {
        const dump = prettyWidget(new AnonymousBox(), { shouldHighlight: false });
        expect(dump).toContain(`<${ANONYMOUS_TYPE_NAME}`);
        expect(dump).not.toContain("< ");
    });

    it("names an instance wrapped as a class with no GType after that class", async () => {
        await render(<GtkButton label="Wrapped" />);
        const button = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Wrapped" });
        const dump = prettyWidget(wrapAs(button, UnregisteredButton), { shouldHighlight: false });
        expect(dump).toContain("<UnregisteredButton");
        expect(dump).toContain("</UnregisteredButton>");
    });

    it("prints a row whose title is not valid markup without the title", async () => {
        const { container } = await render(
            <GtkListBox>
                <AdwActionRow title="R&D" />
                <AdwActionRow title="Sales" />
            </GtkListBox>,
        );

        const tree = printTree(container);
        expect(tree).toContain("Sales");
        expect(tree).not.toContain("R&D");
    });
});

describe("password fields in the widget tree", () => {
    it("print the buttons of an Adwaita password row, and its text neither hidden nor revealed", async () => {
        const { container } = await render(
            <GtkListBox>
                <AdwPasswordEntryRow title="Password" text={SECRET} suffix={<GtkButton label="Generate" />} />
            </GtkListBox>,
        );

        const hidden = printTree(container);
        expect(hidden).toContain("Password");
        expect(hidden).toContain("Generate");
        expect(hidden).not.toContain(SECRET);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Show Password" }));
        expect(printTree(container)).toContain("Generate");
        expect(printTree(container)).not.toContain(SECRET);
    });

    it("print the icons of an entry that hides its text, and not the text", async () => {
        await render(
            <VBox>
                <GtkPasswordEntry name="password" text={SECRET} showPeekIcon />
                <GtkEntry name="token" text={SECRET} visibility={false} secondaryIconName="edit-clear-symbolic" />
            </VBox>,
        );

        for (const tree of ["password", "token"].map((name) => printTree(screen.getByName(name)))) {
            expect(tree).toContain("<Image");
            expect(tree).not.toContain(SECRET);
        }
    });
});

describe("accessible attributes in the widget tree", () => {
    const renderForm = () =>
        render(
            <VBox>
                <GtkButton name="unnamed" iconName="edit-delete-symbolic" />
                <GtkButton name="named" iconName="edit-delete-symbolic" accessibleLabel="Delete" />
                <GtkButton name="labelled" label="Save" />
                <GtkEntry
                    name="user"
                    accessibleLabel="User"
                    accessibleDescription="Enter a user name"
                    accessibleInvalid={Gtk.AccessibleInvalidState.TRUE}
                    accessibleRequired
                />
                <GtkCheckButton name="follow" label="Follow" active />
                <GtkToggleButton name="pause" label="Pause" />
                <GtkExpander name="advanced" label="Advanced" expanded />
            </VBox>,
        );

    const printTag = (name: string): string | undefined => printTree(screen.getByName(name)).split("\n")[0];

    it.skipIf(future.v3AccessibleTreeAttributes)("are left out without the flag", async () => {
        await renderForm();
        expect(printTag("named")).toBe('<Button name="named" role="button">');
        expect(printTag("user")).toBe('<Entry name="user" role="text_box">');
        expect(printTag("follow")).toBe('<CheckButton name="follow" role="checkbox">');
    });

    it.runIf(future.v3AccessibleTreeAttributes)("print names, descriptions and states that are set", async () => {
        await renderForm();
        expect(printTag("unnamed")).toBe('<Button name="unnamed" role="button">');
        expect(printTag("named")).toBe('<Button accessible-name="Delete" name="named" role="button">');

        expect(printTag("user")).toBe(
            '<Entry accessible-description="Enter a user name" accessible-invalid="true" accessible-name="User" ' +
                'accessible-required="true" name="user" role="text_box">',
        );

        expect(printTag("follow")).toBe('<CheckButton accessible-checked="true" name="follow" role="checkbox">');
        expect(printTag("pause")).toBe('<ToggleButton name="pause" role="toggle_button">');
        expect(printTag("advanced")).toContain('accessible-expanded="true"');
    });

    it.runIf(future.v3AccessibleTreeAttributes)("print dots for a password that a field shows", async () => {
        const Account = (): ReactNode => {
            const [field, setField] = useState<Gtk.PasswordEntry | null>(null);

            return (
                <VBox>
                    <GtkPasswordEntry ref={setField} text={SECRET} showPeekIcon />
                    <GtkButton name="copy" label="Copy" accessibleDescribedBy={field ? [field] : undefined} />
                </VBox>
            );
        };

        const { container } = await render(<Account />);
        const hidden = printTag("copy");
        expect(hidden).toContain("accessible-description");
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Show Text" }));
        expect(screen.getByName("copy")).toHaveAccessibleDescription(SECRET);
        expect(printTag("copy")).toBe(hidden);
        expect(printTree(container)).not.toContain(SECRET);
    });

    it.runIf(future.v3AccessibleTreeAttributes)("print a name once when it is the text of the widget", async () => {
        await renderForm();
        const tree = printTree(screen.getByName("labelled"));
        expect(tree.match(/Save/g)).toHaveLength(2);
        expect(tree).not.toContain("accessible-name");
    });
});

describe("widget snapshots", () => {
    it("serialize a widget as its widget tree", async () => {
        const { container } = await render(<GtkLabel>Saved</GtkLabel>);

        expect(container).toMatchInlineSnapshot(`
          <Window name="GtkWindow" role="window">
            <Bin name="AdwBin" role="generic">
              <Box name="GtkBox" role="generic">
                <Label name="GtkLabel" role="label">
                  Saved
                </Label>
              </Box>
            </Bin>
          </Window>
        `);
    });

    it("close a widget with no text or children in its opening tag", async () => {
        const { container } = await render(
            <VBox>
                <GtkBox />
                <GtkLabel>Saved</GtkLabel>
            </VBox>,
        );

        expect(container).toMatchInlineSnapshot(`
          <Window name="GtkWindow" role="window">
            <Bin name="AdwBin" role="generic">
              <Box name="GtkBox" role="generic">
                <Box name="GtkBox" role="generic">
                  <Box name="GtkBox" role="generic" />
                  <Label name="GtkLabel" role="label">
                    Saved
                  </Label>
                </Box>
              </Box>
            </Bin>
          </Window>
        `);
    });
});

describe("prettyRoles", () => {
    it("names widgets with no generated wrapper class next to their role", async () => {
        const output = prettyRoles(await openMenuPopover());
        expect(output).toContain('<GtkModelButton role="menu_item">');
        expect(output).toContain('<GtkPopoverContent role="generic">');
    });
});
