import type { Style } from "@gtkx/react";
import type { SyncMatcherResult } from "vitest";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { isSameNativeValue } from "@gtkx/react/internal";
import { describeValueKind, hasHandle } from "@gtkx/runtime/internal";
import { format, plugins } from "@vitest/pretty-format";
import type { ByRoleOptions, Matcher, MatcherOptions } from "./types.js";
import {
    ACCESSIBLE_NUMBER_TOLERANCE,
    type AccessibleAttributeValue,
    isAccessibleNumberMatch,
    isAccessibleNumberProperty,
    readAccessibleProperty,
    readAccessibleState,
} from "./accessible-native.js";
import { getDefaultNormalizer } from "./normalize.js";
import {
    queryAllByDisplayValue,
    queryAllByLabelText,
    queryAllByPlaceholderText,
    queryAllByRole,
    queryAllByText,
} from "./queries.js";
import { formatRole } from "./role-helpers.js";
import { compareStyle } from "./style-rules.js";
import { type Container, descendants } from "./traversal.js";
import {
    type CheckedState,
    findHiddenCause,
    getTargetName,
    getWidgetAccessibleDescription,
    getWidgetAccessibleName,
    getWidgetCheckedState,
    getWidgetDisplayValue,
    getWidgetErrorMessage,
    getWidgetInvalidState,
    getWidgetLabelText,
    getWidgetPressedState,
    getWidgetRequiredState,
    getWidgetSelection,
    getWidgetTextContent,
    getWidgetValueNow,
    hasDisplayValue,
    isWidgetDisabled,
    isWidgetValueMatch,
} from "./widget-accessible-properties.js";
import { getTypeTag } from "./widget-getters.js";
import { isWindowActivated } from "./window-state.js";

/** An asymmetric matcher for text, such as `expect.stringContaining("Save")`. */
type AsymmetricTextMatcher = {
    /** Whether the text satisfies the matcher. */
    asymmetricMatch: (text: string) => boolean;
};

/** The expected value for a text matcher: an exact string, a regular expression or an asymmetric matcher. */
type TextExpectation = string | RegExp | AsymmetricTextMatcher;

/** Options controlling how `toHaveTextContent` normalizes the text it reads. */
type TextContentOptions = {
    /**
     * When true (the default), trim the text and collapse runs of whitespace into single spaces
     * before comparing. When false, only replace non-breaking spaces with regular ones.
     */
    normalizeWhitespace?: boolean | undefined;
};

/** The expected value for a style class: an exact class name, a regular expression or an asymmetric matcher. */
type ClassExpectation = string | RegExp | AsymmetricTextMatcher;
/** The outcome of a matcher: whether it passed, and the failure text built on demand. */
type MatcherResult = Pick<SyncMatcherResult, "message" | "pass">;

/** Decides whether two values are equal, or returns `undefined` to leave them to the test runner's deep equality. */
type EqualityTester = (actual: unknown, expected: unknown) => boolean | undefined;

/** The matcher state bound as `this`, supplying the test runner's deep equality check. */
type MatcherContext = {
    /** Compares a received value against an expected one, resolving asymmetric matchers. */
    equals: (actual: unknown, expected: unknown, customTesters?: EqualityTester[]) => boolean;
};

/** Compares text read from the received widget; with no expected value, asserts the text is non-empty. */
type TextMatcher = (received: unknown, expected?: TextExpectation) => MatcherResult;
/** Asserts a single state of the received widget, taking no expected value. */
type StateMatcher = (received: unknown) => MatcherResult;
/** Trailing arguments of the `ByRole` query family, as a containment matcher takes them. */
type RoleQueryArgs = [role: Gtk.AccessibleRole, options?: ByRoleOptions];
/** Trailing arguments of the text-based query families, as a containment matcher takes them. */
type TextQueryArgs = [text: Matcher, options?: MatcherOptions];
/** Counts the descendants a query family finds under the received widget. */
type ContainmentMatcher<Args extends unknown[]> = (received: unknown, ...args: Args) => MatcherResult;
type TextMatcherContext = { matcherName: string; widget: Gtk.Accessible; actual: string | null };
type MatcherSubject<S extends Gtk.Accessible> = (received: unknown, matcherName: string) => S;
type ClassArguments = { expected: ClassExpectation[]; isExact: boolean };
type QueryAll<Args extends unknown[]> = (container: Container, ...args: Args) => object[];

type BooleanAccessibleState =
    | Gtk.AccessibleState.BUSY
    | Gtk.AccessibleState.DISABLED
    | Gtk.AccessibleState.EXPANDED
    | Gtk.AccessibleState.HIDDEN
    | Gtk.AccessibleState.SELECTED
    | Gtk.AccessibleState.VISITED;

type TristateAccessibleState = Gtk.AccessibleState.CHECKED | Gtk.AccessibleState.PRESSED;

type StringAccessibleProperty =
    | Gtk.AccessibleProperty.DESCRIPTION
    | Gtk.AccessibleProperty.HELP_TEXT
    | Gtk.AccessibleProperty.KEY_SHORTCUTS
    | Gtk.AccessibleProperty.LABEL
    | Gtk.AccessibleProperty.PLACEHOLDER
    | Gtk.AccessibleProperty.ROLE_DESCRIPTION
    | Gtk.AccessibleProperty.VALUE_TEXT;

type BooleanAccessibleProperty =
    | Gtk.AccessibleProperty.HAS_POPUP
    | Gtk.AccessibleProperty.MODAL
    | Gtk.AccessibleProperty.MULTI_LINE
    | Gtk.AccessibleProperty.MULTI_SELECTABLE
    | Gtk.AccessibleProperty.READ_ONLY
    | Gtk.AccessibleProperty.REQUIRED;

type NumberAccessibleProperty =
    | Gtk.AccessibleProperty.LEVEL
    | Gtk.AccessibleProperty.VALUE_MAX
    | Gtk.AccessibleProperty.VALUE_MIN
    | Gtk.AccessibleProperty.VALUE_NOW;

/** A text matcher that also takes normalization options for the text it reads. */
type TextContentMatcher = (
    received: unknown,
    expected?: TextExpectation,
    options?: TextContentOptions,
) => MatcherResult;

