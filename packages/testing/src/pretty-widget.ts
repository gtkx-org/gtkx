import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { sortStringsBy } from "@gtkx/utils";
import { type Config, format, type NewPlugin, type PrettyFormatOptions } from "@vitest/pretty-format";
import { future } from "virtual:gtkx-config";
import { isPasswordWidget, readMaskedText } from "./editable.js";
import { formatRole } from "./role-helpers.js";
import { type Container, descendants, isOnScreen, roots } from "./traversal.js";
import {
    getWidgetAccessibleDescription,
    getWidgetAccessibleName,
    getWidgetStates,
    getWidgetText,
} from "./widget-accessible-properties.js";
import { getTypeTag } from "./widget-getters.js";

/** Produces the value of the `id` attribute printed first on a widget's opening tag. */
type WidgetIdResolver = (widget: Gtk.Widget) => string;

/**
 * Options controlling how a widget tree is rendered to a string by
 * {@link prettyWidget} and {@link logWidget}.
 */
type PrettyWidgetOptions = {
    /** Truncates the output once it exceeds this many characters. */
    maxLength?: number;
    /** Whether to apply ANSI color highlighting; defaults to the terminal capabilities. */
    shouldHighlight?: boolean;
    /** Resolves an `id` attribute to show for each widget. */
    getId?: WidgetIdResolver;
    /** Stops descending past this depth, replacing deeper children with a summary line. */
    maxDepth?: number;
    /** Forwarded to pretty-format, which does the printing; `indent` and `min` control the layout. */
    prettyFormatOptions?: PrettyFormatOptions;
};

type Color = { open: string; close: string };

type FormatContext = {
    getId: WidgetIdResolver | undefined;
    config: Config;
    maxDepth: number | undefined;
    hasAccessibleAttrs: boolean;
};

const DEFAULT_MAX_LENGTH = 7000;

const accessibleAttrs = (widget: Gtk.Widget, text: string | null): [string, string][] => {
    const name = getWidgetAccessibleName(widget, readMaskedText) ?? "";

    const attrs: [string, string][] = [
        ["accessible-name", name === text ? "" : name],
        ["accessible-description", getWidgetAccessibleDescription(widget, readMaskedText) ?? ""],
        ...Object.entries(getWidgetStates(widget)).map(([state, isOn]): [string, string] => [
            `accessible-${state}`,
            isOn === true ? "true" : "",
        ]),
    ];

    return attrs.filter(([, value]) => value !== "");
};

const buildAttrs = (widget: Gtk.Widget, text: string | null, ctx: FormatContext): [string, string][] => {
    const attrs: [string, string][] = ctx.hasAccessibleAttrs ? accessibleAttrs(widget, text) : [];

    if (ctx.getId) {
        attrs.push(["id", ctx.getId(widget)]);
    }

    const name = widget.getName();

    if (name) {
        attrs.push(["name", name]);
    }

    attrs.push(["role", formatRole(widget.getAccessibleRole())]);

    if (!widget.getSensitive()) {
        attrs.push(["accessible-disabled", "true"]);
    }

    if (!widget.getVisible()) {
        attrs.push(["accessible-hidden", "true"]);
    }

    if (!isOnScreen(widget)) {
        attrs.push(["mapped", "false"]);
    }

    const idAttrs = attrs.filter(([key]) => key === "id");

    const otherAttrs = sortStringsBy(
        attrs.filter(([key]) => key !== "id"),
        ([key]) => key,
    );

    return [...idAttrs, ...otherAttrs];
};

const isHighlightSupported = (): boolean => {
    if (process.env.COLORS === "false" || process.env.NO_COLOR) {
        return false;
    }

    if (process.env.COLORS === "true" || process.env.FORCE_COLOR) {
        return true;
    }

    return process.stdout.isTTY;
};

const paint = (color: Color, text: string): string => `${color.open}${text}${color.close}`;
const escapeAttrValue = (value: string): string => value.replaceAll('"', "&quot;");

const formatAttr = (key: string, value: string, colors: Config["colors"]): string => {
    const quoted = `"${escapeAttrValue(value)}"`;

    return ` ${paint(colors.prop, key)}=${paint(colors.value, quoted)}`;
};

const formatAttrs = (attrs: [string, string][], colors: Config["colors"]): string =>
    attrs.map(([key, value]) => formatAttr(key, value, colors)).join("");

const countChildren = (widget: Gtk.Widget): number => {
    let count = 0;
    let child = widget.getFirstChild();

    while (child) {
        count += 1;
        child = child.getNextSibling();
    }

    return count;
};

const depthLimitReason = (widget: Gtk.Widget, getId: WidgetIdResolver | undefined): string => {
    const hint = getId ? ` (pass rootId="${getId(widget)}" or raise maxDepth to expand)` : "";

    return `hidden${hint}`;
};

const hasMappedDescendant = (widget: Gtk.Widget): boolean => {
    for (const descendant of descendants(widget)) {
        if (isOnScreen(descendant)) {
            return true;
        }
    }

    return false;
};

const collapseReasonFor = (widget: Gtk.Widget, depth: number, ctx: FormatContext): string | null => {
    if (!widget.getFirstChild()) {
        return null;
    }

    if (!isOnScreen(widget) && !hasMappedDescendant(widget)) {
        return "not mapped";
    }

    if (ctx.maxDepth !== undefined && depth >= ctx.maxDepth) {
        return depthLimitReason(widget, ctx.getId);
    }

    return null;
};

