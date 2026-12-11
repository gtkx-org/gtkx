import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkDragSource, GtkDropTarget, GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { type ComponentProps, createRef, type RefObject } from "react";
import { describe, expect, it } from "vitest";

type Icon = ComponentProps<typeof GtkDragSource>["icon"];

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

describe("live drag session", () => {
    it("carries a value from a drag source to a drop target under a real pointer", async () => {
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