/**
 * Signatures of the widget assertion matchers, keyed by the name each is registered under. The matchers that read
 * only the accessibility tree also accept accessible objects that are not widgets: `toHaveAccessibleName`,
 * `toHaveAccessibleDescription`, `toHaveAccessibleErrorMessage`, `toHaveAccessibleState`, `toHaveAccessibleProperty`,
 * `toHaveRole`, `toBeChecked`, `toBePartiallyChecked`, `toBePressed`, `toBePartiallyPressed`, `toBeInvalid`,
 * `toBeValid`, `toBeRequired`, and `toHaveValue` with a number.
 */
type MatcherImplementations = {
    /** Asserts the text an editable widget or combo box shows; with no argument, that it is not empty. */
    toHaveDisplayValue: TextMatcher;
    /**
     * Asserts the widget's own text, or its descendants' when it has none, contains or matches the expectation. An
     * empty string matches only a widget without text. An entry's placeholder is not part of its text.
     */
    toHaveTextContent: TextContentMatcher;
    /**
     * Asserts the widget's accessible name, empty when it has none; with no argument, that it has one. Under
     * `future.v3SpokenNames` the name is the one screen readers such as Orca speak: the name GTK gives them, or, when
     * that is empty, the names of the widget's `labelled-by` targets, taking the text of a target that has none. A
     * widget that is unmapped, or whose role is `NONE` or `PRESENTATION`, then has no name. Without the flag, a widget
     * that GTK leaves unnamed may still be named from its label property, `title` or the labels inside it.
     */
    toHaveAccessibleName: TextMatcher;
    /**
     * Asserts the accessible description a screen reader conveys, empty when the widget has none; with no argument,
     * that it has one. A widget that is unmapped, or whose role is `NONE` or `PRESENTATION`, has none. The description
     * is the one GTK computes, which is empty for a role that takes no name. With a `described-by` relation, GTK
     * computes it from the targets: each adds its `description`, or else the descriptions and tooltips of its content,
     * or else its tooltip. Without one, or under `future.v3UseGlitter` when the targets add nothing, GTK uses the
     * widget's `description`, then the descriptions and tooltips of its content if its role takes its name from
     * content, then its tooltip unless that is also its accessible name. The content includes an open popover only
     * without `future.v3UseGlitter`. The button inside a menu button, drop-down, scale button or dialog button has the
     * outer widget's description. When GTK's description is empty, screen readers such as Orca read the names of the
     * `described-by` targets instead, or the text of a target that has no name, unless that repeats the widget's
     * accessible name.
     */
    toHaveAccessibleDescription: TextMatcher;
    /**
     * Asserts the joined accessible names of the widget's `error-message` targets, read only while it is invalid.
     * Under `future.v3SpokenNames` a target gives the name GTK computes for it, or its text when that is empty.
     */
    toHaveAccessibleErrorMessage: TextMatcher;
    /** Asserts the text selected in an editable widget, empty when there is none; with no argument, that there is some. */
    toHaveSelection: TextMatcher;
    /**
     * Asserts an accessible state GTK holds for the widget, taking the value type that state carries, or an
     * asymmetric matcher, which is given a boolean state as 0 or 1. With no expected value, asserts only that the
     * state is set to something determinate.
     */
    toHaveAccessibleState: (
        this: MatcherContext,
        received: unknown,
        state: Gtk.AccessibleState,
        expected?: boolean | number,
    ) => MatcherResult;
    /**
     * Asserts an accessible property GTK holds for the widget, taking the value type that property
     * carries, or an asymmetric matcher. With no expected value, asserts only that the property is set. Numeric
     * properties compare the way `toHaveValue` and the `value` option of the `ByRole` queries do, within 0.001.
     */
    toHaveAccessibleProperty: (
        this: MatcherContext,
        received: unknown,
        property: Gtk.AccessibleProperty,
        expected?: AccessibleAttributeValue | AsymmetricTextMatcher,
    ) => MatcherResult;
    /** Asserts the widget's checked state is checked rather than unchecked or mixed. */
    toBeChecked: StateMatcher;
    /** Asserts the widget's checked state is mixed. */
    toBePartiallyChecked: StateMatcher;
    /** Asserts a `Gtk.ToggleButton` is active, and throws for any other widget. */
    toBePressed: StateMatcher;
    /** Asserts the widget's accessible pressed state is mixed, and throws when it exposes none. */
    toBePartiallyPressed: StateMatcher;
    /** Asserts the widget is insensitive, or sits inside an insensitive ancestor. */
    toBeDisabled: StateMatcher;
    /** Asserts the widget and all of its ancestors are sensitive. */
    toBeEnabled: StateMatcher;
    /**
     * Asserts the widget is in a window, as `toBeRooted` does, that it and its ancestors are all visible and
     * shown by their containers, as a collapsed revealer or an inactive stack page does not show its child,
     * and that none of them is fully transparent.
     */
    toBeVisible: StateMatcher;
    /** Asserts the widget's root is a window that is still in the toplevel list. */
    toBeRooted: StateMatcher;
    /** Asserts the widget has neither a child nor label text. */
    toBeEmptyWidget: StateMatcher;
    /** Asserts the widget's accessible invalid state is set to anything other than false. */
    toBeInvalid: StateMatcher;
    /** Asserts the widget's accessible invalid state is unset or false. */
    toBeValid: StateMatcher;
    /** Asserts the widget's accessible required state. */
    toBeRequired: StateMatcher;
    /** Asserts the widget holds the platform focus state. */
    toHaveFocus: StateMatcher;
    /**
     * Asserts a widget's numeric value, or its display value when a string is given. An asymmetric matcher may match
     * either value of a widget that has both, such as a `Gtk.SpinButton`.
     *
     * Numeric values come from GTK's accessibility tree, which ignores updates smaller than 0.001.
     * Only a widget that implements `Gtk.AccessibleRange`, such as `Gtk.Scale`, has one that
     * assistive technologies can read, and the matcher throws for any other.
     * Comparisons use that tolerance, matching `ByRole`'s `value` option and
     * `toHaveAccessibleProperty`. For paged widgets such as scrollbars, the accessible maximum is
     * the adjustment's upper bound minus its page size.
     */
    toHaveValue: (
        this: MatcherContext,
        received: unknown,
        expected?: number | string | AsymmetricTextMatcher,
    ) => MatcherResult;
    /** Asserts the widget's accessible role. */
    toHaveRole: (received: unknown, expected: Gtk.AccessibleRole) => MatcherResult;
    /** Asserts the widget is, or is an ancestor of, the given widget. */
    toContainElement: (received: unknown, descendant: Gtk.Accessible | null) => MatcherResult;
    /** Asserts the widget comes before the given widget in the widget tree, neither containing the other. */
    toAppearBefore: (received: unknown, other: Gtk.Accessible) => MatcherResult;
    /** Asserts the widget comes after the given widget in the widget tree, neither containing the other. */
    toAppearAfter: (received: unknown, other: Gtk.Accessible) => MatcherResult;
    /** Asserts at least one widget under the received one matches the `ByRole` query. */
    toContainAnyByRole: ContainmentMatcher<RoleQueryArgs>;
    /** Asserts exactly one widget under the received one matches the `ByRole` query. */
    toContainOneByRole: ContainmentMatcher<RoleQueryArgs>;
    /** Asserts at least one widget under the received one matches the `ByText` query. */
    toContainAnyByText: ContainmentMatcher<TextQueryArgs>;
    /** Asserts exactly one widget under the received one matches the `ByText` query. */
    toContainOneByText: ContainmentMatcher<TextQueryArgs>;
    /** Asserts at least one widget under the received one matches the `ByLabelText` query. */
    toContainAnyByLabelText: ContainmentMatcher<TextQueryArgs>;
    /** Asserts exactly one widget under the received one matches the `ByLabelText` query. */
    toContainOneByLabelText: ContainmentMatcher<TextQueryArgs>;
    /** Asserts at least one widget under the received one matches the `ByPlaceholderText` query. */
    toContainAnyByPlaceholderText: ContainmentMatcher<TextQueryArgs>;
    /** Asserts exactly one widget under the received one matches the `ByPlaceholderText` query. */
    toContainOneByPlaceholderText: ContainmentMatcher<TextQueryArgs>;
    /** Asserts at least one widget under the received one matches the `ByDisplayValue` query. */
    toContainAnyByDisplayValue: ContainmentMatcher<TextQueryArgs>;
    /** Asserts exactly one widget under the received one matches the `ByDisplayValue` query. */
    toContainOneByDisplayValue: ContainmentMatcher<TextQueryArgs>;
    /**
     * Asserts the widget carries every given style class, each a name, a space-separated list, a regular expression
     * or an asymmetric matcher. Pass `{ exact: true }` last to require exactly that set, which takes only names.
     */
    toHaveClass: (received: unknown, ...args: unknown[]) => MatcherResult;
    /**
     * Asserts the widget's `style` prop applied every given declaration, at the value an animation last gave it.
     * Both styles are compared as GTK reads them, so `"#ff0000"` equals `"rgb(255, 0, 0)"` and `padding: 4` includes
     * `paddingTop: 4`. A key starting with `&` compares the declarations of that nested block, and an `undefined`
     * value declares nothing, as in the prop. Throws when GTK rejects an expected declaration, or when there is none.
     *
     * GTK reports no computed style, so the matcher reads the `style` prop alone: what the widget's classes, its
     * ancestors or the theme declare does not count.
     */
    toHaveStyle: (received: unknown, expected: Style) => MatcherResult;
    /**
     * Asserts a GObject property, named as in GObject and looked up by its camel-cased accessor, equals the
     * expected value. With no expected value, asserts the property is set. Native objects compare by identity, or with
     * their `equal` method when their class has one, as `Gdk.RGBA` and `Gio.File` do.
     */
    toHaveObjectProperty: (this: MatcherContext, received: unknown, ...args: unknown[]) => MatcherResult;
};

