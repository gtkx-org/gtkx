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

/** A mouse added to the compositor GTK draws on, whose input reaches the app as a user's does, and its pressed button. */
type DisplayPointer = { client: WaylandClient; seat: number; device: number; pressed: number | null };

const POINTER_MANAGER_INTERFACE = "zwlr_virtual_pointer_manager_v1";
const TOPLEVEL_MANAGER_INTERFACE = "zwlr_foreign_toplevel_manager_v1";
const SEAT_INTERFACE = "wl_seat";
const CREATE_VIRTUAL_POINTER = 0;
const MOTION_ABSOLUTE = 1;
const BUTTON = 2;
const FRAME = 4;
const AXIS_SOURCE = 5;
const AXIS_DISCRETE = 7;
const TOPLEVEL = 0;
const TITLE = 0;
const ACTIVATE = 4;
const SUBPIXELS = 256;
const VERTICAL_AXIS = 0;
const HORIZONTAL_AXIS = 1;
const WHEEL_SOURCE = 0;
/** The length of a wheel notch in the compositor's scroll units, as libinput reports it. */
const NOTCH_LENGTH = 15;
/** The Linux input codes of the first mouse buttons, by GDK's number of the button. */
const BUTTON_CODES: Record<number, number> = {
    [Gdk.BUTTON_PRIMARY]: 0x110,
    [Gdk.BUTTON_SECONDARY]: 0x111,
    [Gdk.BUTTON_MIDDLE]: 0x112,
};
/** What GDK takes from the code of each further button, such as the back button, to number it from 8 on. */
const FURTHER_BUTTONS = 0x10b;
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

/** Whether GTK draws on a compositor that has no input devices of its own, so that a pointer added to it is no user's. */
const isHeadlessDisplay = (): boolean => process.env.WLR_BACKENDS === "headless";

