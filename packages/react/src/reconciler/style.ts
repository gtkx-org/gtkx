import type * as Gtk from "@gtkx/gi/gtk";
import { createRuleLoader, scopedRule, serializeDeclarations } from "@gtkx/css/internal";
import { STYLE_PROVIDER_PRIORITY_APPLICATION } from "@gtkx/gi/gtk";
import { createLogger, drain, type Logger } from "@gtkx/utils";
import type { Props } from "./registry.js";
import { isUncommitted, type SignalTarget } from "./node.js";
import { applyWrite, connectInternalHandler, disconnectHandler } from "./signals.js";

type StyleState = SignalTarget & { ownedClasses: Set<string> };
type StyleSheet = { load: ((rules: string[]) => void) | null; slots: StyleSlot[] };

type StyleSlot = {
    className: string;
    declarations: string;
    css: string;
    renderedCss: string;
    widgets: number;
    sheet: StyleSheet;
};

const CLASS_PREFIX = "gtkx-s";
const CSS_CLASSES_PROP = "cssClasses";
const DECLARED_CLASSES_HANDLER = "declared:cssClasses";
const SLOTS_PER_SHEET = 64;
const STYLE_PRIORITY = STYLE_PROVIDER_PRIORITY_APPLICATION + 1;
const log: Logger = createLogger("react");
const styles: WeakMap<Gtk.Widget, StyleSlot> = new WeakMap();
const filledSlots: Map<string, StyleSlot> = new Map();
const sheets: StyleSheet[] = [];
const dirtySheets: Set<StyleSheet> = new Set();
const pool: StyleSlot[] = [];
const counter: { next: number } = { next: 0 };
const flush: { isScheduled: boolean } = { isScheduled: false };

const flushStyles = (): void => {
    drain(dirtySheets, (sheet) => {
        sheet.load ??= createRuleLoader(log, "a style prop", { priority: STYLE_PRIORITY, followsPreferences: false });
        sheet.load(sheet.slots.map((slot) => slot.css));
    });
};

const scheduleStylesFlush = (): void => {
    if (flush.isScheduled) {
        return;
    }

    flush.isScheduled = true;

    queueMicrotask(() => {
        flush.isScheduled = false;
        flushStyles();
    });
};

const setSlotCss = (slot: StyleSlot, css: string): void => {
    if (css === slot.css) {
        return;
    }

    slot.css = css;
    dirtySheets.add(slot.sheet);
    scheduleStylesFlush();
};

const releaseSlot = (slot: StyleSlot): void => {
    slot.widgets -= 1;

    if (slot.widgets === 0) {
        filledSlots.delete(slot.declarations);
        setSlotCss(slot, "");
        pool.push(slot);
    }
};

const reclaimed: FinalizationRegistry<StyleSlot> = new FinalizationRegistry(releaseSlot);

const openSheet = (): StyleSheet => {
    const last = sheets.at(-1);

    if (last !== undefined && last.slots.length < SLOTS_PER_SHEET) {
        return last;
    }

    const sheet: StyleSheet = { load: null, slots: [] };
    sheets.push(sheet);

    return sheet;
};

const createSlot = (): StyleSlot => {
    counter.next += 1;
    const className = `${CLASS_PREFIX}${counter.next.toString()}`;

    const slot: StyleSlot = {
        className,
        declarations: "",
        css: "",
        renderedCss: "",
        widgets: 0,
        sheet: openSheet(),
    };

    slot.sheet.slots.push(slot);

    return slot;
};

const fillSlot = (slot: StyleSlot, declarations: string): StyleSlot => {
    slot.declarations = declarations;
    slot.renderedCss = scopedRule(slot.className, declarations);
    filledSlots.set(declarations, slot);

    return slot;
};

const styleClass = (widget: Gtk.Widget): string | null => styles.get(widget)?.className ?? null;
const styleRuleFor = (widget: Gtk.Widget): Pick<StyleSlot, "className" | "css"> | undefined => styles.get(widget);

const releaseStyle = (widget: Gtk.Widget): void => {
    const slot = styles.get(widget);

    if (slot === undefined) {
        return;
    }

    styles.delete(widget);
    reclaimed.unregister(widget);

    applyWrite(CSS_CLASSES_PROP, () => {
        widget.removeCssClass(slot.className);
    });

    releaseSlot(slot);
};

