import * as Gdk from "@gtkx/gi/gdk";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gtk from "@gtkx/gi/gtk";
import { connectWayland, readWaylandString, type WaylandClient } from "@gtkx/utils";
import { randomUUID } from "node:crypto";
import { isAbsolute, join } from "node:path";
import { getConfig } from "../config.js";
import { scheduleNextFrames } from "../frame-sync.js";
import { now } from "../timers.js";
import { usageError } from "../usage-error.js";
import type { Point } from "./pointer-sequence.js";

/** A mouse added to the compositor GTK draws on, whose input reaches the app as a user's does, and its button. */
type DisplayPointer = { client: WaylandClient; seat: number; device: number; isPressed: boolean };

const POINTER_MANAGER_INTERFACE = "zwlr_virtual_pointer_manager_v1";
const TOPLEVEL_MANAGER_INTERFACE = "zwlr_foreign_toplevel_manager_v1";
const SEAT_INTERFACE = "wl_seat";
const CREATE_VIRTUAL_POINTER = 0;
const MOTION_ABSOLUTE = 1;
const BUTTON = 2;
const FRAME = 4;
const TOPLEVEL = 0;
const TITLE = 0;
const ACTIVATE = 4;
const BTN_LEFT = 0x110;
const SUBPIXELS = 256;
const NO_HEADLESS_DISPLAY =
    "userEvent.drop and userEvent.dragAndDrop move a real pointer, which needs the headless display that " +
    "@gtkx/vitest and `gtkx dev --headless` start";
const UNREACHABLE =
    "Cannot move the pointer onto the widget: another window covers that point, or it is off the display";
const NOT_POINTER_TARGET =
    "Cannot move the pointer onto the widget: a pointer at that point lands on another widget, as when the widget is " +
    "scrolled out of view or covered";

const noHeadlessDisplay = (cause?: unknown): Error => usageError(new Error(NO_HEADLESS_DISPLAY, { cause }));

const compositorSocketPath = (): string => {
    const name = process.env.WAYLAND_DISPLAY;

    if (name === undefined) {
        throw noHeadlessDisplay();
    }

    return isAbsolute(name) ? name : join(process.env.XDG_RUNTIME_DIR ?? "", name);
};

/** Adds a pointer to the headless display for one helper, which removes it with `closeDisplayPointer`. */
const openDisplayPointer = async (): Promise<DisplayPointer> => {
    const client = await connectWayland(compositorSocketPath(), () => Promise.resolve(noHeadlessDisplay()));

    try {
        const seat = client.bind(SEAT_INTERFACE, 1);
        const manager = client.bind(POINTER_MANAGER_INTERFACE, 1);
        const device = client.newId();
        client.request(manager, CREATE_VIRTUAL_POINTER, [seat, device]);
        await client.roundtrip();

        return { client, seat, device, isPressed: false };
    } catch (error) {
        client.close();
        throw noHeadlessDisplay(error);
    }
};

const getPointerDevice = (display: Gdk.Display): Gdk.Device => {
    const device = display.getDefaultSeat()?.getPointer() ?? null;

    if (device === null) {
        throw noHeadlessDisplay();
    }

    return device;
};

/** The area of the display that absolute pointer positions span: the bounds of its monitors. */
const getLayout = (display: Gdk.Display): Gdk.Rectangle => {
    const monitors = display.getMonitors();
    let layout = new Gdk.Rectangle();

    for (let index = 0; index < monitors.getNItems(); index++) {
        const monitor = monitors.getItem(index);

        if (monitor instanceof Gdk.Monitor) {
            layout = index === 0 ? monitor.getGeometry() : layout.union(monitor.getGeometry());
        }
    }

    return layout;
};

/** The point of the display nearest to one that may be off it. */
const clampToDisplay = (display: Gdk.Display, { x, y }: Point): Point => {
    const layout = getLayout(display);

    return {
        x: Math.min(Math.max(x, layout.x), layout.x + layout.width - 1),
        y: Math.min(Math.max(y, layout.y), layout.y + layout.height - 1),
    };
};

/**
 * Waits until GTK has handled the input sent so far, and the compositor the requests GTK sent in reply, such as a
 * drop target's status.
 */
const settle = async (pointer: DisplayPointer, display: Gdk.Display): Promise<void> => {
    await pointer.client.roundtrip();
    display.sync();
    await scheduleNextFrames();
    display.sync();
};

const timestamp = (): number => Math.trunc(now());

