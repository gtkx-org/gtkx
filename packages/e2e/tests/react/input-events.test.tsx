import * as Gdk from "@gtkx/gi/gdk";
import { GtkEventControllerLegacy, GtkLabel } from "@gtkx/jsx/gtk";
import { render, waitFor } from "@gtkx/testing";
import { describe, expect, it } from "vitest";
import { movePointer } from "../helpers/pointer.js";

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

        for (const step of [0, 1, 2]) {
            movePointer(step * 10, step * 5);
            await waitFor(() => expect(offsets).toHaveLength(step));
        }

        expect(offsets).toEqual([
            [0, 0],
            [10, 5],
        ]);
    });
});
