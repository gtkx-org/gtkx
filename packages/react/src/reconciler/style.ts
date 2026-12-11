import type * as Gtk from "@gtkx/gi/gtk";
import { attachParsingErrorLogger, registerProviderForDefaultDisplay, scopedRule } from "@gtkx/css/internal";
import { STYLE_PROVIDER_PRIORITY_APPLICATION } from "@gtkx/gi/gtk";
import { createLogger, drain, type Logger } from "@gtkx/utils";
import type { SignalTarget } from "./node.js";
import type { Props } from "./registry.js";
import { applyWrite, connectHandler, disconnectHandler } from "./signals.js";

type StyleState = SignalTarget & { ownedClasses: Set<string> };

/**
 * A provider holding the rules of a fixed group of slots. GTK parses all the text a provider loads, at a cost that grows
 * faster than its rule count, so a changed rule reloads only its own sheet. Every provider also adds to the cost of each
 * style lookup, so slots share one per group rather than having one each.
 */
type StyleSheet = { provider: Gtk.CssProvider | null; slots: StyleSlot[] };

type StyleSlot = { className: string; css: string; sheet: StyleSheet };

const CLASS_PREFIX = "gtkx-s";
const CSS_CLASSES_PROP = "cssClasses";
const DECLARED_CLASSES_HANDLER = "declared:cssClasses";
const SLOTS_PER_SHEET = 64;
const STYLE_PRIORITY = STYLE_PROVIDER_PRIORITY_APPLICATION + 1;
const log: Logger = createLogger("react");
const styles: WeakMap<Gtk.Widget, StyleSlot> = new WeakMap();
const sheets: StyleSheet[] = [];
const dirtySheets: Set<StyleSheet> = new Set();
const pool: StyleSlot[] = [];
const counter: { next: number } = { next: 0 };
const flush: { isScheduled: boolean } = { isScheduled: false };

const ensureProvider = (sheet: StyleSheet): Gtk.CssProvider => {
    if (sheet.provider !== null) {
        return sheet.provider;
    }

    sheet.provider = registerProviderForDefaultDisplay({ priority: STYLE_PRIORITY, followsPreferences: false });
    attachParsingErrorLogger(sheet.provider, log, "a style prop");

    return sheet.provider;
};

const flushStyles = (): void => {
    drain(dirtySheets, (sheet) => {
        ensureProvider(sheet).loadFromString(sheet.slots.map((slot) => slot.css).join("\n"));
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

const reclaimed: FinalizationRegistry<StyleSlot> = new FinalizationRegistry((slot) => {
    setSlotCss(slot, "");
    pool.push(slot);
});

const openSheet = (): StyleSheet => {
    const last = sheets.at(-1);

    if (last !== undefined && last.slots.length < SLOTS_PER_SHEET) {
        return last;
    }

    const sheet: StyleSheet = { provider: null, slots: [] };
    sheets.push(sheet);

    return sheet;
};

const createSlot = (): StyleSlot => {
    counter.next += 1;
    const slot: StyleSlot = { className: `${CLASS_PREFIX}${counter.next.toString()}`, css: "", sheet: openSheet() };
    slot.sheet.slots.push(slot);

    return slot;
};

const styleClass = (widget: Gtk.Widget): string | null => styles.get(widget)?.className ?? null;

const releaseStyle = (widget: Gtk.Widget): void => {
    const slot = styles.get(widget);

    if (slot === undefined) {
        return;
    }

    styles.delete(widget);
    reclaimed.unregister(widget);
    setSlotCss(slot, "");

    applyWrite(CSS_CLASSES_PROP, () => {
        widget.removeCssClass(slot.className);
    });

    pool.push(slot);
};

const ensureSlot = (widget: Gtk.Widget): StyleSlot => {
    const existing = styles.get(widget);

    if (existing !== undefined) {
        return existing;
    }

    const slot = pool.pop() ?? createSlot();
    styles.set(widget, slot);
    reclaimed.register(widget, slot, widget);

    applyWrite(CSS_CLASSES_PROP, () => {
        widget.addCssClass(slot.className);
    });

    return slot;
};

const applyStyle = (widget: Gtk.Widget, style: unknown): string | null => {
    if (typeof style !== "object" || style === null) {
        releaseStyle(widget);

        return null;
    }

    const slot = ensureSlot(widget);
    setSlotCss(slot, scopedRule(slot.className, style));

    return slot.className;
};

const isNullish = (value: unknown): boolean => value === undefined || value === null;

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

/**
 * Puts back the declared classes that GTK or other code takes off `widget`, as soon as its `css-classes` notification
 * says so.
 */
const holdDeclaredCssClasses = (widget: Gtk.Widget, state: StyleState, declared: Set<string>): void => {
    if (declared.size === 0) {
        disconnectHandler(state, DECLARED_CLASSES_HANDLER);

        return;
    }

    connectHandler(
        state,
        DECLARED_CLASSES_HANDLER,
        "notify::css-classes",
        (classes: unknown) => {
            applyWrite(CSS_CLASSES_PROP, () => {
                for (const name of declared.difference(cssClassNames(classes))) {
                    widget.addCssClass(name);
                    state.ownedClasses.add(name);
                }
            });
        },
        false,
    );
};

/**
 * Writes the classes the element starts and stops declaring. The notification handler takes the new classes after the
 * additions, which a new element therefore makes unheard, and before the removals, so it does not put back a class
 * the element stops declaring.
 */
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
        applyStyle(widget, next.style);
    }

    if (!Object.is(prev.cssClasses, next.cssClasses)) {
        reconcileCssClasses(widget, state, prev.cssClasses, next.cssClasses);
    }
}

export { applyStyle, flushStyles, releaseCssClasses, releaseStyle, updateStyle };
