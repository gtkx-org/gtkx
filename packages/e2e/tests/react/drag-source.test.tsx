import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkDragSource, GtkDropTarget, GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { type ComponentProps, createRef, type RefObject, useState } from "react";
import { describe, expect, it } from "vitest";

type Icon = ComponentProps<typeof GtkDragSource>["icon"];
type DropTypes = ComponentProps<typeof GtkDropTarget>["types"];

const Source = ({ icon, sourceRef }: { icon: Icon; sourceRef: RefObject<Gtk.DragSource | null> }) => (
    <GtkLabel controllers={<GtkDragSource ref={sourceRef} icon={icon} />}>Drag source</GtkLabel>
);

describe("drag source icons", () => {
    it.each([
        { name: "omitted", icon: undefined },
        { name: "null", icon: null },
        { name: "configured", icon: { hotX: 4, hotY: 6 } },
    ])("renders a source with icon $name", async ({ icon }) => {
        const sourceRef = createRef<Gtk.DragSource>();
        await render(<Source icon={icon} sourceRef={sourceRef} />);

        expect(sourceRef.current?.getWidget()).toBe(screen.getByText("Drag source"));
    });

    it("keeps the source attached when its configured icon becomes null", async () => {
        const sourceRef = createRef<Gtk.DragSource>();
        const { rerender } = await render(<Source icon={{ hotX: 4, hotY: 6 }} sourceRef={sourceRef} />);
        const source = sourceRef.current;

        expect(source?.getWidget()).toBe(screen.getByText("Drag source"));
        await rerender(<Source icon={null} sourceRef={sourceRef} />);

        expect(sourceRef.current).toBe(source);
        expect(source?.getWidget()).toBe(screen.getByText("Drag source"));
    });
});

describe("drop target types", () => {
    it("leaves the target alone when a render repeats its types", async () => {
        const targetRef = createRef<Gtk.DropTarget>();
        const board = (types: DropTypes) => <GtkBox controllers={<GtkDropTarget ref={targetRef} types={types} />} />;
        const { rerender } = await render(board([Gdk.FileList]));
        let changes = 0;
        targetRef.current?.on("notify::formats", () => {
            changes += 1;
        });

        await rerender(board([Gdk.FileList]));
        expect(changes).toBe(0);

        await rerender(board([Gdk.FileList, GObject.TYPE_STRING]));
        expect(changes).toBe(1);
    });
});

type BoardProps = {
    /** The callback of the source or the target that moves the card, which unmounts the source. */
    movesOn: "begin" | "drop";
    isAccepted: boolean;
    log: (event: string) => void;
};

const Board = ({ movesOn, isAccepted, log }: BoardProps) => {
    const [isMoved, setMoved] = useState(false);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL} homogeneous>
            <GtkBox>
                {!isMoved && (
                    <GtkLabel
                        hexpand
                        controllers={
                            <GtkDragSource
                                actions={Gdk.DragAction.MOVE}
                                onPrepare={() => Gdk.ContentProvider.newForValue("card")}
                                onDragBegin={() => {
                                    log("begin");
                                    setMoved(movesOn === "begin");
                                }}
                                onDragCancel={() => {
                                    log("cancel");

                                    return false;
                                }}
                                onDragEnd={(_drag, deleteData) => {
                                    log(`end delete=${String(deleteData)}`);
                                }}
                            />
                        }
                    >
                        Card
                    </GtkLabel>
                )}
            </GtkBox>
            <GtkLabel
                controllers={
                    <GtkDropTarget
                        types={[GObject.TYPE_STRING]}
                        actions={Gdk.DragAction.MOVE}
                        onDrop={() => {
                            log("drop");
                            setMoved(true);

                            return isAccepted;
                        }}
                    />
                }
            >
                Done
            </GtkLabel>
        </GtkBox>
    );
};

describe("live drag session", () => {
    it.each<Omit<BoardProps, "log"> & { events: string[] }>([
        { movesOn: "drop", isAccepted: true, events: ["begin", "drop", "end delete=true"] },
        { movesOn: "begin", isAccepted: true, events: ["begin", "drop", "end delete=true"] },
        { movesOn: "begin", isAccepted: false, events: ["begin", "drop", "cancel", "end delete=false"] },
    ])(
        "ends the drag of a source that unmounts on $movesOn, with the drop accepted: $isAccepted",
        async ({ movesOn, isAccepted, events: expected }) => {
            const events: string[] = [];
            const log = (event: string): void => {
                events.push(event);
            };
            await render(<Board movesOn={movesOn} isAccepted={isAccepted} log={log} />);
            const card = screen.getByText("Card");
            await userEvent.dragAndDrop(card, screen.getByText("Done"));

            expect(card).not.toBeRooted();
            expect(events).toEqual(expected);
        },
    );

    it("passes a value from a drag source to a drop target under a real pointer", async () => {
        const events: string[] = [];
        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkLabel
                    vexpand
                    controllers={
                        <GtkDragSource
                            actions={Gdk.DragAction.COPY}
                            onPrepare={() => Gdk.ContentProvider.newForValue("note")}
                            onDragBegin={() => {
                                events.push("drag-begin");
                            }}
                            onDragEnd={(_drag, deleteData) => {
                                events.push(`drag-end delete=${deleteData}`);
                            }}
                        />
                    }
                >
                    Source
                </GtkLabel>
                <GtkLabel
                    vexpand
                    controllers={
                        <GtkDropTarget
                            types={[GObject.TYPE_STRING]}
                            actions={Gdk.DragAction.COPY}
                            onEnter={() => {
                                events.push("enter");

                                return Gdk.DragAction.COPY;
                            }}
                            onDrop={(value) => {
                                events.push(`drop ${value.getString()}`);

                                return true;
                            }}
                        />
                    }
                >
                    Target
                </GtkLabel>
            </GtkBox>,
        );
        await userEvent.dragAndDrop(screen.getByText("Source"), screen.getByText("Target"));
        expect(events).toEqual(["drag-begin", "enter", "drop note", "drag-end delete=false"]);
    });
});