/** Adds a pointer to the headless display for one helper, which removes it with `closeDisplayPointer`. */
const openDisplayPointer = async (): Promise<DisplayPointer> => {
    const client = await connectWayland(compositorSocketPath(), () => Promise.resolve(noHeadlessDisplay()));

    try {
        const seat = client.bind(SEAT_INTERFACE, 1);
        const manager = client.bind(POINTER_MANAGER_INTERFACE, 1);
        const device = client.newId();
        client.request(manager, CREATE_VIRTUAL_POINTER, [seat, device]);
        await client.roundtrip();

        return { client, seat, device, pressed: null };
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

const isOnDisplay = (display: Gdk.Display, { x, y }: Point): boolean => {
    const layout = getLayout(display);

    return x >= layout.x && y >= layout.y && x < layout.x + layout.width && y < layout.y + layout.height;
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
    if (!isOnDisplay(display, at)) {
        throw usageError(new Error(UNREACHABLE));
    }

    const layout = getLayout(display);
    pointer.client.request(pointer.device, MOTION_ABSOLUTE, [
        timestamp(),
        Math.round((at.x - layout.x) * SUBPIXELS),
        Math.round((at.y - layout.y) * SUBPIXELS),
        layout.width * SUBPIXELS,
        layout.height * SUBPIXELS,
    ]);
    pointer.client.request(pointer.device, FRAME, []);
    await settle(pointer, display);
};

const sendButton = (pointer: DisplayPointer, button: number, isPressed: boolean): void => {
    pointer.pressed = isPressed ? button : null;
    pointer.client.request(pointer.device, BUTTON, [
        timestamp(),
        BUTTON_CODES[button] ?? FURTHER_BUTTONS + button,
        isPressed ? 1 : 0,
    ]);
    pointer.client.request(pointer.device, FRAME, []);
};

/** Presses or releases a button, the primary one by default, where the pointer is. */
const setButton = async (
    pointer: DisplayPointer,
    display: Gdk.Display,
    isPressed: boolean,
    button: number = Gdk.BUTTON_PRIMARY,
): Promise<void> => {
    sendButton(pointer, button, isPressed);
    await settle(pointer, display);
};

/**
 * Clicks a button where the pointer is, as often as given. The presses are sent at once, so GTK counts them as one
 * multiple click however slowly the machine runs.
 */
const clickButton = async (
    pointer: DisplayPointer,
    display: Gdk.Display,
    button: number,
    nPress: number,
): Promise<void> => {
    for (let press = 0; press < nPress; press++) {
        sendButton(pointer, button, true);
        sendButton(pointer, button, false);
    }

    await settle(pointer, display);
};

/** The unsigned word with the bits of a signed integer, as a request encodes it. */
const toWireInteger = (value: number): number => value >>> 0;

/** Turns the wheel by whole notches where the pointer is. */
const turnWheel = async (pointer: DisplayPointer, display: Gdk.Display, notches: Point): Promise<void> => {
    pointer.client.request(pointer.device, AXIS_SOURCE, [WHEEL_SOURCE]);

    for (const [axis, count] of [
        [HORIZONTAL_AXIS, notches.x],
        [VERTICAL_AXIS, notches.y],
    ] as const) {
        if (count !== 0) {
            pointer.client.request(pointer.device, AXIS_DISCRETE, [
                timestamp(),
                axis,
                toWireInteger(count * NOTCH_LENGTH * SUBPIXELS),
                toWireInteger(count),
            ]);
        }
    }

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

/** Whether GTK picks the widget, or a widget inside it, at the point: nothing of its window covers it. */
const isPointerTarget = (widget: Gtk.Widget, point: Point): boolean => {
    const native = widget.getNative();

    if (!(native instanceof Gtk.Widget)) {
        return false;
    }

    const [, inNative] = widget.computePoint(native, new Graphene.Point(point));
    const picked = native.pick(inNative.x, inNative.y, Gtk.PickFlags.DEFAULT);

    return picked !== null && (picked === widget || picked.isAncestor(widget));
};

/** The widget GTK picks under the display's pointer, or null when the pointer is over no window of the app. */
const pickUnderPointer = (display: Gdk.Display): Gtk.Widget | null => {
    const [surface, x, y] = getPointerDevice(display).getSurfaceAtPosition();
    const native = surface === null ? null : nativeWidgetFor(surface);
    const [shadowX, shadowY] = native?.getSurfaceTransform() ?? [0, 0];

    return native?.pick(x - shadowX, y - shadowY, Gtk.PickFlags.DEFAULT) ?? null;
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

/** Whether the pointer can go to a point of the widget: GTK picks the widget there, and it is on the display. */
const isReachable = (widget: Gtk.Widget, point: Point): boolean =>
    isPointerTarget(widget, point) && isOnDisplay(widget.getDisplay(), estimateDisplayPoint(widget, point));

/** Where a point of a widget is: on its surface, in the nearest point Wayland can express, and probably on the display. */
type Aim = SurfacePoint & { estimate: Point };

/** Aims at a point of a widget where it is now. Rejects when a pointer there would land on another widget. */
const getAim = (widget: Gtk.Widget, point: Point): Aim => {
    if (!isPointerTarget(widget, point)) {
        throw usageError(new Error(NOT_POINTER_TARGET));
    }

    const target = toSurfacePoint(widget, point);

    return {
        surface: target.surface,
        point: { x: toSubpixel(target.point.x), y: toSubpixel(target.point.y) },
        estimate: clampToDisplay(widget.getDisplay(), estimateDisplayPoint(widget, point)),
    };
};

/**
 * Where the aim is on the display while the pointer rests at a point of it: as far from the pointer as GDK reports, or
 * null when the pointer is not over the aim's window. A pressed pointer stays over the window that took the press.
 */
const locateAim = (display: Gdk.Display, at: Point, aim: Aim): Point | null => {
    const [surface, x, y] = getPointerDevice(display).getSurfaceAtPosition();
    const landed = surface === null ? null : toToplevelPoint({ surface, point: { x, y } });
    const goal = toToplevelPoint(aim);

    return landed?.surface === goal.surface
        ? { x: at.x + goal.point.x - landed.point.x, y: at.y + goal.point.y - landed.point.y }
        : null;
};

/**
 * The most moves it takes to reach a point of a window that grew behind another one: to where the point probably is and
 * to the middle of the monitor, to both again once the window is raised, and to where GDK's report puts the point.
 */
const REACH_MOVES = 5;

/**
 * Moves the pointer onto a point of a widget and returns where that is on the display. The pointer lands on the
 * nearest point of the widget's surface that Wayland's 1/256 pixel can express: GTK receives the point exactly when
 * Wayland can express it and within 1/512 pixel otherwise, before its single-precision transforms round it into the
 * widget's coordinates. It goes where the point probably is, and then where GDK's report of the surface and point it
 * landed on puts it, which any surface of the widget's window does, as its popovers and the window share a toplevel.
 * While it misses the window, as when the window grew after Sway placed it, it goes in turn to the middle of the
 * monitor, which a window that grew still covers, and to where the point probably is. When it lands on another window
 * of the app, it raises the widget's window. While a drag is in progress, GDK reports where the drag is. Rejects when
 * the pointer has not landed on the point after `actionabilityTimeout` and at least `REACH_MOVES` moves, as each move
 * waits for a frame, which takes long on a slow machine.
 */
const reach = async (pointer: DisplayPointer, aim: Aim): Promise<Point> => {
    const { surface: goalSurface, point: goal, estimate } = aim;
    const display = goalSurface.getDisplay();
    const device = getPointerDevice(display);
    const monitor = getMonitorArea(goalSurface);
    const middle = { x: monitor.x + monitor.width / 2, y: monitor.y + monitor.height / 2 };
    let at = estimate;
    const deadline = now() + getConfig().actionabilityTimeout;

    for (let move = 1; ; move++) {
        await moveTo(pointer, display, at);
        const [surface, x, y] = device.getSurfaceAtPosition();

        if (surface === goalSurface && isOnPoint(x, goal.x) && isOnPoint(y, goal.y)) {
            return at;
        }

        if (move >= REACH_MOVES && now() >= deadline) {
            throw usageError(new Error(UNREACHABLE));
        }

        const located = locateAim(display, at, aim);
        const { surface: toplevel } = toToplevelPoint(aim);

        if (located === null && surface !== null && toplevel instanceof Gdk.Toplevel) {
            await raise(pointer, toplevel);
        }

        at = located ?? (at === estimate ? middle : estimate);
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

    if (pointer.pressed !== null) {
        sendButton(pointer, pointer.pressed, false);
        await settle(pointer, display);
    }

    pointer.client.close();
};

export {
    clampToDisplay,
    clickButton,
    estimateDisplayPoint,
    closeDisplayPointer,
    getAim,
    isHeadlessDisplay,
    isReachable,
    locateAim,
    moveTo,
    openDisplayPointer,
    getPointerDevice,
    pickUnderPointer,
    reach,
    setButton,
    turnWheel,
    type DisplayPointer,
};