const formatCollapsedChildrenLine = (
    widget: Gtk.Widget,
    indentation: string,
    config: Config,
    reason: string,
): string => {
    const count = countChildren(widget);
    const plural = count === 1 ? "" : "s";
    const summary = `… ${String(count)} child widget${plural} ${reason}`;

    return `${indentation}${config.indent}${paint(config.colors.tag, summary)}${config.spacingOuter}`;
};

const formatChildren = (widget: Gtk.Widget, indentation: string, depth: number, ctx: FormatContext): string => {
    let output = "";
    let child = widget.getFirstChild();

    while (child) {
        output += formatWidget(child, indentation + ctx.config.indent, depth + 1, ctx);
        child = child.getNextSibling();
    }

    return output;
};

const formatBody = (widget: Gtk.Widget, indentation: string, depth: number, ctx: FormatContext): string => {
    const collapseReason = collapseReasonFor(widget, depth, ctx);

    if (collapseReason === null) {
        return formatChildren(widget, indentation, depth, ctx);
    }

    return formatCollapsedChildrenLine(widget, indentation, ctx.config, collapseReason);
};

const printableText = (widget: Gtk.Widget): string | null => {
    if (widget instanceof Adw.PasswordEntryRow) {
        return widget.getTitle() || null;
    }

    return isPasswordWidget(widget) ? null : getWidgetText(widget);
};

const formatWidget = (widget: Gtk.Widget, indentation: string, depth: number, ctx: FormatContext): string => {
    const { config } = ctx;
    const tag = getTypeTag(widget);
    const text = printableText(widget);
    const attrs = formatAttrs(buildAttrs(widget, text, ctx), config.colors);

    if (!text && !widget.getFirstChild()) {
        return `${indentation}${paint(config.colors.tag, "<" + tag)}${attrs}${paint(config.colors.tag, " />")}${config.spacingOuter}`;
    }

    const openTag = `${paint(config.colors.tag, "<" + tag)}${attrs}${paint(config.colors.tag, ">")}`;
    const closeTag = paint(config.colors.tag, `</${tag}>`);
    const openLine = `${indentation}${openTag}${config.spacingOuter}`;
    const textLine = text ? `${indentation}${config.indent}${text}${config.spacingOuter}` : "";
    const body = formatBody(widget, indentation, depth, ctx);

    return `${openLine}${textLine}${body}${indentation}${closeTag}${config.spacingOuter}`;
};

const createWidgetPlugin = ({ getId, maxDepth }: PrettyWidgetOptions, hasAccessibleAttrs: boolean): NewPlugin => ({
    test: (value: unknown): boolean => value instanceof Gtk.Widget,
    serialize: (widget: Gtk.Widget, config: Config, indentation: string): string =>
        formatWidget(widget, indentation, 0, { getId, config, maxDepth, hasAccessibleAttrs }),
});

const widgetSnapshotSerializer: NewPlugin = createWidgetPlugin({}, future.v3AccessibleTreeAttributes);

const resolveMaxLength = (options: PrettyWidgetOptions): number => {
    const envLimit = process.env.DEBUG_PRINT_LIMIT ? Number(process.env.DEBUG_PRINT_LIMIT) : DEFAULT_MAX_LENGTH;

    return options.maxLength ?? envLimit;
};

const formatOptions = (options: PrettyWidgetOptions, hasAccessibleAttrs: boolean): PrettyFormatOptions => {
    const { plugins, ...rest } = options.prettyFormatOptions ?? {};

    return {
        highlight: options.shouldHighlight ?? isHighlightSupported(),
        ...rest,
        plugins: [createWidgetPlugin(options, hasAccessibleAttrs), ...(plugins ?? [])],
    };
};

const formatContainer = (container: Container, options: PrettyWidgetOptions, hasAccessibleAttrs: boolean): string => {
    const maxLength = resolveMaxLength(options);

    if (maxLength === 0) {
        return "";
    }

    const prettyFormatOptions = formatOptions(options, hasAccessibleAttrs);
    let output = "";

    for (const root of roots(container)) {
        output += format(root, prettyFormatOptions);
    }

    if (output.length > maxLength) {
        return `${output.slice(0, maxLength)}...`;
    }

    return output.trimEnd();
};

/**
 * Renders a widget tree as an indented, HTML-like string showing each widget's
 * tag, attributes, and text content. The text of a field that hides what the user types is left out. With
 * `future.v3AccessibleTreeAttributes`, the attributes include the accessible name, description and states of each
 * widget. Vitest's snapshot assertions print a widget in this format, so
 * `expect(container).toMatchSnapshot()` records the widget tree.
 *
 * @param container The scope whose widget tree is formatted.
 * @param options Formatting options such as truncation length and highlighting.
 * @returns The formatted representation of the tree.
 */
const prettyWidget = (container: Container, options: PrettyWidgetOptions = {}): string =>
    formatContainer(container, options, future.v3AccessibleTreeAttributes);

const prettyAccessibleWidget = (container: Container, options: PrettyWidgetOptions): string =>
    formatContainer(container, options, true);

/**
 * Prints one or more widget trees to the console using {@link prettyWidget}.
 *
 * @param container A single scope or an array of scopes to format and print.
 * @param options Formatting options passed through to {@link prettyWidget}.
 */
const logWidget = (container: Container | Container[], options?: PrettyWidgetOptions): void => {
    const containers: Container[] = Array.isArray(container) ? container : [container];

    for (const target of containers) {
        console.log(prettyWidget(target, options));
    }
};

export { logWidget, prettyAccessibleWidget, prettyWidget, widgetSnapshotSerializer, type PrettyWidgetOptions };
