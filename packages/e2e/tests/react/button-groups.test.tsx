import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkCheckButton, GtkToggleButton } from "@gtkx/jsx/gtk";
import { isNativeHandleAlive } from "@gtkx/runtime/internal";
import { render } from "@gtkx/testing";
import { Component, type ComponentType, createRef, type ReactNode, type RefObject } from "react";
import { describe, expect, it } from "vitest";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

type GroupedButton = Gtk.CheckButton | Gtk.ToggleButton;
type GroupProps<T> = { ref: RefObject<T | null>; group?: T | null | undefined; active?: boolean | undefined };

/** For each button, the index of the button its `group` names, `null` for one in no group, or `"absent"`. */
type Leaders = (number | null | "absent")[];

class Boundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
    static getDerivedStateFromError(): { hasFailed: boolean } {
        return { hasFailed: true };
    }

    override state = { hasFailed: false };

    override render(): ReactNode {
        return this.state.hasFailed ? null : this.props.children;
    }
}

const mounted = <T,>(ref: RefObject<T | null> | undefined): T => {
    if (ref?.current == null) {
        throw new Error("The button is not mounted");
    }

    return ref.current;
};

const deselects = (selected: GroupedButton, other: GroupedButton): boolean => {
    selected.setActive(false);
    other.setActive(true);
    selected.setActive(true);
    const isDeselected = !other.getActive();
    other.setActive(false);

    return isDeselected;
};

/** For each button, the indices of the others that selecting it deselects. */
const findGroups = (buttons: GroupedButton[]): number[][] =>
    buttons.map((button) =>
        buttons.flatMap((other, index) => (other !== button && deselects(button, other) ? [index] : [])),
    );