type ExpectExtend = {
    extend: (m: MatcherImplementations) => void;
    addEqualityTesters: (testers: EqualityTester[]) => void;
};

/** The room chai leaves for a value in an assertion message. */
type InspectOptions = { truncate: number };

type AttributeExpectation = {
    label: string;
    comparison: string;
    expected: AccessibleAttributeValue | AsymmetricTextMatcher;
    actual: AccessibleAttributeValue | null;
    isPass: boolean;
    isReadingRounded: boolean;
};

const registration = { isRegistered: false };
const MIXED_TRISTATE: number = Gtk.AccessibleTristate.MIXED;
const ROUNDED_READING = ", which the accessibility tree rounds to six significant digits";
const displayValueMatcher: TextMatcher = textMatcher("toHaveDisplayValue", asWidget, getWidgetDisplayValue, "exact");

const toHaveAccessibleName: TextMatcher = textMatcher(
    "toHaveAccessibleName",
    asAccessible,
    (widget) => getWidgetAccessibleName(widget) ?? "",
    "exact",
);

const toHaveAccessibleDescription: TextMatcher = textMatcher(
    "toHaveAccessibleDescription",
    asAccessible,
    (widget) => getWidgetAccessibleDescription(widget) ?? "",
    "exact",
);

const toHaveAccessibleErrorMessage: TextMatcher = textMatcher(
    "toHaveAccessibleErrorMessage",
    asAccessible,
    readErrorMessageText,
    "exact",
);

const toHaveSelection: TextMatcher = textMatcher(
    "toHaveSelection",
    asWidget,
    (widget) => getWidgetSelection(widget) ?? "",
    "exact",
);

const toBePressed: StateMatcher = booleanStateMatcher(
    "toBePressed",
    "pressed",
    getWidgetPressedState,
    checkedInsteadHint,
);
const toBeRequired: StateMatcher = booleanStateMatcher("toBeRequired", "required", getWidgetRequiredState);

const toContainAnyByRole: ContainmentMatcher<RoleQueryArgs> = containmentMatcher(
    "toContainAnyByRole",
    false,
    queryAllByRole,
);

const toContainOneByRole: ContainmentMatcher<RoleQueryArgs> = containmentMatcher(
    "toContainOneByRole",
    true,
    queryAllByRole,
);

const toContainAnyByText: ContainmentMatcher<TextQueryArgs> = containmentMatcher(
    "toContainAnyByText",
    false,
    queryAllByText,
);

const toContainOneByText: ContainmentMatcher<TextQueryArgs> = containmentMatcher(
    "toContainOneByText",
    true,
    queryAllByText,
);

const toContainAnyByLabelText: ContainmentMatcher<TextQueryArgs> = containmentMatcher(
    "toContainAnyByLabelText",
    false,
    queryAllByLabelText,
);

