import type * as Gio from "@gtkx/gi/gio";
import type { ReactNode } from "react";
import { StatefulAction } from "@gtkx/components";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { GSimpleActionGroup } from "@gtkx/jsx/gio";
import { GtkBox, GtkToggleButton } from "@gtkx/jsx/gtk";
import { act, render, waitFor } from "@gtkx/testing";
import { createRef, useState } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";

type Scheme = "light" | "dark";

const renderActions = async (actions: ReactNode): Promise<Gio.SimpleActionGroup> => {
    const group = createRef<Gio.SimpleActionGroup>();
    await render(<GtkBox actionGroups={<GSimpleActionGroup ref={group} prefix="note" actions={actions} />} />);

    if (group.current === null) {
        throw new Error("Expected the action group");
    }

    return group.current;
};

const PreviewToggle = ({ buttonRef }: { buttonRef: React.Ref<Gtk.ToggleButton> }): ReactNode => {
    const [preview, setPreview] = useState(false);

    return (
        <GtkBox
            actionGroups={
                <GSimpleActionGroup
                    prefix="note"
                    actions={<StatefulAction name="preview" state={preview} onStateChange={setPreview} />}
                />
            }
        >
            <GtkToggleButton ref={buttonRef} label="Preview" actionName="note.preview" />
        </GtkBox>
    );
};

describe("StatefulAction", () => {
    it("toggles a boolean state from a widget bound to the action", async () => {
        const button = createRef<Gtk.ToggleButton>();
        await render(<PreviewToggle buttonRef={button} />);
        expect(button.current?.getActive()).toBe(false);

        await act(() => {
            button.current?.activate();
        });

        await waitFor(() => {
            expect(button.current?.getActive()).toBe(true);
        });
    });

    it("keeps the rendered state when the app does not accept a request", async () => {
        const requests: boolean[] = [];

        const group = await renderActions(
            <StatefulAction name="preview" state={false} onStateChange={(state) => requests.push(state)} />,
        );

        await act(() => {
            group.activateAction("preview", null);
        });

        expect(requests).toEqual([true]);
        expect(group.getActionState("preview")?.getBoolean()).toBe(false);
    });

    it("requests the string an item passes as its target", async () => {
        const requests: Scheme[] = [];

        const draw = (scheme: Scheme): ReactNode => (
            <StatefulAction
                name="scheme"
                state={scheme}
                onStateChange={(state) => {
                    expectTypeOf(state).toEqualTypeOf<Scheme>();
                    requests.push(state);
                }}
            />
        );

        const group = await renderActions(draw("light"));

        await act(() => {
            group.activateAction("scheme", new GLib.Variant("s", "dark"));
        });

        expect(requests).toEqual(["dark"]);
        expect(group.getActionState("scheme")?.deepUnpack()).toBe("light");
    });

    it("packs and unpacks a state of the given stateType", async () => {
        const requests: number[] = [];

        const group = await renderActions(
            <StatefulAction
                name="zoom"
                stateType="i"
                state={2}
                onStateChange={(state) => {
                    expectTypeOf(state).toEqualTypeOf<number>();
                    requests.push(state);
                }}
            />,
        );

        expect(group.getActionState("zoom")?.deepUnpack()).toBe(2);

        await act(() => {
            group.activateAction("zoom", new GLib.Variant("i", 3));
        });

        expect(requests).toEqual([3]);
    });

    it("follows the state the app renders", async () => {
        const group = createRef<Gio.SimpleActionGroup>();

        const draw = (preview: boolean): ReactNode => (
            <GtkBox
                actionGroups={
                    <GSimpleActionGroup
                        ref={group}
                        prefix="note"
                        actions={<StatefulAction name="preview" state={preview} />}
                    />
                }
            />
        );

        const { rerender } = await render(draw(false));
        await rerender(draw(true));
        expect(group.current?.getActionState("preview")?.getBoolean()).toBe(true);
    });
});