function testGroups<T extends GroupedButton>(
    Button: ComponentType<GroupProps<T>>,
    joins: { write: string; join: (button: T, group: T) => void }[],
): void {
    const renderButtons = async (
        ...steps: Leaders[]
    ): Promise<{ buttons: T[]; refs: RefObject<T | null>[]; update: (leaders: Leaders) => Promise<void> }> => {
        const refs = Array.from({ length: steps[0]?.length ?? 0 }, createRef<T>);
        const view = (leaders: Leaders): ReactNode => (
            <GtkBox>
                {refs.map((ref, index) => {
                    const leader = leaders[index];

                    return leader === "absent" ? null : (
                        <Button
                            key={index}
                            ref={ref}
                            group={typeof leader === "number" ? mounted(refs[leader]) : undefined}
                        />
                    );
                })}
            </GtkBox>
        );
        const { rerender } = await render(
            view(refs.map((_, index) => (steps[0]?.[index] === "absent" ? "absent" : null))),
        );

        for (const step of steps) {
            await rerender(view(step));
        }

        return {
            buttons: refs.flatMap((ref) => ref.current ?? []),
            refs,
            update: (leaders) => rerender(view(leaders)),
        };
    };

    it("follows only its new group after its group prop changes", async () => {
        const { buttons } = await renderButtons([null, null, 0], [null, null, 1]);

        expect(findGroups(buttons)).toEqual([[], [2], [1]]);
    });

    it("leaves its group when its group prop is removed", async () => {
        const { buttons } = await renderButtons([null, 0, 0], [null, 0, null]);

        expect(findGroups(buttons)).toEqual([[1], [0], []]);
    });

    it("stays in its group when its group prop is another button of it", async () => {
        const { buttons } = await renderButtons([null, 0, 0], [null, 2, 0], [null, 0, 0]);

        expect(findGroups(buttons)).toEqual([
            [1, 2],
            [0, 2],
            [0, 1],
        ]);
    });

    it.each<{ change: string; steps: Leaders[]; groups: number[][] }>([
        {
            change: "the others name the last one instead",
            steps: [
                [null, 0, 0],
                [2, 2, null],
            ],
            groups: [
                [1, 2],
                [0, 2],
                [0, 1],
            ],
        },
        {
            change: "the others name the first one instead",
            steps: [
                [2, 2, null],
                [null, 0, 0],
            ],
            groups: [
                [1, 2],
                [0, 2],
                [0, 1],
            ],
        },
        {
            change: "the one a button names moves after it",
            steps: [
                [null, null, null, 0],
                [1, 2, null, null],
            ],
            groups: [[1, 2], [0, 2], [0, 1], []],
        },
        {
            change: "a chain of them changes",
            steps: [
                [null, null, null, 2],
                [2, 0, 3, null],
            ],
            groups: [
                [1, 2, 3],
                [0, 2, 3],
                [0, 1, 3],
                [0, 1, 2],
            ],
        },
        {
            change: "only the one they name moves",
            steps: [
                [null, 0, 1, null],
                [3, 0, 1, null],
            ],
            groups: [
                [1, 2, 3],
                [0, 2, 3],
                [0, 1, 3],
                [0, 1, 2],
            ],
        },
        {
            change: "only the one they name leaves",
            steps: [
                [2, 0, null],
                [null, 0, null],
            ],
            groups: [[1], [0], []],
        },
        {
            change: "two of three swap roles",
            steps: [
                [2, 0, null],
                [null, 0, 0],
            ],
            groups: [
                [1, 2],
                [0, 2],
                [0, 1],
            ],
        },
        {
            change: "the one they name is removed",
            steps: [
                [null, 0, 0, null],
                ["absent", null, 1, 1],
            ],
            groups: [
                [1, 2],
                [0, 2],
                [0, 1],
            ],
        },
        {
            change: "a new one refers to one that moves",
            steps: [
                ["absent", null, null, 2],
                [3, null, null, 1],
            ],
            groups: [[1, 3], [0, 3], [], [0, 1]],
        },
    ])("groups the buttons as their props say when, in one commit, $change", async ({ steps, groups }) => {
        const { buttons } = await renderButtons(...steps);

        expect(findGroups(buttons)).toEqual(groups);
    });

    it.each<{ order: string; propsFor: (group: T | null, isActive: boolean) => Omit<GroupProps<T>, "ref"> }>([
        { order: "group comes first", propsFor: (group, active) => ({ group, active }) },
        { order: "active comes first", propsFor: (group, active) => ({ active, group }) },
    ])(
        "deselects only the button of its new group when it moves and becomes active and $order",
        async ({ propsFor }) => {
            const refs = [createRef<T>(), createRef<T>(), createRef<T>()] as const;
            const [old, next, moved] = refs;
            const view = (group: RefObject<T | null>, isActive: boolean): ReactNode => (
                <GtkBox>
                    <Button ref={old} />
                    <Button ref={next} />
                    <Button ref={moved} {...propsFor(group.current, isActive)} />
                </GtkBox>
            );
            const { rerender } = await render(view(old, false));
            await rerender(view(old, false));
            mounted(old).setActive(true);
            mounted(next).setActive(true);
            await rerender(view(next, true));

            expect(refs.map((ref) => mounted(ref).getActive())).toEqual([true, false, true]);
        },
    );

    it.each([
        { order: "before", isFirst: true },
        { order: "after", isFirst: false },
    ])("is deselected by a button that becomes active $order it in the group it moves to", async ({ isFirst }) => {
        const [old, next, moved] = [createRef<T>(), createRef<T>(), createRef<T>()];
        const view = (group: RefObject<T | null>, isActive: boolean): ReactNode => (
            <GtkBox>
                <Button ref={old} />
                {isFirst && <Button key="next" ref={next} active={isActive} />}
                <Button ref={moved} group={group.current} />
                {!isFirst && <Button key="next" ref={next} active={isActive} />}
            </GtkBox>
        );
        const { rerender } = await render(view(old, false));
        await rerender(view(old, false));
        mounted(moved).setActive(true);
        await rerender(view(next, true));

        expect([old, next, moved].map((ref) => mounted(ref).getActive())).toEqual([false, true, false]);
    });

    it("deselects the button of the group that the one it names moves to", async () => {
        const [target, named, follower] = [createRef<T>(), createRef<T>(), createRef<T>()];
        const view = (hasMoved: boolean): ReactNode => (
            <GtkBox>
                <Button ref={target} />
                <Button ref={named} group={hasMoved ? target.current : null} />
                <Button ref={follower} group={named.current} active={hasMoved} />
            </GtkBox>
        );
        const { rerender } = await render(view(false));
        await rerender(view(false));
        mounted(target).setActive(true);
        await rerender(view(true));

        expect([target, named, follower].map((ref) => mounted(ref).getActive())).toEqual([false, false, true]);
    });

    it("deselects the active button of the group it mounts active into", async () => {
        const [selected, added] = [createRef<T>(), createRef<T>()];
        const view = (isAdded: boolean): ReactNode => (
            <GtkBox>
                <Button ref={selected} />
                {isAdded && <Button ref={added} group={selected.current} active />}
            </GtkBox>
        );
        const { rerender } = await render(view(false));
        mounted(selected).setActive(true);
        await rerender(view(true));

        expect([selected, added].map((ref) => mounted(ref).getActive())).toEqual([false, true]);
    });

    it.each([
        { state: "its active prop keeps it active", active: true },
        { state: "the user activated it", active: undefined },
    ])("deselects the active button of the group it moves to while $state", async ({ active }) => {
        const [old, next, moved] = [createRef<T>(), createRef<T>(), createRef<T>()];
        const view = (group: RefObject<T | null>): ReactNode => (
            <GtkBox>
                <Button ref={old} />
                <Button ref={next} />
                <Button ref={moved} group={group.current} active={active} />
            </GtkBox>
        );
        const { rerender } = await render(view(old));
        await rerender(view(old));
        mounted(next).setActive(true);
        mounted(moved).setActive(true);
        await rerender(view(next));

        expect([old, next, moved].map((ref) => mounted(ref).getActive())).toEqual([false, false, true]);
    });

    it("passes the error of a group of the wrong type to the nearest error boundary", async () => {
        const ref = createRef<T>();
        const view = (props: object): ReactNode => (
            <Boundary>
                <Button ref={ref} {...props} />
            </Boundary>
        );
        const { rerender } = await render(view({}));
        expect(ref.current).not.toBeNull();
        await rerender(view({ group: new Gtk.Box() }));

        expect(ref.current).toBeNull();
    });

    it.each(joins)("follows only its new group after $write", async ({ join }) => {
        const { buttons, refs } = await renderButtons([null, null, 0]);
        join(mounted(refs[2]), mounted(refs[1]));

        expect(findGroups(buttons)).toEqual([[], [2], [1]]);
    });

    it("is finalized after a move, and so are the buttons of its old group unmounted later", async () => {
        const { refs, update } = await renderButtons([null, 0, 0, null], [null, 0, 3, null]);
        const witnesses = refs.map((ref) => finalizationWitness(mounted(ref)));
        const areAlive = (): boolean[] => witnesses.map(isNativeHandleAlive);

        await update([null, 0, "absent", null]);
        await gcUntil(() => areAlive()[2] === false);
        expect(areAlive()).toEqual([true, true, false, true]);
        expect(findGroups([mounted(refs[0]), mounted(refs[1]), mounted(refs[3])])).toEqual([[1], [0], []]);

        const empty: Leaders = ["absent", "absent", "absent", "absent"];
        await update(empty);
        // React keeps the props of the previous render, and the button they name, until the next one.
        await update(empty);
        await gcUntil(() => !areAlive().includes(true));
        expect(areAlive()).toEqual([false, false, false, false]);
    });
}

describe("GtkCheckButton", () => {
    testGroups<Gtk.CheckButton>(GtkCheckButton, [
        {
            write: "setGroup",
            join: (button, group) => {
                button.setGroup(group);
            },
        },
        {
            write: "setProperty",
            join: (button, group) => {
                GObject.setProperty(button, "group", group);
            },
        },
    ]);
});

describe("GtkToggleButton", () => {
    testGroups<Gtk.ToggleButton>(GtkToggleButton, [
        {
            write: "setGroup",
            join: (button, group) => {
                button.setGroup(group);
            },
        },
        {
            write: "setProperty",
            join: (button, group) => {
                GObject.setProperty(button, "group", group);
            },
        },
    ]);
});
