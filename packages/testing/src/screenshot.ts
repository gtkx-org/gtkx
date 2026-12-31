import * as Gdk from "@gtkx/gi/gdk";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import * as Gtk from "@gtkx/gi/gtk";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ScreenshotOptions, ScreenshotResult } from "./types.js";
import { getConfig } from "./config.js";
import { now } from "./timers.js";
import { descendants } from "./traversal.js";
import { waitFor } from "./wait-for.js";
import { requireWidget } from "./widget-target.js";
import { activeToplevel, mappedToplevels } from "./window-state.js";

type FrameProbe = {
    counter: bigint | null;
    startedAt: number;
};

type CaptureFailure = "no-size" | "no-content";

type CaptureState = {
    probe: FrameProbe;
    drawnNodes: DrawnNodes;
    failure: CaptureFailure | null;
};

type CaptureResult = { status: "captured"; result: ScreenshotResult } | { status: "failed"; failure: CaptureFailure };
type CaptureOutcome = { status: "captured"; result: ScreenshotResult } | { status: "stalled"; failure: CaptureFailure };

type BackgroundSnapshot = {
    renderBackground(...args: [context: object, x: number, y: number, width: number, height: number]): void;
};

type StyledWidget = {
    getStyleContext(): object;
};

type DrawnNodes = Map<Gtk.Widget, Gsk.RenderNode | null>;

const DEFAULT_SCREENSHOT_INTERVAL = 10;
const PRESENTATION_PROBE_MS = 250;

const NOT_PRESENTING_MESSAGE =
    "Screenshot failed: the display is not presenting frames to this window, so GTK has no rendered " +
    "content to capture. The window is hidden, minimized, or its compositor is not presenting it; this " +
    "is a display problem, not a widget problem.";

const EMPTY_WIDGET_HINT =
    "The display is presenting frames to this window, so the widget itself is empty: it painted nothing.";

const OTHER_FAILURE_HINT = "The display is presenting frames to this window, so the capture failed for another reason.";
const NOTHING_ON_SCREEN_MESSAGE = "Nothing is on screen to capture: no toplevel window is mapped";

const bytesToBase64 = (bytes: Uint8Array | number[]): string => Buffer.from(bytes).toString("base64");

const describeWidgetState = (widget: Gtk.Widget): string =>
    `realized=${String(widget.getRealized())} mapped=${String(widget.getMapped())} ` +
    `visible=${String(widget.getVisible())}`;

const getMappedPopovers = (widget: Gtk.Widget): Gtk.Popover[] => {
    const popovers: Gtk.Popover[] = [];

    for (const descendant of descendants(widget)) {
        if (descendant instanceof Gtk.Popover && descendant.getMapped()) {
            popovers.push(descendant);
        }
    }

    return popovers;
};

const getOriginInParentNative = (popover: Gtk.Popover, parentNative: Gtk.Native): Graphene.Point | null => {
    const surface = popover.getSurface();

    if (!(surface instanceof Gdk.Popup)) {
        return null;
    }

    const [offsetX, offsetY] = popover.getSurfaceTransform();
    const [parentOffsetX, parentOffsetY] = parentNative.getSurfaceTransform();

    return new Graphene.Point({
        x: surface.getPositionX() + offsetX - parentOffsetX,
        y: surface.getPositionY() + offsetY - parentOffsetY,
    });
};

const getOriginInNative = (popover: Gtk.Popover, native: Gtk.Native): Graphene.Point | null => {
    const parentNative = popover.getParent()?.getNative() ?? null;

    if (parentNative === null) {
        return null;
    }

    const origin = getOriginInParentNative(popover, parentNative);

    if (origin === null || parentNative === native) {
        return origin;
    }

    const parentOrigin = parentNative instanceof Gtk.Popover ? getOriginInNative(parentNative, native) : null;

    return parentOrigin === null
        ? null
        : new Graphene.Point({ x: parentOrigin.x + origin.x, y: parentOrigin.y + origin.y });
};

