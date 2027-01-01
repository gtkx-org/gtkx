import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkCheckButton,
    GtkLabel,
    GtkListBox,
    GtkListView,
    GtkMenuButton,
    GtkPopover,
    GtkSearchBar,
    GtkSearchEntry,
    GtkSingleSelection,
    GtkStringList,
} from "@gtkx/jsx/gtk";
import { act, render, screen, waitFor } from "@gtkx/testing";
import { createRef, useState } from "react";
import { future } from "virtual:gtkx-config";
import { beforeAll, describe, expect, it } from "vitest";
import { findAccessiblePath, openAccessibilityBus } from "../helpers/accessibility-bus.js";
import { ItemFactory } from "../helpers/list-view-render.js";

type InterfaceName = typeof ACCESSIBLE | typeof ACTION | typeof COMPONENT | typeof HYPERTEXT | typeof SELECTION;

const ACCESSIBLE = "org.a11y.atspi.Accessible";
const ACTION = "org.a11y.atspi.Action";
const COMPONENT = "org.a11y.atspi.Component";
const HYPERTEXT = "org.a11y.atspi.Hypertext";
const SELECTION = "org.a11y.atspi.Selection";
const FOCUSED = 12;
const SHOWING = 25;

const INTERFACES = `<node>
  <interface name="org.a11y.atspi.Accessible">
    <method name="GetState">
      <arg type="au" name="states" direction="out"/>
    </method>
  </interface>
  <interface name="org.a11y.atspi.Action">
    <method name="DoAction">
      <arg type="i" name="index" direction="in"/>
      <arg type="b" name="done" direction="out"/>
    </method>
  </interface>
  <interface name="org.a11y.atspi.Component">
    <method name="GrabFocus">
      <arg type="b" name="done" direction="out"/>
    </method>
  </interface>
  <interface name="org.a11y.atspi.Hypertext">
    <method name="GetLink">
      <arg type="i" name="index" direction="in"/>
      <arg type="(so)" name="link" direction="out"/>
    </method>
  </interface>
  <interface name="org.a11y.atspi.Selection">
    <method name="GetSelectedChild">
      <arg type="i" name="index" direction="in"/>
      <arg type="(so)" name="child" direction="out"/>
    </method>
  </interface>
</node>`;

process.env.GTK_A11Y = "atspi";
process.env.AT_SPI_BUS_ADDRESS = process.env.DBUS_SESSION_BUS_ADDRESS;

