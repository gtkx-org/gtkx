import type * as Gtk from "@gtkx/gi/gtk";
import type { DropOptions, HeldDrag } from "@gtkx/testing";
import type { TestingModule } from "./testing-loader.js";

type DropPoint = Pick<DropOptions, "x" | "y">;
type DropReport = { isDropped: boolean };
type DragAndDropOutcome = { isHeld: true } | DropReport;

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

const continueDrag = async (
    { moveTo, released, report }: PausedDrag,
    target: Gtk.Accessible,
    at: DropPoint,
    shouldHold: boolean,
): Promise<DragAndDropOutcome> => {
    const moved = moveTo(target, at);
    const [{ status }] = await Promise.allSettled([moved]);

    if (shouldHold && status === "fulfilled") {
        return { isHeld: true };
    }

    pausedDrag = null;
    released.resolve(moved);

    return report;
};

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