const getOriginInTarget = (popover: Gtk.Popover, target: Gtk.Widget): Graphene.Point | null => {
    const native = target.getNative();
    const origin = native === null ? null : getOriginInNative(popover, native);

    if (origin === null || !(native instanceof Gtk.Widget)) {
        return null;
    }

    const [hasPoint, point] = native.computePoint(target, origin);

    return hasPoint ? point : null;
};

const getSurface = (widget: Gtk.Widget): Gdk.Surface | null => widget.getNative()?.getSurface() ?? null;
const isSurfaceOnScreen = (widget: Gtk.Widget): boolean => getSurface(widget)?.getMapped() ?? false;

const getFrameClock = (widget: Gtk.Widget): Gdk.FrameClock | null =>
    widget.getRoot()?.getFrameClock() ?? widget.getFrameClock();

const getFrameCounter = (widget: Gtk.Widget): bigint | null => getFrameClock(widget)?.getFrameCounter() ?? null;

const describePresentation = (widget: Gtk.Widget): string =>
    `${describeWidgetState(widget)} surfaceMapped=${String(isSurfaceOnScreen(widget))} ` +
    `frameCounter=${String(getFrameCounter(widget))}`;

const requestFrame = (widget: Gtk.Widget): void => {
    getFrameClock(widget)?.requestPhase(Gdk.FrameClockPhase.UPDATE);
};

const startFrameProbe = (widget: Gtk.Widget): FrameProbe => {
    requestFrame(widget);

    return { counter: getFrameCounter(widget), startedAt: now() };
};

const updateFrameProbe = (widget: Gtk.Widget, probe: FrameProbe): void => {
    requestFrame(widget);

    if (probe.counter !== null) {
        return;
    }

    const counter = getFrameCounter(widget);

    if (counter !== null) {
        probe.counter = counter;
        probe.startedAt = now();
    }
};

const hasFrameAdvanced = (widget: Gtk.Widget, probe: FrameProbe): boolean => {
    const counter = getFrameCounter(widget);

    return counter !== null && probe.counter !== null && counter > probe.counter;
};

const isPresenting = (widget: Gtk.Widget, probe: FrameProbe): boolean =>
    isSurfaceOnScreen(widget) && hasFrameAdvanced(widget, probe);

const isPresentationStalled = (widget: Gtk.Widget, probe: FrameProbe): boolean =>
    now() - probe.startedAt >= PRESENTATION_PROBE_MS && !isPresenting(widget, probe);

const allocateRoot = (widget: Gtk.Widget): void => {
    const root = widget.getRoot();

    if (root) {
        const [, { size }] = root.computeBounds(root);
        root.allocate(size.width, size.height, -1, null);
    }
};

const isDirectlyPaintable = (child: Gtk.Widget): boolean =>
    child.getMapped() && child.getWidth() > 0 && !(child instanceof Gtk.Popover);

const getPresentedNode = (widget: Gtk.Widget): Gsk.RenderNode | null => {
    const paintable = new Gtk.WidgetPaintable({ widget });
    const snapshot = new Gtk.Snapshot();
    paintable.snapshot(snapshot, paintable.getIntrinsicWidth(), paintable.getIntrinsicHeight());

    return snapshot.toNode();
};

const getChildrenNode = (widget: Gtk.Widget, { x, y }: Graphene.Point): Gsk.RenderNode | null => {
    const snapshot = new Gtk.Snapshot();
    snapshot.translate(new Graphene.Point({ x: -x, y: -y }));

    for (let child = widget.getFirstChild(); child !== null; child = child.getNextSibling()) {
        if (isDirectlyPaintable(child)) {
            widget.snapshotChild(child, snapshot);
        }
    }

    return snapshot.toNode();
};

const addWindowBackground = (
    window: Gtk.Window,
    node: Gsk.RenderNode,
    { width, height }: Graphene.Size,
): Gsk.RenderNode => {
    const snapshot = new Gtk.Snapshot();
    const backgroundSnapshot: BackgroundSnapshot = snapshot;
    const styledWidget: StyledWidget = window;
    backgroundSnapshot.renderBackground(styledWidget.getStyleContext(), 0, 0, width, height);
    snapshot.appendNode(node);

    return snapshot.toNode() ?? node;
};

