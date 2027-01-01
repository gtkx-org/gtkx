import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkEventControllerLegacy, GtkGestureClick, GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen, waitFor } from "@gtkx/testing";
import { closeDisplayPointer, getAim, openDisplayPointer, reach, setButton } from "@gtkx/testing/internal";
import { createRef } from "react";
import { describe, expect, it } from "vitest";

describe("real input events", () => {
    it("passes pointer events to a GtkEventControllerLegacy handler", async () => {
        let origin: [number, number] | undefined;
        const offsets: [number, number][] = [];

        const onEvent = (event: Gdk.Event): boolean => {
            if (event.getEventType() === Gdk.EventType.MOTION_NOTIFY) {
                const [, x, y] = event.getPosition();
                origin ??= [x, y];
                offsets.push([x - origin[0], y - origin[1]]);
            }

            return false;
        };

        await render(<GtkLabel label="Pointer" vexpand controllers={<GtkEventControllerLegacy onEvent={onEvent} />} />);
        const label = screen.getByText("Pointer");
        const pointer = await openDisplayPointer();

        try {
            for (const step of [0, 1, 2]) {
                await reach(
                    pointer,
                    getAim(label, {
                        x: label.getWidth() / 2 + step * 10,
                        y: label.getHeight() / 2 + step * 5,
                    }),
                );

                await waitFor(() => expect(offsets).toHaveLength(step));
            }
        } finally {
            await closeDisplayPointer(pointer, label.getDisplay());
        }

        expect(offsets).toEqual([
            [0, 0],
            [10, 5],
        ]);
    });

    it("lets a gesture claim the null sequence of a pointer press", async () => {
        const gesture = createRef<Gtk.GestureClick>();
        const states: (Gtk.EventSequenceState | boolean | undefined)[] = [];

        const onPressed = (): void => {
            states.push(
                gesture.current?.getSequenceState(null),
                gesture.current?.setSequenceState(null, Gtk.EventSequenceState.CLAIMED),
                gesture.current?.getSequenceState(null),
            );
        };

        await render(
            <GtkLabel label="Pointer" controllers={<GtkGestureClick ref={gesture} onPressed={onPressed} />} />,
        );

        const label = screen.getByText("Pointer");
        const pointer = await openDisplayPointer();

        try {
            await reach(pointer, getAim(label, { x: label.getWidth() / 2, y: label.getHeight() / 2 }));
            await setButton(pointer, label.getDisplay(), true);
            await setButton(pointer, label.getDisplay(), false);
        } finally {
            await closeDisplayPointer(pointer, label.getDisplay());
        }

        expect(states).toEqual([Gtk.EventSequenceState.NONE, true, Gtk.EventSequenceState.CLAIMED]);
    });
});
