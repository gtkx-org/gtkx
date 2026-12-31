import type { GtkFlowBoxProps } from "@gtkx/jsx/gtk";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkEventControllerMotion, GtkFlowBox, GtkFlowBoxChild, GtkLabel } from "@gtkx/jsx/gtk";
import { flushSync } from "@gtkx/react";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";

const NAMES = ["A", "B", "C", "D"];
const NAMES_WITHOUT_B = ["A", "C", "D"];

const Tiles = ({ names, ...props }: { names: string[] } & GtkFlowBoxProps) => (
    <GtkBox>
        <GtkButton label="Outside" />
        <GtkFlowBox {...props}>
            {names.map((name) => (
                <GtkFlowBoxChild key={name} name={name}>
                    <GtkBox>
                        <GtkLabel label={`Tile ${name}`} />
                        <GtkButton label={`Open ${name}`} />
                    </GtkBox>
                </GtkFlowBoxChild>
            ))}
        </GtkFlowBox>
    </GtkBox>
);

const tileNamed = (name: string): Gtk.Widget | null => screen.getByText(`Tile ${name}`).getAncestor(Gtk.FlowBoxChild);

const removeTileWithCursor = async (props: GtkFlowBoxProps = {}) => {
    const { rerender } = await render(<Tiles names={NAMES} {...props} />);
    await userEvent.click(screen.getByText("Tile B"));
    await userEvent.click(screen.getByText("Outside"));
    await rerender(<Tiles names={NAMES_WITHOUT_B} {...props} />);
};