const getUnpresentedNode = (widget: Gtk.Widget): Gsk.RenderNode | null => {
    allocateRoot(widget);
    const [, { origin, size }] = widget.computeBounds(widget);
    const content = getChildrenNode(widget, origin);

    return content !== null && widget instanceof Gtk.Window ? addWindowBackground(widget, content, size) : content;
};

const findNode = (widget: Gtk.Widget, drawnNodes: DrawnNodes): Gsk.RenderNode | null | undefined =>
    getPresentedNode(widget) ??
    (widget instanceof Gtk.Popover ? null : getUnpresentedNode(widget)) ??
    drawnNodes.get(widget);

const appendPopover = (
    snapshot: Gtk.Snapshot,
    target: Gtk.Widget,
    popover: Gtk.Popover,
    node: Gsk.RenderNode,
): void => {
    const origin = getOriginInTarget(popover, target);

    if (origin === null) {
        return;
    }

    const [, { origin: edge }] = popover.computeBounds(popover);
    snapshot.save();
    snapshot.translate(new Graphene.Point({ x: origin.x + edge.x, y: origin.y + edge.y }));
    snapshot.appendNode(node);
    snapshot.restore();
};

const getRenderNode = (
    widget: Gtk.Widget,
    popovers: Gtk.Popover[],
    scale: number,
    drawnNodes: DrawnNodes,
): Gsk.RenderNode | null => {
    const content = findNode(widget, drawnNodes);
    const layers = popovers.map((popover) => ({ popover, node: findNode(popover, drawnNodes) }));

    if (content === undefined || layers.some(({ node }) => node === undefined)) {
        return null;
    }

    const snapshot = new Gtk.Snapshot();
    snapshot.scale(scale, scale);

    if (content) {
        snapshot.appendNode(content);
    }

    for (const { popover, node } of layers) {
        if (node) {
            appendPopover(snapshot, widget, popover, node);
        }
    }

    return snapshot.toNode();
};

const renderToPng = (renderer: Gsk.Renderer, node: Gsk.RenderNode, width: number, height: number): ScreenshotResult => {
    const texture = renderer.renderTexture(node, Graphene.Rect.alloc().init(0, 0, width, height));
    const data = texture.saveToPngBytes().getData();

    if (!data) {
        throw new Error("Failed to serialize screenshot to PNG");
    }

    return { data: bytesToBase64(data), mimeType: "image/png", width, height };
};

const hasSize = (widget: Gtk.Widget): boolean => {
    const paintable = new Gtk.WidgetPaintable({ widget });

    return paintable.getIntrinsicWidth() > 0 && paintable.getIntrinsicHeight() > 0;
};

const captureSnapshot = (widget: Gtk.Widget, scale: number, drawnNodes: DrawnNodes): CaptureResult => {
    const popovers = getMappedPopovers(widget);
    const renderer = widget.getNative()?.getRenderer();

    if (!renderer || ![widget, ...popovers].every(hasSize)) {
        return { status: "failed", failure: "no-size" };
    }

    const node = getRenderNode(widget, popovers, scale, drawnNodes);

    if (!node) {
        return { status: "failed", failure: "no-content" };
    }

    const paintable = new Gtk.WidgetPaintable({ widget });
    const width = Math.round(paintable.getIntrinsicWidth() * scale);
    const height = Math.round(paintable.getIntrinsicHeight() * scale);

    return { status: "captured", result: renderToPng(renderer, node, width, height) };
};

const failureMessage = (widget: Gtk.Widget, failure: CaptureFailure): string =>
    failure === "no-size"
        ? `Widget has no size: ensure it is realized and visible (${describeWidgetState(widget)})`
        : `Widget produced no render content (${describeWidgetState(widget)})`;

const notPresentingMessage = (widget: Gtk.Widget): string =>
    `${NOT_PRESENTING_MESSAGE} (${describePresentation(widget)})`;