const toContainOneByLabelText: ContainmentMatcher<TextQueryArgs> = containmentMatcher(
    "toContainOneByLabelText",
    true,
    queryAllByLabelText,
);

const toContainAnyByPlaceholderText: ContainmentMatcher<TextQueryArgs> = containmentMatcher(
    "toContainAnyByPlaceholderText",
    false,
    queryAllByPlaceholderText,
);

const toContainOneByPlaceholderText: ContainmentMatcher<TextQueryArgs> = containmentMatcher(
    "toContainOneByPlaceholderText",
    true,
    queryAllByPlaceholderText,
);

const toContainAnyByDisplayValue: ContainmentMatcher<TextQueryArgs> = containmentMatcher(
    "toContainAnyByDisplayValue",
    false,
    queryAllByDisplayValue,
);

const toContainOneByDisplayValue: ContainmentMatcher<TextQueryArgs> = containmentMatcher(
    "toContainOneByDisplayValue",
    true,
    queryAllByDisplayValue,
);

/** The widget assertion matchers keyed by name, suitable for passing to `expect.extend`. */
const matchers: MatcherImplementations = {
    toHaveDisplayValue,
    toHaveTextContent,
    toHaveAccessibleName,
    toHaveAccessibleDescription,
    toHaveAccessibleErrorMessage,
    toHaveSelection,
    toHaveAccessibleState,
    toHaveAccessibleProperty,
    toBeChecked,
    toBePartiallyChecked,
    toBePressed,
    toBePartiallyPressed,
    toBeDisabled,
    toBeEnabled,
    toBeVisible,
    toBeRooted,
    toBeEmptyWidget,
    toBeInvalid,
    toBeValid,
    toBeRequired,
    toHaveFocus,
    toHaveValue,
    toHaveRole,
    toContainElement,
    toAppearBefore,
    toAppearAfter,
    toContainAnyByRole,
    toContainOneByRole,
    toContainAnyByText,
    toContainOneByText,
    toContainAnyByLabelText,
    toContainOneByLabelText,
    toContainAnyByPlaceholderText,
    toContainOneByPlaceholderText,
    toContainAnyByDisplayValue,
    toContainOneByDisplayValue,
    toHaveClass,
    toHaveStyle,
    toHaveObjectProperty,
};

function asWidget(received: unknown, matcherName: string): Gtk.Widget {
    if (!(received instanceof Gtk.Widget)) {
        throw new TypeError(`${matcherName}: received value must be a Gtk.Widget, got ${describeValueKind(received)}`);
    }

    return received;
}

function asAccessible(received: unknown, matcherName: string): Gtk.Accessible {
    if (!(received instanceof Gtk.Accessible)) {
        throw new TypeError(
            `${matcherName}: received value must be a Gtk.Accessible, got ${describeValueKind(received)}`,
        );
    }

    return received;
}

const asObject = (received: unknown, matcherName: string): GObject.Object => {
    if (!(received instanceof GObject.Object)) {
        throw new TypeError(`${matcherName}: received value must be a GObject, got ${describeValueKind(received)}`);
    }

    return received;
};

const describeWidget = (widget: Gtk.Accessible): string => {
    const role = Gtk.AccessibleRole[widget.getAccessibleRole()];
    const name = getWidgetAccessibleName(widget);

    return name === null ? `<${role}>` : `<${role} name=${JSON.stringify(name)}>`;
};

/** Shortens a description to fit a message: chai prints an object's keys in place of text that fills `length`. */
const truncate = (description: string, length: number): string =>
    description.length < length ? description : `${description.slice(0, Math.max(0, length - 2))}…`;

const describeObject = (object: GObject.Object): string =>
    object instanceof Gtk.Widget ? describeWidget(object) : `<${getTypeTag(object)}>`;

const describeValue = (value: unknown): string =>
    value instanceof GObject.Object
        ? describeObject(value)
        : format(value, { min: true, plugins: [plugins.AsymmetricMatcher] });

const isAsymmetricMatcher = (value: unknown): value is AsymmetricTextMatcher =>
    typeof value === "object" && value !== null && typeof Reflect.get(value, "asymmetricMatch") === "function";

const isTextMatch = (actual: string, expected: TextExpectation, mode: "exact" | "substring"): boolean => {
    if (isAsymmetricMatcher(expected)) {
        return expected.asymmetricMatch(actual);
    }

    if (expected instanceof RegExp) {
        expected.lastIndex = 0;

        return expected.test(actual);
    }

    return mode === "exact" || expected === "" ? actual === expected : actual.includes(expected);
};

const describeExpected = (expected: TextExpectation): string =>
    typeof expected === "string"
        ? JSON.stringify(expected)
        : format(expected, { plugins: [plugins.AsymmetricMatcher] });

const negationPrefix = (isPass: boolean): string => (isPass ? "not " : "");

const nonEmptyResult = ({ matcherName, widget, actual }: TextMatcherContext): MatcherResult => {
    const isPass = actual !== null && actual !== "";

    return {
        pass: isPass,
        message: () =>
            `expected widget ${negationPrefix(isPass)}to have a non-empty value for ${matcherName}, ` +
            `but got ${JSON.stringify(actual)}\n${describeWidget(widget)}`,
    };
};

const matchedResult = (context: TextMatcherContext, expected: TextExpectation, isPass: boolean): MatcherResult => ({
    pass: isPass,
    message: () =>
        `expected widget ${negationPrefix(isPass)}${context.matcherName} ${describeExpected(expected)}, ` +
        `but received ${JSON.stringify(context.actual)}\n${describeWidget(context.widget)}`,
});

const stateResult = (widget: Gtk.Accessible, stateName: string, isPass: boolean): MatcherResult => ({
    pass: isPass,
    message: () => `expected widget ${negationPrefix(isPass)}to be ${stateName}\n${describeWidget(widget)}`,
});

const isHoldingFocus = (widget: Gtk.Widget, root: Gtk.Window): boolean => {
    const focus = root.getFocus();

    return focus !== null && (focus === widget || focus.isAncestor(widget));
};

const isFocusHeldByInactiveWindow = (widget: Gtk.Widget): boolean => {
    const root = widget.getRoot();

    return root instanceof Gtk.Window && !isWindowActivated(root) && isHoldingFocus(widget, root);
};

