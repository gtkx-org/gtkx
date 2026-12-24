import type * as Gtk from "@gtkx/gi/gtk";
import type { DropOptions, HeldDrag } from "@gtkx/testing";
import type { TestingModule } from "./testing-loader.js";

type DropPoint = Pick<DropOptions, "x" | "y">;
type DropReport = { isDropped: boolean };

/** Whether the drag is held over its target, or whether a drop target took the drop. */
type DragAndDropOutcome = { isHeld: true } | DropReport;

/** A drag that rests on a widget between two requests, and what a later one releases it with. */
type PausedDrag = Pick<HeldDrag, "moveTo"> & {
    released: PromiseWithResolvers<void>;
    report: Promise<DropReport>;
};

let pausedDrag: PausedDrag | null = null;

const startDrag = async (
    testing: TestingModule,
    source: Gtk.Accessible,
    target: Gtk.Accessible,
    at: DropPoint,
): Promise<DragAndDropOutcome> => {
    const arrived = Promise.withResolvers<HeldDrag>();
    const released = Promise.withResolvers<void>();
    const report = testing.userEventReports.dragAndDrop(source, target, {
        ...at,
        whileOver: (drag) => {
            arrived.resolve(drag);

            return released.promise;
        },
    });
    const { moveTo } = await Promise.race([arrived.promise, report.then(() => arrived.promise)]);
    pausedDrag = { moveTo, released, report };

    return { isHeld: true };
};

/** Moves the held drag onto the target and leaves it there or drops it. The drag ends when it cannot reach the target. */
const continueDrag = async (
    { moveTo, released, report }: PausedDrag,
    target: Gtk.Accessible,
    at: DropPoint,
    hold: boolean,
): Promise<DragAndDropOutcome> => {
    const moved = moveTo(target, at);
    const [{ status }] = await Promise.allSettled([moved]);

    if (hold && status === "fulfilled") {
        return { isHeld: true };
    }

    pausedDrag = null;
    released.resolve(moved);

    return report;
};

/**
 * Returns what drags the source onto the target, or without a source goes on with the drag that an earlier request
 * held. With `hold`, the drag rests on the target until a later request drops it. Throws when no drag is held to go on
 * with, or when one is and a source is given.
 */
const prepareDrag = (
    testing: TestingModule,
    source: Gtk.Accessible | null,
    target: Gtk.Accessible,
    { hold = false, ...at }: DropPoint & { hold?: boolean | undefined },
): (() => Promise<DragAndDropOutcome>) => {
    const paused = pausedDrag;

    if (source === null) {
        if (paused === null) {
            throw new Error("No drag is held, so `sourceWidgetId` must name the widget to drag.");
        }

        return () => continueDrag(paused, target, at, hold);
    }

    if (paused !== null) {
        throw new Error("A drag is held. Omit `sourceWidgetId` to move it onto the target and drop it.");
    }

    return () =>
        hold ? startDrag(testing, source, target, at) : testing.userEventReports.dragAndDrop(source, target, at);
};

export { prepareDrag };