describe("flow box cursor", () => {
    it.each([
        { key: "ArrowRight", props: {}, expected: "D" },
        { key: "ArrowLeft", props: {}, expected: "A" },
        { key: "ArrowDown", props: { orientation: Gtk.Orientation.VERTICAL }, expected: "D" },
        { key: "ArrowRight", props: { textDirection: Gtk.TextDirection.RTL }, expected: "A" },
    ])("moves to $expected with $key after the tile with the cursor is removed", async ({ key, props, expected }) => {
        await removeTileWithCursor(props);
        await userEvent.click(screen.getByText("Open C"));
        await userEvent.keyboard(`{${key}}`);
        expect(tileNamed(expected)).toHaveFocus();
    });

    it("toggles the focused tile after the tile with the cursor is removed", async () => {
        const onChildActivated = vi.fn((child: Gtk.FlowBoxChild) => child.getName());
        await removeTileWithCursor({ onChildActivated });
        await userEvent.click(screen.getByText("Open C"));
        onChildActivated.mockClear();
        await userEvent.keyboard("{Control>} {/Control}");
        expect(onChildActivated).toHaveReturnedWith("C");
        expect(onChildActivated).toHaveBeenCalledOnce();
    });

    it("keeps the selection and reports one move after another tile is removed", async () => {
        const onMoveCursor = vi.fn(() => false);
        const onKeynavFailed = vi.fn(() => false);
        const props = { selectionMode: Gtk.SelectionMode.MULTIPLE, onMoveCursor, onKeynavFailed };
        const { rerender } = await render(<Tiles names={NAMES} {...props} />);
        await userEvent.click(screen.getByText("Tile A"));
        await rerender(<Tiles names={NAMES_WITHOUT_B} {...props} />);
        await userEvent.keyboard("{Control>}{ArrowRight}{/Control}");
        expect(tileNamed("C")).toHaveFocus();
        expect(screen.getByText("Tile A").getAncestor(Gtk.FlowBoxChild)?.isSelected()).toBe(true);
        expect(onMoveCursor).toHaveBeenCalledOnce();
        expect(onKeynavFailed).not.toHaveBeenCalled();
    });

    it("moves on from the focused tile when the handler of the key removes the tile with the cursor", async () => {
        const Main = () => {
            const [names, setNames] = useState(NAMES);

            const removeTile = (): boolean => {
                flushSync(() => {
                    setNames(NAMES_WITHOUT_B);
                });

                return false;
            };

            return <Tiles names={names} onMoveCursor={removeTile} />;
        };

        await render(<Main />);
        await userEvent.click(screen.getByText("Tile B"));
        await userEvent.click(screen.getByText("Open C"));
        await userEvent.keyboard("{ArrowRight}");
        expect(tileNamed("D")).toHaveFocus();
    });

    it("moves on from a moved tile", async () => {
        const { rerender } = await render(<Tiles names={NAMES} />);
        await userEvent.click(screen.getByText("Tile B"));
        await rerender(<Tiles names={["A", "C", "B", "D"]} />);
        await userEvent.keyboard("{ArrowRight}");
        expect(tileNamed("D")).toHaveFocus();
    });

    it("moves on from the selected tile while the focus is outside the box", async () => {
        const boxRef = createRef<Gtk.FlowBox>();

        const tilesWithoutFocus = (names: string[]) => (
            <GtkFlowBox ref={boxRef}>
                {names.map((name) => (
                    <GtkFlowBoxChild key={name} focusable={false}>
                        <GtkLabel label={`Tile ${name}`} />
                    </GtkFlowBoxChild>
                ))}
            </GtkFlowBox>
        );

        const { rerender } = await render(tilesWithoutFocus(NAMES));
        await userEvent.click(screen.getByText("Tile C"));
        await rerender(tilesWithoutFocus(NAMES_WITHOUT_B));

        await act(() => {
            boxRef.current?.emit("move-cursor", Gtk.MovementStep.VISUAL_POSITIONS, 1, false, false);
        });

        expect(boxRef.current?.getSelectedChildren()).toEqual([tileNamed("D")]);
    });

    it("starts from the focused tile in the box rendered after a removed one", async () => {
        const { rerender } = await render(<Tiles key="first" names={NAMES} />);
        await userEvent.click(screen.getByText("Tile B"));
        await rerender(<Tiles key="second" names={NAMES} />);
        await userEvent.click(screen.getByText("Tile C"));
        await userEvent.keyboard("{ArrowRight}");
        expect(tileNamed("D")).toHaveFocus();
    });

    it("moves among the tiles added after the last one is removed", async () => {
        const { rerender } = await render(<Tiles names={["B"]} />);
        await userEvent.click(screen.getByText("Tile B"));
        await rerender(<Tiles names={[]} />);
        await rerender(<Tiles names={NAMES} />);
        await userEvent.click(screen.getByText("Open C"));
        await userEvent.keyboard("{ArrowRight}");
        expect(tileNamed("D")).toHaveFocus();
    });

    it.each([
        { removed: "A", expected: ["B", "C", "D"] },
        { removed: "B", expected: ["A", "C", "D"] },
    ])("goes on selecting with the pointer when tile $removed is removed", async ({ removed, expected }) => {
        const Main = () => {
            const [names, setNames] = useState(NAMES);

            const removeTile = (x: number): void => {
                if (x > 130) {
                    setNames(NAMES.filter((name) => name !== removed));
                }
            };

            return (
                <GtkBox
                    controllers={
                        <GtkEventControllerMotion
                            propagationPhase={Gtk.PropagationPhase.CAPTURE}
                            onMotion={removeTile}
                        />
                    }
                >
                    <GtkFlowBox selectionMode={Gtk.SelectionMode.MULTIPLE}>
                        {names.map((name) => (
                            <GtkFlowBoxChild key={name}>
                                <GtkLabel label={`Tile ${name}`} widthRequest={100} heightRequest={50} />
                            </GtkFlowBoxChild>
                        ))}
                    </GtkFlowBox>
                </GtkBox>
            );
        };

        await render(<Main />);
        await userEvent.drag(screen.getByText("Tile A"), 230, 0, { startX: 5, startY: 5, steps: 10 });
        const remaining = NAMES.filter((name) => name !== removed);
        expect(remaining.filter((name) => (tileNamed(name) as Gtk.FlowBoxChild).isSelected())).toEqual(expected);
    });
});

it("reports no index for a child that is removed from a flow box", async () => {
    const { rerender } = await render(<Tiles names={NAMES} />);
    const tile = screen.getByText("Tile B").getAncestor(Gtk.FlowBoxChild);
    expect(tile?.getIndex()).toBe(1);
    await rerender(<Tiles names={NAMES_WITHOUT_B} />);
    expect(tile?.getIndex()).toBe(-1);
});