const focusResult = (widget: Gtk.Widget, isPass: boolean): MatcherResult => {
    if (isPass || !isFocusHeldByInactiveWindow(widget)) {
        return stateResult(widget, "focused", isPass);
    }

    return {
        pass: false,
        message: () =>
            "expected widget to be focused: its window has given it the focus, " +
            `but that window is not active\n${describeWidget(widget)}`,
    };
};

const describeAttributeValue = (value: AttributeExpectation["expected"] | null): string =>
    value === null ? "unset" : describeValue(value);

const attributeSetResult = (
    widget: Gtk.Accessible,
    label: string,
    actual: AccessibleAttributeValue | null,
): MatcherResult => {
    const isSet = actual !== null;

    return {
        pass: isSet,
        message: () => `expected widget ${negationPrefix(isSet)}to have ${label} set\n${describeWidget(widget)}`,
    };
};

const describeReading = (expectation: AttributeExpectation): string =>
    `${describeAttributeValue(expectation.actual)}${expectation.isReadingRounded ? ROUNDED_READING : ""}`;

const attributeValueResult = (widget: Gtk.Accessible, expectation: AttributeExpectation): MatcherResult => ({
    pass: expectation.isPass,
    message: () =>
        `expected widget ${negationPrefix(expectation.isPass)}to have ${expectation.label} ` +
        `${expectation.comparison} ${describeAttributeValue(expectation.expected)}, but received ` +
        `${describeReading(expectation)}\n${describeWidget(widget)}`,
});

const orderResult = (widget: Gtk.Widget, other: Gtk.Widget, position: string, isPass: boolean): MatcherResult => ({
    pass: isPass,
    message: () =>
        `expected widget ${negationPrefix(isPass)}to appear ${position} ${describeWidget(other)} ` +
        `in the widget tree\n${describeWidget(widget)}`,
});

const getTreeRoot = (widget: Gtk.Widget): Gtk.Widget => {
    let root = widget;
    let parent = root.getParent();

    while (parent) {
        root = parent;
        parent = root.getParent();
    }

    return root;
};

const isSeparateWidget = (first: Gtk.Widget, second: Gtk.Widget): boolean =>
    first !== second && !first.isAncestor(second) && !second.isAncestor(first);

const isPrecedingWidget = (root: Gtk.Widget, first: Gtk.Widget, second: Gtk.Widget): boolean => {
    for (const widget of descendants(root)) {
        if (widget === first) {
            return true;
        }

        if (widget === second) {
            return false;
        }
    }

    return false;
};

const isAppearingBefore = (first: Gtk.Widget, second: Gtk.Widget): boolean => {
    const root = getTreeRoot(first);

    return isSeparateWidget(first, second) && root === getTreeRoot(second) && isPrecedingWidget(root, first, second);
};

/** Leaves a native object and plain data to Vitest, whose `toMatchObject` compares the two by their properties. */
const nativeEqualityTester: EqualityTester = (actual, expected) =>
    hasHandle(actual) && hasHandle(expected) ? isSameNativeValue(actual, expected) : undefined;

const nativePropertyTester: EqualityTester = (actual, expected) =>
    hasHandle(actual) || hasHandle(expected) ? isSameNativeValue(actual, expected) : undefined;

const isClassMatch = (actual: string[], expected: ClassExpectation): boolean =>
    actual.some((name) => isTextMatch(name, expected, "exact"));

const isWidgetRooted = (widget: Gtk.Widget): boolean => {
    const root = widget.getRoot();

    if (root === null) {
        return false;
    }

    if (root instanceof Gtk.Window) {
        return Gtk.Window.listToplevels().includes(root);
    }

    return true;
};

const globalExpect = (): ExpectExtend | null => {
    const candidate: unknown = Reflect.get(globalThis, "expect");

    if (candidate && typeof (candidate as ExpectExtend).extend === "function") {
        return candidate as ExpectExtend;
    }

    return null;
};

function readErrorMessageText(widget: Gtk.Accessible): string | null {
    const state = getWidgetInvalidState(widget);

    if (state === null || state === Gtk.AccessibleInvalidState.FALSE) {
        return null;
    }

    const targets = getWidgetErrorMessage(widget);

    if (targets === null) {
        return null;
    }

    const texts = targets.map(getTargetName).filter((text) => text !== null);

    return texts.length > 0 ? texts.join(" ") : null;
}

function readObjectProperty(object: GObject.Object, name: string): unknown {
    const value: unknown = Reflect.apply(GObject.getProperty, undefined, [object, name]);

    return value;
}

function classEntries(entry: unknown): ClassExpectation[] {
    return entry instanceof RegExp || isAsymmetricMatcher(entry) ? [entry] : String(entry).split(/\s+/).filter(Boolean);
}

function parseClassArguments(args: unknown[]): ClassArguments {
    const last = args.at(-1);
    const isOptions =
        typeof last === "object" && last !== null && !(last instanceof RegExp) && !isAsymmetricMatcher(last);
    const isExact = isOptions && Reflect.get(last, "exact") === true;
    const entries = isOptions ? args.slice(0, -1) : args;

    return { expected: entries.flatMap(classEntries), isExact };
}

function exactClassResult(widget: Gtk.Widget, actual: string[], expected: ClassExpectation[]): MatcherResult {
    if (expected.some((entry) => typeof entry !== "string")) {
        throw new TypeError("toHaveClass: the exact option takes only class names");
    }

    const names = expected.map(String);
    const isPass = names.length === actual.length && names.every((name) => actual.includes(name));

    return {
        pass: isPass,
        message: () =>
            `expected widget ${negationPrefix(isPass)}to have exactly the classes ${JSON.stringify(names)}, ` +
            `but received ${JSON.stringify(actual)}\n${describeWidget(widget)}`,
    };
}

function textMatcher<S extends Gtk.Accessible>(
    matcherName: string,
    asSubject: MatcherSubject<S>,
    read: (widget: S) => string | null,
    mode: "exact" | "substring",
): TextMatcher {
    return (received: unknown, expected?: TextExpectation): MatcherResult => {
        const widget = asSubject(received, matcherName);
        const actual = read(widget);
        const context: TextMatcherContext = { matcherName, widget, actual };

        if (expected === undefined) {
            return nonEmptyResult(context);
        }

        return matchedResult(context, expected, actual !== null && isTextMatch(actual, expected, mode));
    };
}

