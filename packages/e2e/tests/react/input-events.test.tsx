import * as Gdk from "@gtkx/gi/gdk";
import { GtkEventControllerLegacy, GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen, waitFor } from "@gtkx/testing";
import { closeDisplayPointer, getAim, openDisplayPointer, reach } from "@gtkx/testing/internal";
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
});
