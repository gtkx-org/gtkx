import type * as Gio from "@gtkx/gi/gio";
import type { ComponentProps, ReactNode } from "react";
import { StatefulAction, type TypedStatefulActionProps } from "@gtkx/components";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import { GSimpleActionGroup } from "@gtkx/jsx/gio";
import { GtkBox, GtkToggleButton } from "@gtkx/jsx/gtk";
import { act, render, waitFor } from "@gtkx/testing";
import { createRef, useState } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";

type Scheme = "light" | "dark";

const PATTERNS = ["*.png", "*.jpg"];
const SETTINGS: Record<string, unknown> = { preview: true, scheme: "dark", title: "Images" };

const readSetting = <T = string,>(key: string): T => SETTINGS[key] as T;
const transform = <T = string,>(next: (previous: T) => T): T => next(SETTINGS["title"] as T);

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

const MismatchedItems = (): ReactNode => (
    // @ts-expect-error the first item of a row is a number
    <StatefulAction name="rows" stateType="a(us)" state={PATTERNS.map((pattern) => [pattern, 0])} />
);

const MissingItem = (): ReactNode => (
    // @ts-expect-error the second item of a row is missing
    <StatefulAction name="rows" stateType="a(us)" state={PATTERNS.map(() => [0])} />
);

const MismatchedNestedItems = (): ReactNode => (
    // @ts-expect-error the first item of a row is a number
    <StatefulAction name="filter" stateType="(sa(us))" state={["Images", PATTERNS.map((pattern) => [pattern, 0])]} />
);

const RowsWithoutStateType = (): ReactNode => (
    // @ts-expect-error only a boolean or a string has an inferred type
    <StatefulAction name="rows" state={PATTERNS.map((pattern) => [0, pattern])} />
);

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

    it("packs a state of mapped tuples", async () => {
        const requests: [number, string][][] = [];

        const group = await renderActions(
            <StatefulAction
                name="rows"
                stateType="a(us)"
                state={PATTERNS.map((pattern, index) => [index, pattern])}
                onStateChange={(state) => {
                    expectTypeOf(state).toEqualTypeOf<[number, string][]>();
                    requests.push(state);
                }}
            />,
        );

        expect(group.getActionState("rows")?.deepUnpack()).toEqual([
            [0, "*.png"],
            [1, "*.jpg"],
        ]);

        await act(() => {
            group.activateAction("rows", new GLib.Variant("a(us)", [[2, "*.gif"]]));
        });

        expect(requests).toEqual([[[2, "*.gif"]]]);
    });

    it("packs mapped tuples inside a tuple, an array or a dictionary", async () => {
        const group = await renderActions(
            <>
                <StatefulAction
                    name="filter"
                    stateType="(sa(us))"
                    state={["Images", PATTERNS.map((pattern) => [0, pattern])]}
                />
                <StatefulAction
                    name="groups"
                    stateType="a(sa(us))"
                    state={[["Images", PATTERNS.map((pattern) => [0, pattern])]]}
                />
                <StatefulAction
                    name="filters"
                    stateType="a{sa(us)}"
                    state={{ Images: PATTERNS.map((pattern) => [0, pattern]) }}
                />
            </>,
        );

        const rows = [
            [0, "*.png"],
            [0, "*.jpg"],
        ];

        expect(group.getActionState("filter")?.deepUnpack()).toEqual(["Images", rows]);
        expect(group.getActionState("groups")?.deepUnpack()).toEqual([["Images", rows]]);
        expect(group.getActionState("filters")?.deepUnpack()).toEqual({ Images: rows });
    });

    it("takes a state from calls whose type only the state gives", async () => {
        const group = await renderActions(
            <>
                <StatefulAction name="preview" state={readSetting("preview")} />
                <StatefulAction<Scheme> name="scheme" state={readSetting("scheme")} />
                <StatefulAction
                    name="titles"
                    stateType="(ss)"
                    state={[readSetting("title"), transform((title) => title.toUpperCase())]}
                />
                <StatefulAction name="rows" stateType="aas" state={["title"].map((key) => [readSetting(key)])} />
            </>,
        );

        expect(group.getActionState("preview")?.deepUnpack()).toBe(true);
        expect(group.getActionState("scheme")?.deepUnpack()).toBe("dark");
        expect(group.getActionState("titles")?.deepUnpack()).toEqual(["Images", "IMAGES"]);
        expect(group.getActionState("rows")?.deepUnpack()).toEqual([["Images"]]);
    });

    it("types the state from stateType", () => {
        expectTypeOf<ComponentProps<typeof StatefulAction>>().toEqualTypeOf<TypedStatefulActionProps<string>>();
        expectTypeOf(MismatchedItems).toBeFunction();
        expectTypeOf(MissingItem).toBeFunction();
        expectTypeOf(MismatchedNestedItems).toBeFunction();
        expectTypeOf(RowsWithoutStateType).toBeFunction();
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