const stalledMessage = (widget: Gtk.Widget, failure: CaptureFailure): string =>
    `${notPresentingMessage(widget)}\n\n${failureMessage(widget, failure)}`;

const presentingHint = (failure: CaptureFailure | null): string =>
    failure === "no-content" ? EMPTY_WIDGET_HINT : OTHER_FAILURE_HINT;

const timeoutHint = (widget: Gtk.Widget, state: CaptureState): string =>
    isPresenting(widget, state.probe) ? presentingHint(state.failure) : notPresentingMessage(widget);

const explainTimeout = (error: Error, widget: Gtk.Widget, state: CaptureState): Error =>
    getConfig().getElementError(`${error.message}\n\n${timeoutHint(widget, state)}`);

const attemptCapture = (widget: Gtk.Widget, scale: number, state: CaptureState): CaptureOutcome => {
    const attempt = captureSnapshot(widget, scale, state.drawnNodes);

    if (attempt.status === "captured") {
        return attempt;
    }

    state.failure = attempt.failure;
    updateFrameProbe(widget, state.probe);

    if (isPresentationStalled(widget, state.probe)) {
        return { status: "stalled", failure: attempt.failure };
    }

    throw new Error(failureMessage(widget, attempt.failure));
};

const writeScreenshot = (result: ScreenshotResult, path: string): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.from(result.data, "base64"));
};

const captureUntilPaintable = async (
    widget: Gtk.Widget,
    scale: number,
    options: ScreenshotOptions | undefined,
): Promise<CaptureOutcome> => {
    const state: CaptureState = { probe: startFrameProbe(widget), drawnNodes: new Map(), failure: null };
    const clock = getFrameClock(widget);

    const keepDrawnNodes = (): void => {
        for (const drawn of [widget, ...getMappedPopovers(widget)]) {
            state.drawnNodes.set(drawn, getPresentedNode(drawn));
        }
    };

    clock?.on("after-paint", keepDrawnNodes);

    try {
        return await waitFor(() => attemptCapture(widget, scale, state), {
            timeout: options?.timeout,
            interval: options?.interval ?? DEFAULT_SCREENSHOT_INTERVAL,
            onTimeout: (error) => explainTimeout(error, widget, state),
        });
    } finally {
        clock?.off("after-paint", keepDrawnNodes);
    }
};

/**
 * Captures a widget as PNG, retrying until it has a paintable size. Writes to `options.path`
 * when supplied, creating missing parent directories.
 *
 * @remarks
 * Open popovers are composited at their on-screen positions, once the frame that lays them out and
 * draws their latest content has run. The window's own renderer draws the image, so a 3D transform looks as
 * it does on screen; GTK's Cairo renderer paints it as a pink rectangle in both. If the display has not
 * presented a frame, captures widget contents directly instead of using GTK's cached render node. If that
 * also fails, the error identifies the display's presentation failure.
 *
 * @param target Widget to capture.
 * @param options Scale, timeout, retry interval, and output path.
 * @returns Base64-encoded PNG data, MIME type, and dimensions.
 */
const screenshot = async (target: Gtk.Accessible, options?: ScreenshotOptions): Promise<ScreenshotResult> => {
    const widget = requireWidget(target);
    const scale = options?.scale ?? 1;

    if (!Number.isFinite(scale) || scale <= 0) {
        throw new Error(`Screenshot scale must be a positive number, got ${String(scale)}`);
    }

    const outcome = await captureUntilPaintable(widget, scale, options);

    if (outcome.status === "stalled") {
        throw new Error(stalledMessage(widget, outcome.failure));
    }

    if (options?.path) {
        writeScreenshot(outcome.result, options.path);
    }

    return outcome.result;
};

const screenTarget = (): Gtk.Window => {
    const target = activeToplevel() ?? mappedToplevels()[0];

    if (!target) {
        throw new Error(NOTHING_ON_SCREEN_MESSAGE);
    }

    return target;
};

const captureScreen = async (options?: ScreenshotOptions): Promise<ScreenshotResult> =>
    screenshot(screenTarget(), options);

export { captureScreen, screenshot };