function normalizeTextContent(text: string, options?: TextContentOptions): string {
    if (options?.normalizeWhitespace === false) {
        return text.replaceAll("\u{A0}", " ");
    }

    return getDefaultNormalizer()(text);
}

function toHaveTextContent(received: unknown, expected?: TextExpectation, options?: TextContentOptions): MatcherResult {
    const read = (widget: Gtk.Widget): string => normalizeTextContent(getWidgetTextContent(widget) ?? "", options);

    return textMatcher("toHaveTextContent", asWidget, read, "substring")(received, expected);
}

function notApplicable(matcherName: string, stateName: string, widget: Gtk.Accessible, hint = ""): Error {
    return new Error(
        `${matcherName}: widget does not expose a ${stateName} ` +
            `(role ${Gtk.AccessibleRole[widget.getAccessibleRole()]})${hint}\n${describeWidget(widget)}`,
    );
}

function pressedInsteadHint(widget: Gtk.Accessible): string {
    return getWidgetPressedState(widget) === null ? "" : "; it exposes a pressed state instead; use toBePressed";
}

function checkedInsteadHint(widget: Gtk.Accessible): string {
    return getWidgetCheckedState(widget) === null ? "" : "; it exposes a checked state instead; use toBeChecked";
}

function booleanStateMatcher(
    matcherName: string,
    stateName: string,
    read: (widget: Gtk.Accessible) => boolean | null,
    hint: (widget: Gtk.Accessible) => string = () => "",
): StateMatcher {
    return (received: unknown): MatcherResult => {
        const widget = asAccessible(received, matcherName);
        const state = read(widget);

        if (state === null) {
            throw notApplicable(matcherName, `${stateName} state`, widget, hint(widget));
        }

        return stateResult(widget, stateName, state);
    };
}

function containmentMatcher<Args extends unknown[]>(
    matcherName: string,
    isSingle: boolean,
    queryAll: QueryAll<Args>,
): ContainmentMatcher<Args> {
    const quantity = isSingle ? "exactly one widget" : "any widget";

    return (received: unknown, ...args: Args): MatcherResult => {
        const widget = asWidget(received, matcherName);
        const matches = queryAll(widget, ...args);
        const isPass = isSingle ? matches.length === 1 : matches.length > 0;

        return {
            pass: isPass,
            message: () =>
                `expected widget ${negationPrefix(isPass)}to contain ${quantity} matching ${matcherName}, ` +
                `but found ${String(matches.length)}\n${describeWidget(widget)}`,
        };
    };
}

function toHaveAccessibleState(
    this: MatcherContext,
    received: unknown,
    state: Gtk.AccessibleState,
    expected?: boolean | number,
): MatcherResult {
    const widget = asAccessible(received, "toHaveAccessibleState");
    const actual = readAccessibleState(widget, state);
    const label = `accessible state ${Gtk.AccessibleState[state]}`;

    if (expected === undefined) {
        return attributeSetResult(widget, label, actual);
    }

    const wanted = typeof expected === "boolean" ? Number(expected) : expected;

    return attributeValueResult(widget, {
        label,
        comparison: "equal to",
        expected: wanted,
        actual,
        isPass: this.equals(actual, wanted),
        isReadingRounded: false,
    });
}

const propertyLabel = (property: Gtk.AccessibleProperty): string =>
    `accessible property ${Gtk.AccessibleProperty[property]}`;

const propertyExpectation = (
    widget: Gtk.Accessible,
    property: Gtk.AccessibleProperty,
    expected: AccessibleAttributeValue | AsymmetricTextMatcher,
    actual: AccessibleAttributeValue | null,
    equals: MatcherContext["equals"],
): AttributeExpectation => {
    const label = propertyLabel(property);

    if (typeof expected === "number" && isAccessibleNumberProperty(property)) {
        return {
            label,
            comparison: `within ${String(ACCESSIBLE_NUMBER_TOLERANCE)} of`,
            expected,
            actual,
            isPass: isAccessibleNumberMatch(widget, property, expected),
            isReadingRounded: actual !== null,
        };
    }

    return {
        label,
        comparison: "equal to",
        expected,
        actual,
        isPass: equals(actual, expected),
        isReadingRounded: false,
    };
};

function toHaveAccessibleProperty(
    this: MatcherContext,
    received: unknown,
    property: Gtk.AccessibleProperty,
    expected?: AccessibleAttributeValue | AsymmetricTextMatcher,
): MatcherResult {
    const widget = asAccessible(received, "toHaveAccessibleProperty");
    const actual = readAccessibleProperty(widget, property);

    if (expected === undefined) {
        return attributeSetResult(widget, propertyLabel(property), actual);
    }

    return attributeValueResult(widget, propertyExpectation(widget, property, expected, actual, this.equals));
}

function toBePartiallyPressed(received: unknown): MatcherResult {
    const widget = asAccessible(received, "toBePartiallyPressed");
    const state = readAccessibleState(widget, Gtk.AccessibleState.PRESSED);

    if (state === null) {
        throw notApplicable("toBePartiallyPressed", "pressed state", widget, checkedInsteadHint(widget));
    }

    return stateResult(widget, "partially pressed", state === MIXED_TRISTATE);
}

function toAppearBefore(received: unknown, other: Gtk.Accessible): MatcherResult {
    const widget = asWidget(received, "toAppearBefore");
    const target = asWidget(other, "toAppearBefore");

    return orderResult(widget, target, "before", isAppearingBefore(widget, target));
}

function toAppearAfter(received: unknown, other: Gtk.Accessible): MatcherResult {
    const widget = asWidget(received, "toAppearAfter");
    const target = asWidget(other, "toAppearAfter");

    return orderResult(widget, target, "after", isAppearingBefore(target, widget));
}

function readCheckedState(widget: Gtk.Accessible, matcherName: string): CheckedState {
    const state = getWidgetCheckedState(widget);

    if (state === null) {
        throw notApplicable(matcherName, "checked state", widget, pressedInsteadHint(widget));
    }

    return state;
}

function toBeChecked(received: unknown): MatcherResult {
    const widget = asAccessible(received, "toBeChecked");

    return stateResult(widget, "checked", readCheckedState(widget, "toBeChecked") === "checked");
}