/** Moves the pointer to a point of the display, which GTK receives in Wayland's precision of 1/256 pixel. */
const moveTo = async (pointer: DisplayPointer, display: Gdk.Display, at: Point): Promise<void> => {
    const layout = getLayout(display);
    const x = at.x - layout.x;
    const y = at.y - layout.y;

    if (x < 0 || y < 0 || x >= layout.width || y >= layout.height) {
        throw usageError(new Error(UNREACHABLE));
    }

    pointer.client.request(pointer.device, MOTION_ABSOLUTE, [
        timestamp(),
        Math.round(x * SUBPIXELS),
        Math.round(y * SUBPIXELS),
        layout.width * SUBPIXELS,
        layout.height * SUBPIXELS,
    ]);
    pointer.client.request(pointer.device, FRAME, []);
    await settle(pointer, display);
};

/** Presses or releases the primary button where the pointer is. */
const setButton = async (pointer: DisplayPointer, display: Gdk.Display, isPressed: boolean): Promise<void> => {
    pointer.isPressed = isPressed;
    pointer.client.request(pointer.device, BUTTON, [timestamp(), BTN_LEFT, isPressed ? 1 : 0]);
    pointer.client.request(pointer.device, FRAME, []);
    await settle(pointer, display);
};

const nativeWidgetFor = (surface: Gdk.Surface): (Gtk.Native & Gtk.Widget) | null => {
    const native = Gtk.Native.getForSurface(surface);

    return native instanceof Gtk.Widget ? native : null;
};

/** The area of the monitor a surface is on. */
const getMonitorArea = (surface: Gdk.Surface): Gdk.Rectangle => {
    const display = surface.getDisplay();

    return display.getMonitorAtSurface(surface)?.getGeometry() ?? getLayout(display);
};

/**
 * Where the top-left corner of a toplevel probably is on the display: where Sway places a floating window, its
 * geometry, no larger than the display, centered on its monitor.
 */
const estimateOrigin = (toplevel: Gdk.Surface): Point => {
    const monitor = getMonitorArea(toplevel);
    const layout = getLayout(toplevel.getDisplay());
    const native = nativeWidgetFor(toplevel);
    const [shadowX, shadowY] = native?.getSurfaceTransform() ?? [0, 0];
    const width = Math.min(native?.getWidth() ?? toplevel.getWidth(), layout.width);
    const height = Math.min(native?.getHeight() ?? toplevel.getHeight(), layout.height);

    return {
        x: monitor.x + Math.floor((monitor.width - width) / 2) - shadowX,
        y: monitor.y + Math.floor((monitor.height - height) / 2) - shadowY,
    };
};

type SurfacePoint = { surface: Gdk.Surface; point: Point };

/** A point of a surface in the coordinates of its toplevel, by where GDK placed each popup in its parent. */
const toToplevelPoint = ({ surface, point }: SurfacePoint): SurfacePoint => {
    const parent = surface instanceof Gdk.Popup ? surface.getParent() : null;

    if (!(surface instanceof Gdk.Popup) || parent === null) {
        return { surface, point };
    }

    return toToplevelPoint({
        surface: parent,
        point: { x: point.x + surface.getPositionX(), y: point.y + surface.getPositionY() },
    });
};

const toSubpixel = (value: number): number => Math.round(value * SUBPIXELS) / SUBPIXELS;

/** The surface a widget draws on, and a point of the widget in that surface's coordinates. */
const toSurfacePoint = (widget: Gtk.Widget, point: Point): SurfacePoint => {
    const native = widget.getNative();
    const surface = native?.getSurface() ?? null;

    if (!(native instanceof Gtk.Widget) || surface === null) {
        throw usageError(new Error(UNREACHABLE));
    }

    const [, inNative] = widget.computePoint(native, new Graphene.Point(point));
    const [shadowX, shadowY] = native.getSurfaceTransform();

    return { surface, point: { x: inNative.x + shadowX, y: inNative.y + shadowY } };
};

/** Rejects unless GTK picks the widget, or a widget inside it, at the point: nothing of its window covers it. */
const requirePointerTarget = (widget: Gtk.Widget, point: Point): void => {
    const native = widget.getNative();

    if (!(native instanceof Gtk.Widget)) {
        throw usageError(new Error(UNREACHABLE));
    }

    const [, inNative] = widget.computePoint(native, new Graphene.Point(point));
    const picked = native.pick(inNative.x, inNative.y, Gtk.PickFlags.DEFAULT);

    if (picked === null || (picked !== widget && !picked.isAncestor(widget))) {
        throw usageError(new Error(NOT_POINTER_TARGET));
    }
};

/** The compositor's handles for the windows on the display, by title. */
const listWindowHandles = async ({ client }: DisplayPointer): Promise<Map<string, number>> => {
    const handles: Map<string, number> = new Map();

    const listHandle = (handle: number): void => {
        client.listen(handle, (opcode, args) => {
            if (opcode === TITLE) {
                handles.set(readWaylandString(args, 0), handle);
            }
        });
    };

    client.listen(client.bind(TOPLEVEL_MANAGER_INTERFACE, 1), (opcode, args) => {
        if (opcode === TOPLEVEL) {
            listHandle(args.readUInt32LE());
        }
    });

    await client.roundtrip();

    return handles;
};

