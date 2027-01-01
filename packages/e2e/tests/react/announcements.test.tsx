import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { useAnnouncement } from "@gtkx/react";
import { render, screen, waitFor } from "@gtkx/testing";
import { Activity, StrictMode } from "react";
import { future } from "virtual:gtkx-config";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { findAccessiblePath, openAccessibilityBus } from "../helpers/accessibility-bus.js";

type StatusProps = { text: string | null; priority?: Gtk.AccessibleAnnouncementPriority };

const POLITE = 1;
const ASSERTIVE = 2;
const announcements: [text: unknown, live: number][] = [];
let readTree: () => Promise<string | null>;

const recordAnnouncements = (bus: Gio.DBusConnection): void => {
    bus.signalSubscribe(
        null,
        "org.a11y.atspi.Event.Object",
        "Announcement",
        null,
        null,
        Gio.DBusSignalFlags.NONE,
        (...[, , , , , parameters]) => {
            const [, live, , text] = parameters.deepUnpack<"(siiva{sv})">();
            announcements.push([text.deepUnpack(), live]);
        },
    );
};

const Status = ({ text, priority }: StatusProps) => {
    useAnnouncement(text, priority);

    return <GtkLabel label={text ?? ""} />;
};

process.env.GTK_A11Y = "atspi";
process.env.AT_SPI_BUS_ADDRESS = process.env.DBUS_SESSION_BUS_ADDRESS;

beforeAll(async () => {
    const { bus, application } = await openAccessibilityBus();
    recordAnnouncements(bus);
    readTree = async () => findAccessiblePath(await application, "label");
});

beforeEach(() => {
    announcements.length = 0;
});

describe("useAnnouncement", () => {
    it("announces each change of the text, and nothing on the first render or for null", async () => {
        const { rerender } = await render(<Status text="1 result" />);
        await readTree();
        await rerender(<Status text="2 results" />);
        await rerender(<Status text="2 results" />);
        await rerender(<Status text={null} />);
        await rerender(<Status text="2 results" />);
        await rerender(<Status text="3 results" />);

        await waitFor(() => {
            expect(announcements).toEqual([
                ["2 results", POLITE],
                ["2 results", POLITE],
                ["3 results", POLITE],
            ]);
        });
    });

    it("announces with the priority of the render that changes the text", async () => {
        const { rerender } = await render(<Status text={null} />);
        await readTree();
        await rerender(<Status text="Saved" />);
        await rerender(<Status text="Saved" priority={Gtk.AccessibleAnnouncementPriority.HIGH} />);
        await rerender(<Status text="Wrong password" priority={Gtk.AccessibleAnnouncementPriority.HIGH} />);

        await waitFor(() => {
            expect(announcements).toEqual([
                ["Saved", POLITE],
                ["Wrong password", ASSERTIVE],
            ]);
        });
    });

    it("announces once in Strict Mode, and nothing for a component that mounts later", async () => {
        const { rerender } = await render(<GtkLabel label="Sign in" />, { wrapper: StrictMode });
        await readTree();
        await rerender(<Status text="Wrong password" />);
        await rerender(<Status text="Try again later" />);

        await waitFor(() => {
            expect(announcements).toEqual([["Try again later", POLITE]]);
        });
    });

    it("announces a text that changes in a hidden Activity once it is shown", async () => {
        const App = ({ isHidden, text }: { isHidden: boolean; text: string }) => (
            <Activity mode={isHidden ? "hidden" : "visible"}>
                <Status text={text} />
            </Activity>
        );

        const { rerender } = await render(<App isHidden={false} text="1 result" />);
        await readTree();
        await rerender(<App isHidden text="2 results" />);
        await rerender(<App isHidden text="3 results" />);
        await rerender(<App isHidden={false} text="3 results" />);

        await waitFor(() => {
            expect(announcements).toEqual([["3 results", POLITE]]);
        });
    });
});

describe.runIf(future.v3UseGlitter)("the announcement of a widget", () => {
    it("is made when no screen reader has read the widget", async () => {
        await render(
            <GtkBox>
                <GtkButton label="Send" />
                <GtkLabel name="status" label="Sent" />
            </GtkBox>,
        );

        screen.getByName("status").announce("Message sent", Gtk.AccessibleAnnouncementPriority.MEDIUM);

        await waitFor(() => {
            expect(announcements).toEqual([["Message sent", POLITE]]);
        });
    });
});