function toBePartiallyChecked(received: unknown): MatcherResult {
    const widget = asAccessible(received, "toBePartiallyChecked");

    return stateResult(widget, "partially checked", readCheckedState(widget, "toBePartiallyChecked") === "mixed");
}

function toHaveDisplayValue(received: unknown, expected?: TextExpectation): MatcherResult {
    const widget = asWidget(received, "toHaveDisplayValue");

    if (!hasDisplayValue(widget)) {
        throw notApplicable("toHaveDisplayValue", "display value", widget);
    }

    return displayValueMatcher(received, expected);
}

const describeValueExpectation = (expected: number | undefined): string =>
    expected === undefined ? "set" : `within ${String(ACCESSIBLE_NUMBER_TOLERANCE)} of ${String(expected)}`;

const readValues = (widget: Gtk.Accessible): (number | string)[] =>
    [getWidgetValueNow(widget), widget instanceof Gtk.Widget ? getWidgetDisplayValue(widget) : null].filter(
        (value) => value !== null,
    );

function toHaveValue(
    this: MatcherContext,
    received: unknown,
    expected?: number | string | AsymmetricTextMatcher,
): MatcherResult {
    const widget = asAccessible(received, "toHaveValue");

    if (typeof expected === "string") {
        return displayValueMatcher(received, expected);
    }

    if (isAsymmetricMatcher(expected)) {
        const values = readValues(widget);

        if (values.length === 0) {
            throw notApplicable("toHaveValue", "value", widget);
        }

        const isMatch = values.some((value) => this.equals(value, expected));

        return {
            pass: isMatch,
            message: () =>
                `expected widget ${negationPrefix(isMatch)}to have value ${describeExpected(expected)}, ` +
                `but received ${values.map(describeValue).join(" and ")}\n${describeWidget(widget)}`,
        };
    }

    const actual = getWidgetValueNow(widget);

    if (actual === null) {
        throw notApplicable("toHaveValue", "numeric value", widget);
    }

    const isPass = expected === undefined || isWidgetValueMatch(widget, "now", expected);

    return {
        pass: isPass,
        message: () =>
            `expected widget ${negationPrefix(isPass)}to have value ${describeValueExpectation(expected)}, ` +
            `but received ${String(actual)}${ROUNDED_READING}\n${describeWidget(widget)}`,
    };
}

function toBeDisabled(received: unknown): MatcherResult {
    const widget = asWidget(received, "toBeDisabled");

    return stateResult(widget, "disabled", isWidgetDisabled(widget));
}

function toBeEnabled(received: unknown): MatcherResult {
    const widget = asWidget(received, "toBeEnabled");

    return stateResult(widget, "enabled", !isWidgetDisabled(widget));
}

const HIDDEN_REASONS = {
    hidden: "is hidden",
    unshown: "is not shown by its parent",
    transparent: "has opacity 0",
} as const;

const hiddenResult = (widget: Gtk.Widget, reason: string): MatcherResult => ({
    pass: false,
    message: () => `expected widget to be visible, but ${reason}\n${describeWidget(widget)}`,
});

function toBeVisible(received: unknown): MatcherResult {
    const widget = asWidget(received, "toBeVisible");

    if (!isWidgetRooted(widget)) {
        return hiddenResult(widget, "it is in no window");
    }

    const hidden = findHiddenCause(widget);

    if (!hidden) {
        return stateResult(widget, "visible", true);
    }

    const subject = hidden.widget === widget ? "it" : `its ancestor ${describeWidget(hidden.widget)}`;

    return hiddenResult(widget, `${subject} ${HIDDEN_REASONS[hidden.cause]}`);
}

function toBeRooted(received: unknown): MatcherResult {
    if (received === null) {
        return { pass: false, message: () => "expected a widget to be rooted in a window, but received null" };
    }

    const widget = asWidget(received, "toBeRooted");

    return stateResult(widget, "rooted in a window", isWidgetRooted(widget));
}

function toBeEmptyWidget(received: unknown): MatcherResult {
    const widget = asWidget(received, "toBeEmptyWidget");

    return stateResult(widget, "empty", widget.getFirstChild() === null && !getWidgetLabelText(widget));
}

function toBeInvalid(received: unknown): MatcherResult {
    const widget = asAccessible(received, "toBeInvalid");
    const state = getWidgetInvalidState(widget);

    return stateResult(widget, "invalid", state !== null && state !== Gtk.AccessibleInvalidState.FALSE);
}

function toBeValid(received: unknown): MatcherResult {
    const widget = asAccessible(received, "toBeValid");
    const state = getWidgetInvalidState(widget);

    return stateResult(widget, "valid", state === null || state === Gtk.AccessibleInvalidState.FALSE);
}

function toHaveFocus(received: unknown): MatcherResult {
    const widget = asWidget(received, "toHaveFocus");

    return focusResult(widget, widget.getPlatformState(Gtk.AccessiblePlatformState.FOCUSED));
}

function toHaveRole(received: unknown, expected: Gtk.AccessibleRole): MatcherResult {
    const widget = asAccessible(received, "toHaveRole");
    const actual = widget.getAccessibleRole();
    const isPass = actual === expected;

    return {
        pass: isPass,
        message: () =>
            `expected widget ${negationPrefix(isPass)}to have role '${formatRole(expected)}', ` +
            `but received '${formatRole(actual)}'\n${describeWidget(widget)}`,
    };
}

function toContainElement(received: unknown, descendant: Gtk.Accessible | null): MatcherResult {
    const widget = asWidget(received, "toContainElement");
    const target = descendant === null ? null : asWidget(descendant, "toContainElement");
    const isPass = target !== null && (target === widget || target.isAncestor(widget));

    return {
        pass: isPass,
        message: () =>
            `expected widget ${negationPrefix(isPass)}to contain ` +
            `${target === null ? "null" : describeWidget(target)}\n${describeWidget(widget)}`,
    };
}

function toHaveClass(received: unknown, ...args: unknown[]): MatcherResult {
    const widget = asWidget(received, "toHaveClass");
    const actual = widget.getCssClasses();
    const { expected, isExact } = parseClassArguments(args);

    if (isExact) {
        return exactClassResult(widget, actual, expected);
    }

    if (expected.length === 0) {
        return stateResult(widget, "given any style class", actual.length > 0);
    }

    const isPass = expected.every((entry) => isClassMatch(actual, entry));

    return {
        pass: isPass,
        message: () =>
            `expected widget ${negationPrefix(isPass)}to have class ${expected.map(describeExpected).join(", ")}, ` +
            `but received ${JSON.stringify(actual)}\n${describeWidget(widget)}`,
    };
}