/**
 * Raises a window over the others and activates it, as a task bar does. The compositor tells windows apart only by
 * title, so the window's surface has a unique one while its handle is looked up.
 */
const raise = async (pointer: DisplayPointer, toplevel: Gdk.Toplevel): Promise<void> => {
    const { title } = toplevel;
    const uniqueTitle = randomUUID();
    toplevel.setTitle(uniqueTitle);
    toplevel.getDisplay().sync();
    const handle = (await listWindowHandles(pointer)).get(uniqueTitle);
    toplevel.setTitle(title ?? "");

    if (handle !== undefined) {
        pointer.client.request(handle, ACTIVATE, [pointer.seat]);
    }
};

const isOnPoint = (reported: number, expected: number): boolean => Math.abs(reported - expected) < 0.5 / SUBPIXELS;

/** Where a point of a widget probably is on the display, before the pointer has gone there. */
const estimateDisplayPoint = (widget: Gtk.Widget, point: Point): Point => {
    const target = toToplevelPoint(toSurfacePoint(widget, point));
    const origin = estimateOrigin(target.surface);

    return { x: origin.x + target.point.x, y: origin.y + target.point.y };
};

/**
 * Moves the pointer onto a point of a widget and returns where that is on the display. The pointer lands on the
 * nearest point of the widget's surface that Wayland's 1/256 pixel can express: GTK receives the point exactly when
 * Wayland can express it and within 1/512 pixel otherwise, before its single-precision transforms round it into the
 * widget's coordinates. It goes where the point probably is, and then where GDK's report of the surface and point it
 * landed on puts it, which any surface of the widget's window does, as its popovers and the window share a toplevel.
 * While it misses the window, as when the window grew after Sway placed it, it goes in turn to the middle of the
 * monitor, which a window that grew still covers, and to where the point probably is. When it lands on another window
 * of the app, it raises the widget's window. While a drag is in progress, GDK reports where the drag is. Rejects when
 * the pointer does not land on the point within `actionabilityTimeout`.
 */
const reach = async (pointer: DisplayPointer, widget: Gtk.Widget, point: Point): Promise<Point> => {
    requirePointerTarget(widget, point);
    const display = widget.getDisplay();
    const device = getPointerDevice(display);
    const target = toSurfacePoint(widget, point);
    const aim = { x: toSubpixel(target.point.x), y: toSubpixel(target.point.y) };
    const monitor = getMonitorArea(target.surface);
    const middle = { x: monitor.x + monitor.width / 2, y: monitor.y + monitor.height / 2 };
    const estimate = clampToDisplay(display, estimateDisplayPoint(widget, point));
    let at = estimate;
    const deadline = now() + getConfig().actionabilityTimeout;

    for (;;) {
        await moveTo(pointer, display, at);
        const [surface, x, y] = device.getSurfaceAtPosition();

        if (surface === target.surface && isOnPoint(x, aim.x) && isOnPoint(y, aim.y)) {
            return at;
        }

        if (now() >= deadline) {
            throw usageError(new Error(UNREACHABLE));
        }

        const landed = surface === null ? null : toToplevelPoint({ surface, point: { x, y } });
        const goal = toToplevelPoint({ surface: target.surface, point: aim });

        if (landed?.surface === goal.surface) {
            at = { x: at.x + goal.point.x - landed.point.x, y: at.y + goal.point.y - landed.point.y };
        } else {
            if (landed !== null && goal.surface instanceof Gdk.Toplevel) {
                await raise(pointer, goal.surface);
            }

            at = at === estimate ? middle : estimate;
        }
    }
};

/** The corners of the display, where the pointer leaves the app when no window covers one. */
const getCorners = (display: Gdk.Display): Point[] => {
    const { x, y, width, height } = getLayout(display);

    return [
        { x, y },
        { x: x + width - 1, y },
        { x, y: y + height - 1 },
        { x: x + width - 1, y: y + height - 1 },
    ];
};

/**
 * Moves the pointer off the app's windows, to the first corner of the display no window covers, releases the button
 * there if it is still pressed, which ends a drag without a drop, and removes the pointer from the display, so that no
 * window that opens later finds it resting there.
 */
const closeDisplayPointer = async (pointer: DisplayPointer, display: Gdk.Display): Promise<void> => {
    const device = getPointerDevice(display);

    for (const corner of getCorners(display)) {
        await moveTo(pointer, display, corner);

        if (device.getSurfaceAtPosition()[0] === null) {
            break;
        }
    }

    if (pointer.isPressed) {
        await setButton(pointer, display, false);
    }

    pointer.client.close();
};

export {
    estimateDisplayPoint,
    closeDisplayPointer,
    moveTo,
    openDisplayPointer,
    getPointerDevice,
    reach,
    setButton,
    type DisplayPointer,
};
