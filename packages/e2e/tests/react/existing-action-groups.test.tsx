import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GSimpleAction, GSimpleActionGroup } from "@gtkx/jsx/gio";
import { GtkApplication, GtkApplicationWindow, GtkBox, GtkButton, GtkWindow } from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { render, screen, userEvent } from "@gtkx/testing";
import { createRef, type ReactNode, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { createAppIdFactory } from "../helpers/unique-name.js";

type PlayerProps = { actionGroups?: Parameters<typeof GtkBox>[0]["actionGroups"]; children?: ReactNode };

const uniqueAppId = createAppIdFactory("org.gtkx.actiongroups");

const groupWith = (name: string): { group: Gio.SimpleActionGroup; run: () => void } => {
    const group = new Gio.SimpleActionGroup();
    const action = new Gio.SimpleAction({ name });
    const run = vi.fn<() => void>();

    action.on("activate", () => {
        run();
    });

    group.addAction(action);

    return { group, run };
};

describe("Action groups that already exist", () => {
    const box = createRef<Gtk.Box>();

    const Player = ({ actionGroups, children }: PlayerProps) => (
        <GtkBox ref={box} actionGroups={actionGroups}>
            {children}
        </GtkBox>
    );

    const canRun = (name: string): boolean | undefined => box.current?.activateAction(name, null);

    it("runs the actions of a group from a descendant's button", async () => {
        const { group, run } = groupWith("pause");

        await render(
            <Player actionGroups={{ player: group }}>
                <GtkButton label="Pause" actionName="player.pause" />
            </Player>,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Pause" }));
        expect(run).toHaveBeenCalledOnce();
    });

    it("follows the groups and prefixes of the object", async () => {
        const first = groupWith("pause");
        const second = groupWith("pause");
        const { rerender } = await render(<Player actionGroups={{ player: first.group }} />);
        await rerender(<Player actionGroups={{ player: second.group, track: first.group }} />);
        expect(canRun("player.pause")).toBe(true);
        expect(first.run).not.toHaveBeenCalled();
        expect(second.run).toHaveBeenCalledOnce();
        expect(canRun("track.pause")).toBe(true);
        expect(first.run).toHaveBeenCalledOnce();
        await rerender(<Player actionGroups={{ player: null, track: first.group }} />);
        expect(canRun("player.pause")).toBe(false);
        expect(canRun("track.pause")).toBe(true);
        await rerender(<Player />);
        expect(canRun("track.pause")).toBe(false);
    });

    it("keeps the group of an element that takes over a prefix, and gives it back", async () => {
        const existing = groupWith("pause");
        const onActivate = vi.fn<() => void>();
        const { rerender } = await render(<Player actionGroups={{ player: existing.group }} />);

        await rerender(
            <Player
                actionGroups={
                    <GSimpleActionGroup
                        prefix="player"
                        actions={<GSimpleAction name="pause" onActivate={onActivate} />}
                    />
                }
            />,
        );

        expect(canRun("player.pause")).toBe(true);
        expect(onActivate).toHaveBeenCalledOnce();
        await rerender(<Player actionGroups={{ player: existing.group }} />);
        expect(canRun("player.pause")).toBe(true);
        expect(existing.run).toHaveBeenCalledOnce();
        expect(onActivate).toHaveBeenCalledOnce();
    });

    it("runs the actions of a document window from another window", async () => {
        const onSave = vi.fn<() => void>();

        const Editor = ({ applicationId }: { applicationId: string }) => {
            const [documentWindow, setDocumentWindow] = useState<Gtk.ApplicationWindow | null>(null);

            return (
                <GtkApplication applicationId={applicationId} flags={Gio.ApplicationFlags.NON_UNIQUE}>
                    <GtkApplicationWindow
                        ref={setDocumentWindow}
                        title="Document"
                        actions={<GSimpleAction name="save" onActivate={onSave} />}
                    />
                    <GtkWindow title="Inspector" actionGroups={{ win: documentWindow }}>
                        <GtkButton label="Save" actionName="win.save" />
                    </GtkWindow>
                </GtkApplication>
            );
        };

        await render(<Editor applicationId={uniqueAppId()} />, { container: rootElement });
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" }));
        expect(onSave).toHaveBeenCalledOnce();
    });
});