function toHaveStyle(received: unknown, style: Style): MatcherResult {
    const widget = asWidget(received, "toHaveStyle");
    const { expected, applied, isApplied } = compareStyle(widget, style);

    return {
        pass: isApplied,
        message: () =>
            `expected widget ${negationPrefix(isApplied)}to have style\n${expected}\n` +
            `but its style prop applied\n${applied === "" ? "nothing\n" : applied}\n${describeWidget(widget)}`,
    };
}

function toHaveObjectProperty(this: MatcherContext, received: unknown, ...args: unknown[]): MatcherResult {
    const object = asObject(received, "toHaveObjectProperty");
    const [name, expected] = args;
    const actual = readObjectProperty(object, String(name));

    if (args.length < 2) {
        const isSet = actual !== null && actual !== undefined;

        return {
            pass: isSet,
            message: () =>
                `expected ${describeObject(object)} ${negationPrefix(isSet)}to have a value for property ` +
                `"${String(name)}", but received ${describeValue(actual)}`,
        };
    }

    const isPass = this.equals(actual, expected, [nativePropertyTester]);

    return {
        pass: isPass,
        message: () =>
            `expected ${describeObject(object)} ${negationPrefix(isPass)}to have property "${String(name)}" ` +
            `equal to ${describeValue(expected)}, but received ${describeValue(actual)}`,
    };
}

/** Names a widget in the messages of failed assertions, which chai builds, and leaves `console.log` as it is. */
const registerWidgetDescription = (): void => {
    Object.defineProperty(Gtk.Widget.prototype, Symbol.for("chai/inspect"), {
        configurable: true,
        value(this: Gtk.Widget, options: InspectOptions): string {
            return truncate(describeWidget(this), options.truncate);
        },
    });
};

/**
 * Registers the widget matchers on the global `expect`, when one is available. Its deep equality then compares native
 * objects as `toHaveObjectProperty` does, and its failure messages name widgets by role and accessible name. Safe to
 * call more than once.
 */
const registerMatchers = (): void => {
    if (registration.isRegistered) {
        return;
    }

    const expect = globalExpect();

    if (!expect) {
        return;
    }

    expect.extend(matchers);
    expect.addEqualityTesters([nativeEqualityTester]);
    registerWidgetDescription();
    registration.isRegistered = true;
};

declare module "vitest" {
    /* oxlint-disable @typescript-eslint/no-unused-vars --
       declaration merging requires vitest's exact type parameters */
    interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown> {
        toHaveDisplayValue(expected?: TextExpectation): R;
        toHaveTextContent(expected?: TextExpectation, options?: TextContentOptions): R;
        toHaveAccessibleName(expected?: TextExpectation): R;
        toHaveAccessibleDescription(expected?: TextExpectation): R;
        toHaveAccessibleErrorMessage(expected?: TextExpectation): R;
        toHaveSelection(expected?: TextExpectation): R;
        toHaveAccessibleState(state: BooleanAccessibleState, expected?: boolean): R;
        toHaveAccessibleState(state: TristateAccessibleState, expected?: Gtk.AccessibleTristate): R;
        toHaveAccessibleState(state: Gtk.AccessibleState.INVALID, expected?: Gtk.AccessibleInvalidState): R;
        toHaveAccessibleProperty(property: StringAccessibleProperty, expected?: string | AsymmetricTextMatcher): R;
        toHaveAccessibleProperty(property: BooleanAccessibleProperty, expected?: boolean): R;
        toHaveAccessibleProperty(property: NumberAccessibleProperty, expected?: number): R;
        toHaveAccessibleProperty(
            property: Gtk.AccessibleProperty.AUTOCOMPLETE,
            expected?: Gtk.AccessibleAutocomplete,
        ): R;
        toHaveAccessibleProperty(property: Gtk.AccessibleProperty.ORIENTATION, expected?: Gtk.Orientation): R;
        toHaveAccessibleProperty(property: Gtk.AccessibleProperty.SORT, expected?: Gtk.AccessibleSort): R;
        toBeChecked(): R;
        toBePartiallyChecked(): R;
        toBePressed(): R;
        toBePartiallyPressed(): R;
        toBeDisabled(): R;
        toBeEnabled(): R;
        toBeVisible(): R;
        toBeRooted(): R;
        toBeEmptyWidget(): R;
        toBeInvalid(): R;
        toBeValid(): R;
        toBeRequired(): R;
        toHaveFocus(): R;
        toHaveValue(expected?: number | string | AsymmetricTextMatcher): R;
        toHaveRole(expected: Gtk.AccessibleRole): R;
        toContainElement(descendant: Gtk.Accessible | null): R;
        toAppearBefore(other: Gtk.Accessible): R;
        toAppearAfter(other: Gtk.Accessible): R;
        toContainAnyByRole(...args: RoleQueryArgs): R;
        toContainOneByRole(...args: RoleQueryArgs): R;
        toContainAnyByText(...args: TextQueryArgs): R;
        toContainOneByText(...args: TextQueryArgs): R;
        toContainAnyByLabelText(...args: TextQueryArgs): R;
        toContainOneByLabelText(...args: TextQueryArgs): R;
        toContainAnyByPlaceholderText(...args: TextQueryArgs): R;
        toContainOneByPlaceholderText(...args: TextQueryArgs): R;
        toContainAnyByDisplayValue(...args: TextQueryArgs): R;
        toContainOneByDisplayValue(...args: TextQueryArgs): R;
        toHaveClass(...args: (ClassExpectation | { exact: boolean })[]): R;
        toHaveStyle(expected: Style): R;
        toHaveObjectProperty(name: string, expected?: unknown): R;
    }
    /* oxlint-enable @typescript-eslint/no-unused-vars */
}

export {
    isTextMatch,
    matchers,
    registerMatchers,
    type AsymmetricTextMatcher,
    type ClassExpectation,
    type MatcherImplementations,
    type TextContentOptions,
    type TextExpectation,
};