describe.runIf(future.v3UseGlitter)("a screen reader", () => {
    const focused: string[] = [];
    const descendants: string[] = [];
    let connection: Awaited<ReturnType<typeof openAccessibilityBus>>;

    const open = async <Name extends InterfaceName>(role: string, name: Name) => {
        const application = await connection.application;
        const path = await findAccessiblePath(application, role);

        return Gio.createDBusProxy(application.bus, application.name, path ?? "", INTERFACES, name);
    };

    const hasState = async (accessible: { GetState: () => Promise<number[]> }, state: number): Promise<boolean> => {
        const [states = 0] = await accessible.GetState();

        return ((states >>> state) & 1) === 1;
    };

    beforeAll(async () => {
        connection = await openAccessibilityBus();

        connection.bus.signalSubscribe(
            null,
            "org.a11y.atspi.Event.Object",
            "StateChanged",
            null,
            null,
            Gio.DBusSignalFlags.NONE,
            (...[, , path, , , parameters]) => {
                const [state, isSet] = parameters.deepUnpack<"(siiva{sv})">();

                if (state === "focused" && isSet === 1) {
                    focused.push(path);
                }
            },
        );

        connection.bus.signalSubscribe(
            null,
            "org.a11y.atspi.Event.Object",
            "ActiveDescendantChanged",
            null,
            null,
            Gio.DBusSignalFlags.NONE,
            (...[, , path]) => {
                descendants.push(path);
            },
        );
    });

    it("learns about the active descendant of an entry", async () => {
        const Search = ({ current }: { current: number }) => {
            const [first, setFirst] = useState<Gtk.Button | null>(null);
            const [second, setSecond] = useState<Gtk.Button | null>(null);

            return (
                <GtkBox>
                    <GtkSearchEntry accessibleActiveDescendant={[first, second][current]} />
                    <GtkButton ref={setFirst} label="Maps" />
                    <GtkButton ref={setSecond} label="Music" />
                </GtkBox>
            );
        };

        const { rerender } = await render(<Search current={0} />);
        await open("search box", ACCESSIBLE);
        descendants.length = 0;
        await rerender(<Search current={1} />);

        await waitFor(() => {
            expect(descendants).toHaveLength(1);
        });
    });

    it("checks a check button", async () => {
        await render(<GtkCheckButton label="Agree" />);
        await expect((await open("checkbox", ACTION)).DoAction(0)).resolves.toBe(true);
        expect(screen.getByRole(Gtk.AccessibleRole.CHECKBOX)).toBeChecked();
    });

    it("moves the focus to a button", async () => {
        await render(
            <GtkBox>
                <GtkCheckButton label="Agree" />
                <GtkButton label="Send" />
            </GtkBox>,
        );

        await expect((await open("button", COMPONENT)).GrabFocus()).resolves.toBe(true);
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Send" })).toHaveFocus();
    });

    it("gets an error for a link that a label does not have", async () => {
        await render(<GtkLabel label="No links" />);
        await expect((await open("label", HYPERTEXT)).GetLink(0)).rejects.toThrow();
    });

    it("gets the selected row of a list that it has not read", async () => {
        await render(
            <GtkBox>
                <GtkSearchEntry />
                <GtkListView
                    model={<GtkSingleSelection model={<GtkStringList strings={["Maps", "Music"]} />} />}
                    factory={<ItemFactory renderItem={() => <GtkLabel label="Name" />} />}
                />
            </GtkBox>,
        );

        const [, path] = await (await open("list", SELECTION)).GetSelectedChild(0);
        expect(path).not.toBe("/org/a11y/atspi/null");
    });

    it("finds no focus on a link while the focus is elsewhere", async () => {
        await render(
            <GtkBox>
                <GtkButton name="before" label="Before" />
                <GtkLabel useMarkup label='<a href="https://gtkx.dev">Ada</a> thanked you' />
            </GtkBox>,
        );

        await act(() => screen.getByName("before").grabFocus());
        await expect(hasState(await open("link", ACCESSIBLE), FOCUSED)).resolves.toBe(false);
    });

    it("learns that the rows in a closed popover are not showing", async () => {
        const button = createRef<Gtk.MenuButton>();

        await render(
            <GtkMenuButton
                ref={button}
                popover={
                    <GtkPopover>
                        <GtkListBox>
                            <GtkLabel label="Fox" />
                        </GtkListBox>
                    </GtkPopover>
                }
            />,
        );

        await act(() => button.current?.popup());
        const row = await open("list item", ACCESSIBLE);
        await expect(hasState(row, SHOWING)).resolves.toBe(true);
        await act(() => button.current?.popdown());
        await expect(hasState(row, SHOWING)).resolves.toBe(false);
    });

    it("learns about the focus when a search bar opens for the first time", async () => {
        const Search = ({ isOpen }: { isOpen: boolean }) => (
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkSearchBar searchModeEnabled={isOpen}>
                    <GtkSearchEntry />
                </GtkSearchBar>
                <GtkButton name="message" label="Message" />
            </GtkBox>
        );

        const { rerender } = await render(<Search isOpen={false} />);
        await act(() => screen.getByName("message").grabFocus());
        await open("button", ACCESSIBLE);
        focused.length = 0;
        await rerender(<Search isOpen />);

        await waitFor(() => {
            expect(focused).not.toEqual([]);
        });
    });
});