const holdSlot = (widget: Gtk.Widget, slot: StyleSlot): StyleSlot => {
    releaseStyle(widget);
    slot.widgets += 1;
    styles.set(widget, slot);
    reclaimed.register(widget, slot, widget);

    applyWrite(CSS_CLASSES_PROP, () => {
        widget.addCssClass(slot.className);
    });

    return slot;
};

const renderStyle = (widget: Gtk.Widget, style: unknown): StyleSlot => {
    const declarations = serializeDeclarations(style as object);
    const held = styles.get(widget);

    if (held?.declarations === declarations) {
        return held;
    }

    const shared = filledSlots.get(declarations);

    if (shared === undefined && held?.widgets === 1) {
        filledSlots.delete(held.declarations);

        return fillSlot(held, declarations);
    }

    return holdSlot(widget, shared ?? fillSlot(pool.pop() ?? createSlot(), declarations));
};

const isNullish = (value: unknown): boolean => value === undefined || value === null;

const applyStyle = (widget: Gtk.Widget, style: unknown): void => {
    if (isNullish(style)) {
        releaseStyle(widget);

        return;
    }

    const slot = renderStyle(widget, style);
    setSlotCss(slot, slot.renderedCss);
};

const commitStyle = (widget: Gtk.Widget): void => {
    const slot = styles.get(widget);

    if (slot !== undefined) {
        setSlotCss(slot, slot.renderedCss);
    }
};

const cssClassNames = (value: unknown): Set<string> =>
    new Set(((value as string[] | null | undefined) ?? []).filter((name) => name !== ""));

const removeOwnedCssClass = (widget: Gtk.Widget, state: StyleState, name: string, styleName: string | null): void => {
    if (name !== styleName) {
        widget.removeCssClass(name);
    }

    state.ownedClasses.delete(name);
};

const removeUndeclaredCssClasses = (widget: Gtk.Widget, state: StyleState, declared: Set<string>): void => {
    const styleName = styleClass(widget);

    for (const name of state.ownedClasses.difference(declared)) {
        removeOwnedCssClass(widget, state, name, styleName);
    }
};

const addCssClasses = (widget: Gtk.Widget, state: StyleState, names: Set<string>): void => {
    for (const name of names) {
        if (widget.hasCssClass(name)) {
            continue;
        }

        widget.addCssClass(name);
        state.ownedClasses.add(name);
    }
};

const holdDeclaredCssClasses = (widget: Gtk.Widget, state: StyleState, declared: Set<string>): void => {
    if (declared.size === 0) {
        disconnectHandler(state, DECLARED_CLASSES_HANDLER);

        return;
    }

    connectInternalHandler(state, DECLARED_CLASSES_HANDLER, "notify::css-classes", (classes: unknown) => {
        applyWrite(CSS_CLASSES_PROP, () => {
            for (const name of declared.difference(cssClassNames(classes))) {
                widget.addCssClass(name);
                state.ownedClasses.add(name);
            }
        });
    });
};

const reconcileCssClasses = (widget: Gtk.Widget, state: StyleState, prev: unknown, next: unknown): void => {
    const before = cssClassNames(prev);
    const declared = cssClassNames(next);

    if (before.symmetricDifference(declared).size === 0) {
        return;
    }

    applyWrite(CSS_CLASSES_PROP, () => {
        addCssClasses(widget, state, declared.difference(before));
        holdDeclaredCssClasses(widget, state, declared);
        removeUndeclaredCssClasses(widget, state, declared);
    });
};

function releaseCssClasses(widget: Gtk.Widget, state: StyleState): void {
    const styleName = styleClass(widget);
    disconnectHandler(state, DECLARED_CLASSES_HANDLER);

    applyWrite(CSS_CLASSES_PROP, () => {
        for (const name of state.ownedClasses) {
            if (name === styleName) {
                continue;
            }

            widget.removeCssClass(name);
        }
    });

    state.ownedClasses.clear();
}

const isRestyled = (prev: Props, next: Props): boolean => {
    if (isNullish(prev.style) && isNullish(next.style)) {
        return false;
    }

    return !Object.is(prev.style, next.style);
};

function updateStyle(widget: Gtk.Widget, prev: Props, next: Props, state: StyleState): void {
    if (isRestyled(prev, next)) {
        const write = isUncommitted(state) ? renderStyle : applyStyle;
        write(widget, next.style);
    }

    if (!Object.is(prev.cssClasses, next.cssClasses)) {
        reconcileCssClasses(widget, state, prev.cssClasses, next.cssClasses);
    }
}

export { commitStyle, flushStyles, releaseCssClasses, releaseStyle, styleRuleFor, updateStyle };
