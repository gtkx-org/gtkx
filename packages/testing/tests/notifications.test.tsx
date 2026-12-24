import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { GSimpleAction } from "@gtkx/jsx/gio";
import { GtkApplication, GtkApplicationWindow, GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { rootElement, useApplication } from "@gtkx/react";
import { cleanup, findNotification, queryNotification, render, screen, userEvent } from "@gtkx/testing";
import { useState } from "react";
import { describe, expect, it } from "vitest";

const NOTIFICATIONS_NAME = "org.freedesktop.Notifications";

const ownNotificationsName = (): Promise<{ outcome: "acquired" | "lost"; release: () => void }> =>
    new Promise((resolve) => {
        const owner = Gio.busOwnName(
            Gio.BusType.SESSION,
            NOTIFICATIONS_NAME,
            Gio.BusNameOwnerFlags.ALLOW_REPLACEMENT | Gio.BusNameOwnerFlags.REPLACE,
            null,
            () => {
                resolve({ outcome: "acquired", release: () => Gio.busUnownName(owner) });
            },
            () => {
                resolve({ outcome: "lost", release: () => Gio.busUnownName(owner) });
            },
        );
    });

const readServerName = async (): Promise<string> => {
    const connection = await Gio.busGet(Gio.BusType.SESSION);
    const reply = await connection.call(
        NOTIFICATIONS_NAME,
        "/org/freedesktop/Notifications",
        NOTIFICATIONS_NAME,
        "GetServerInformation",
        null,
        null,
        Gio.DBusCallFlags.NONE,
        -1,
    );
    const [name] = reply.deepUnpack<"(ssss)">();

    return name;
};

const Mention = () => {
    const application = useApplication();

    const notify = (id: string) => {
        const notification = Gio.Notification.new("Mention in #random");
        notification.setBody("@you can you look at this?");
        notification.setDefaultActionAndTarget("app.open-channel", GLib.Variant.newString("random"));
        notification.addButton("Mark as read", "app.mark-read");
        application.sendNotification(id, notification);
    };

    return (
        <>
            <GtkButton label="Notify" onClicked={() => notify("mention")} />
            <GtkButton label="Remind" onClicked={() => notify("reminder")} />
            <GtkButton label="Withdraw" onClicked={() => application.withdrawNotification("mention")} />
        </>
    );
};

const Chat = () => {
    const [status, setStatus] = useState("Unread");

    return (
        <GtkApplication
            actions={
                <>
                    <GSimpleAction
                        name="open-channel"
                        parameterType={GLib.VariantType.new("s")}
                        onActivate={(channel) => setStatus(`Opened #${channel?.unpack<"s">() ?? ""}`)}
                    />
                    <GSimpleAction name="mark-read" onActivate={() => setStatus("Read")} />
                </>
            }
        >
            <GtkApplicationWindow title="Chat">
                <GtkBox>
                    <Mention />
                    <GtkLabel label={status} />
                </GtkBox>
            </GtkApplicationWindow>
        </GtkApplication>
    );
};

const clickButton = (name: string): Promise<void> =>
    userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name }));

const notifyMention = async (): Promise<void> => {
    await render(<Chat />, { container: rootElement });
    await clickButton("Notify");
};

describe("notifications", () => {
    it("lets a notification daemon replace the test service and takes the name back when the daemon leaves", async () => {
        const daemon = await ownNotificationsName();
        daemon.release();

        expect(daemon.outcome).toBe("acquired");
        expect(await readServerName()).toBe("GTKX Test Notifications");
    });

    it("finds the notification an app sends", async () => {
        await notifyMention();
        const notification = await findNotification({ title: "Mention in #random" });

        expect(notification.title).toBe("Mention in #random");
        expect(notification.body).toBe("@you can you look at this?");
        expect(notification.buttons).toEqual(["Mark as read"]);
    });

    it("runs the default action when the notification is activated, and closes it", async () => {
        await notifyMention();
        const notification = await findNotification({ title: /Mention/ });
        await notification.activate();

        expect(screen.getByText("Opened #random")).toBeVisible();
        expect(await queryNotification()).toBeNull();
    });

    it("runs a button's action when that button is activated", async () => {
        await notifyMention();
        await (await findNotification()).activate("Mark as read");

        expect(screen.getByText("Read")).toBeVisible();
    });

    it("closes a dismissed notification without running an action", async () => {
        await notifyMention();
        await (await findNotification()).dismiss();

        expect(screen.getByText("Unread")).toBeVisible();
        expect(await queryNotification()).toBeNull();
    });

    it("rejects activating a button the notification does not have", async () => {
        await notifyMention();
        const notification = await findNotification();

        await expect(notification.activate("Archive")).rejects.toThrow();
    });

    it("rejects when no notification matches", async () => {
        await notifyMention();

        await expect(findNotification({ title: "Mention in #general" })).rejects.toThrow();
    });

    it("dismisses the notifications a test leaves behind during cleanup", async () => {
        await notifyMention();
        await findNotification();
        await cleanup();

        expect(await queryNotification()).toBeNull();
    });

    it("queries the notification an app has just sent", async () => {
        await notifyMention();
        const notification = await queryNotification({ title: "Mention in #random" });

        expect(notification?.body).toBe("@you can you look at this?");
        await notification?.activate("Mark as read");
        expect(screen.getByText("Read")).toBeVisible();
    });

    it("queries no notification when the app never sent a matching one", async () => {
        await notifyMention();

        expect(await queryNotification({ title: "Mention in #general" })).toBeNull();
    });

    it("queries no notification once the app withdraws it", async () => {
        await notifyMention();
        await findNotification({ title: "Mention in #random" });
        await clickButton("Withdraw");

        expect(await queryNotification({ title: "Mention in #random" })).toBeNull();
    });

    it("rejects a query that several notifications match", async () => {
        await notifyMention();
        await clickButton("Remind");

        await expect(queryNotification({ title: "Mention in #random" })).rejects.toThrow();
    });
});
