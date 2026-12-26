import * as Adw from "@gtkx/gi/adw";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { future } from "virtual:gtkx-config";
import {
    isAccessibleNumberMatch,
    readAccessibleBooleanProperty,
    readAccessibleFlag,
    readAccessibleInt,
    readAccessibleNumber,
    readAccessibleNumberText,
    readAccessibleRelation,
    readAccessibleState,
    readAccessibleString,
} from "./accessible-native.js";
import { EDITABLE_ROLES, type EditableTarget, isEditable, readEditableText } from "./editable.js";
import { getLinkText } from "./label-links.js";
import { isNameFromAuthor, isNameFromContent, isNameProhibited } from "./role-naming.js";
import {
    accessibleChildren,
    type ChildContainer,
    children,
    descendants,
    isNativeWidget,
    owningWidget,
    relationCandidates,
} from "./traversal.js";
import { callBooleanGetter, callStringGetter, getCallableMethod, readStringProperty } from "./widget-getters.js";

type WidgetValueField = "now" | "min" | "max";
type CheckedState = "checked" | "unchecked" | "mixed";

/** The states of a widget that a role query can require, each undefined when the widget does not have it. */
type WidgetStates = {
    checked: boolean | undefined;
    pressed: boolean | undefined;
    selected: boolean | undefined;
    expanded: boolean | undefined;
    busy: boolean | undefined;
};

const EDITABLE_TEXT_PROPERTY = "text";
const TEXT_PROPERTIES = ["label", EDITABLE_TEXT_PROPERTY, "title"];

const SELECTABLE_ROLES: Set<Gtk.AccessibleRole> = new Set<Gtk.AccessibleRole>([
    Gtk.AccessibleRole.ROW,
    Gtk.AccessibleRole.LIST_ITEM,
    Gtk.AccessibleRole.GRID_CELL,
    Gtk.AccessibleRole.OPTION,
    Gtk.AccessibleRole.TREE_ITEM,
]);

const PRESSED_BY_TRISTATE: Map<number, boolean> = new Map<number, boolean>([
    [Gtk.AccessibleTristate.FALSE, false],
    [Gtk.AccessibleTristate.TRUE, true],
]);

const CHECKED_BY_TRISTATE: Map<number, CheckedState> = new Map<number, CheckedState>([
    [Gtk.AccessibleTristate.FALSE, "unchecked"],
    [Gtk.AccessibleTristate.TRUE, "checked"],
    [Gtk.AccessibleTristate.MIXED, "mixed"],
]);

const VALUE_PROPERTIES: Record<WidgetValueField, Gtk.AccessibleProperty> = {
    now: Gtk.AccessibleProperty.VALUE_NOW,
    min: Gtk.AccessibleProperty.VALUE_MIN,
    max: Gtk.AccessibleProperty.VALUE_MAX,
};

const readAccessibleWidgets = (accessible: Gtk.Accessible, relation: Gtk.AccessibleRelation): Gtk.Widget[] | null => {
    const owner = owningWidget(accessible);

    if (owner === null) {
        return null;
    }

    const targets = readAccessibleRelation(accessible, relation, relationCandidates(owner));
    const widgets = targets.filter((target): target is Gtk.Widget => target instanceof Gtk.Widget);

    return widgets.length > 0 ? widgets : null;
};

const stripMnemonic = (text: string): string => text.replaceAll(/_(.)/g, "$1");
const isUnderlineUsed = (widget: object): boolean => callBooleanGetter(widget, "getUseUnderline") ?? false;

const readNamingText = (widget: object, property: string, value: string): string => {
    if (property === EDITABLE_TEXT_PROPERTY) {
        return value;
    }

    if (callBooleanGetter(widget, "getUseMarkup")) {
        return Pango.parseMarkup(value, -1, isUnderlineUsed(widget) ? "_" : "\0")[2];
    }

    return isUnderlineUsed(widget) ? stripMnemonic(value) : value;
};

const readFirstText = (widget: object, properties: string[]): string | null => {
    for (const property of properties) {
        const value = readStringProperty(widget, property);

        if (value) {
            return readNamingText(widget, property, value);
        }
    }

    return null;
};

const textDecoder = new TextDecoder();
const TRAILING_NULS = /\0+$/;

const readPropertyText = (widget: Gtk.Accessible): string | null =>
    widget instanceof Gtk.Label
        ? widget.getText() || null
        : (readFirstText(widget, TEXT_PROPERTIES) ?? (getLinkText(widget) || null));

const readAccessibleTextContents = (widget: Gtk.Accessible): string | null => {
    if (!(widget instanceof Gtk.AccessibleText)) {
        return null;
    }

    const contents = widget.vfuncGetContents(0, GLib.MAXUINT32).getData();
    const text = contents ? textDecoder.decode(contents).replace(TRAILING_NULS, "") : "";

    return text.length > 0 ? text : null;
};

/**
 * Returns a widget's own text by trying its label, text, and title properties in
 * order, then the text of the link when it is a label's link, then the contents it exposes
 * through `Gtk.AccessibleText`, or null when none produce a value.
 *
 * @param widget The widget to read text from.
 */
const getWidgetText = (widget: Gtk.Accessible): string | null =>
    readPropertyText(widget) ?? readAccessibleTextContents(widget);

const namingLabelText = (widget: Gtk.Accessible): string | null => {
    if (widget instanceof Gtk.Label) {
        return widget.getText();
    }

    const text = readAccessibleString(widget, Gtk.AccessibleProperty.LABEL);

    if (text === null) {
        return null;
    }

    return isUnderlineUsed(widget) ? stripMnemonic(text) : text;
};

const isNamingLabelRole = (role: Gtk.AccessibleRole, shouldIncludePresentation: boolean): boolean =>
    role === Gtk.AccessibleRole.LABEL || (shouldIncludePresentation && role === Gtk.AccessibleRole.PRESENTATION);

/** The children whose text counts toward a widget's name or description. Glitter leaves out popovers. */
const contentChildren = (widget: Gtk.Widget): Gtk.Widget[] =>
    [...children(widget)].filter((child) => !future.v3UseGlitter || !isNativeWidget(child));

const accessibleDescendants = function* (accessible: Gtk.Accessible): Generator<Gtk.Accessible> {
    for (const child of accessible instanceof Gtk.Widget
        ? contentChildren(accessible)
        : accessibleChildren(accessible)) {
        if (readAccessibleFlag(child, Gtk.AccessibleState.HIDDEN) !== true) {
            yield child;
            yield* accessibleDescendants(child);
        }
    }
};

const MENU_ITEM_ROLES: Set<Gtk.AccessibleRole> = new Set<Gtk.AccessibleRole>([
    Gtk.AccessibleRole.MENU_ITEM,
    Gtk.AccessibleRole.MENU_ITEM_CHECKBOX,
    Gtk.AccessibleRole.MENU_ITEM_RADIO,
]);

const collectLabels = (widget: Gtk.Accessible): string[] => {
    const isIncludePresentation = MENU_ITEM_ROLES.has(widget.getAccessibleRole());
    const labels: string[] = [];

    for (const descendant of accessibleDescendants(widget)) {
        if (!isNamingLabelRole(descendant.getAccessibleRole(), isIncludePresentation)) {
            continue;
        }

        const labelText = namingLabelText(descendant);

        if (labelText) {
            labels.push(labelText);
        }
    }

    return labels;
};

const getShownText = (widget: Gtk.Widget): string | null =>
    widget instanceof Gtk.Inscription ? widget.getText() : namingLabelText(widget);

const isPlaceholderLabel = (widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.Label && widget.getParent() instanceof Gtk.Text;

const isTextWidget = (widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.Label ||
    widget instanceof Gtk.Inscription ||
    widget.getAccessibleRole() === Gtk.AccessibleRole.LABEL;

const getWidgetLabelText = (widget: Gtk.Widget): string | null =>
    isTextWidget(widget) && !isPlaceholderLabel(widget)
        ? (getShownText(widget) ?? readAccessibleTextContents(widget))
        : null;

const textContentParts = (widget: Gtk.Widget): string[] => {
    if (isPlaceholderLabel(widget)) {
        return [];
    }

    const own = getWidgetText(widget);

    if (own !== null) {
        return [own];
    }

    return [...children(widget)].flatMap(textContentParts);
};

const getWidgetTextContent = (widget: Gtk.Widget): string | null => {
    const parts = textContentParts(widget);

    return parts.length > 0 ? parts.join(" ") : null;
};

const isDropDownFaceCandidate = (widget: Gtk.Widget): boolean =>
    !(widget instanceof Gtk.Popover) && widget.getVisible() && widget.getChildVisible();

const dropDownFace = function* (widget: ChildContainer): Generator<Gtk.Widget> {
    for (const child of children(widget)) {
        if (!isDropDownFaceCandidate(child)) {
            continue;
        }

        yield child;
        yield* dropDownFace(child);
    }
};

const dropDownFaceText = (widget: Gtk.Widget): string | null => {
    for (const child of dropDownFace(widget)) {
        const text = getWidgetLabelText(child);

        if (text !== null) {
            return text;
        }
    }

    return null;
};

const comboRowDisplayValue = (widget: Adw.ComboRow): string => {
    if (widget.getUseSubtitle()) {
        return widget.getSubtitle() ?? "";
    }

    const factory = widget.getFactory();
    const current = dropDownFace(widget).find(
        (child) => child instanceof Gtk.ListView && child.getFactory() === factory,
    );

    return current === undefined ? "" : (dropDownFaceText(current) ?? "");
};

const tabPanelTitle = (widget: Gtk.Widget): string | null => {
    const parent = widget.getParent();

    if (parent instanceof Gtk.Stack) {
        return parent.getPage(widget).getTitle() ?? null;
    }

    return null;
};

const nameFromAuthor = (widget: Gtk.Accessible, visited: Set<Gtk.Accessible>): string | null =>
    (isLabelPreferred(widget) ? null : getWidgetLabelledByName(widget, visited)) ??
    readAccessibleString(widget, Gtk.AccessibleProperty.LABEL) ??
    readFirstText(widget, ["title"]);

const nameFromContent = (widget: Gtk.Accessible): string | null => {
    const ownText = readPropertyText(widget);

    if (ownText) {
        return ownText;
    }

    const childLabels = collectLabels(widget);

    return childLabels.length > 0 ? childLabels.join(" ") : null;
};

const nameFromAllowedSources = (
    widget: Gtk.Accessible,
    role: Gtk.AccessibleRole,
    visited: Set<Gtk.Accessible>,
): string | null => {
    const authored = isNameFromAuthor(role) ? nameFromAuthor(widget, visited) : null;

    if (authored) {
        return authored;
    }

    const content = isNameFromContent(role) ? nameFromContent(widget) : null;

    if (content) {
        return content;
    }

    return isNameFromAuthor(role) ? callStringGetter(widget, "getTooltipText") : null;
};

/**
 * The name of a widget without `future.v3SpokenNames`. The widgets in `visited` are those whose `labelled-by` relations
 * led to this one. A widget labelled by itself adds its own text there, and a relation back to any other of them adds
 * none.
 */
const getInferredName = (widget: Gtk.Accessible, visited: Set<Gtk.Accessible> = new Set()): string | null => {
    const role = widget.getAccessibleRole();

    if (isNameProhibited(role)) {
        return null;
    }

    if (role === Gtk.AccessibleRole.TAB_PANEL && widget instanceof Gtk.Widget) {
        return tabPanelTitle(widget);
    }

    return nameFromAllowedSources(widget, role, visited);
};

/**
 * Returns a widget's accessible name, or null when it has none. Under `future.v3SpokenNames` it is the name screen
 * readers such as Orca speak: the name GTK computes, or, when that is empty, the names of the `labelled-by` targets,
 * or the text of a target that has none. Without the flag, a widget that GTK leaves unnamed may still be named from
 * its label property, `title` or content.
 *
 * @param widget The widget or accessible object to name.
 */
const getWidgetAccessibleName = (widget: Gtk.Accessible): string | null =>
    future.v3SpokenNames ? getSpokenName(widget) : getInferredName(widget);

const getWidgetName = (widget: Gtk.Widget): string | null => widget.getName();

const nonEmptyText = (text: string | null): string | null => (text === null || text === "" ? null : text);

const readPlaceholderProperty = (widget: Gtk.Widget): string | null =>
    nonEmptyText(readStringProperty(widget, "placeholderText"));

const getWidgetPlaceholderText = (widget: Gtk.Widget): string | null => {
    if (!EDITABLE_ROLES.has(widget.getAccessibleRole())) {
        return null;
    }

    return (
        nonEmptyText(callStringGetter(widget, "getPlaceholderText")) ??
        readPlaceholderProperty(widget) ??
        nonEmptyText(readAccessibleString(widget, Gtk.AccessibleProperty.PLACEHOLDER))
    );
};

const comboBoxDisplayValue = (widget: Gtk.Widget): string => {
    if (widget instanceof Adw.ComboRow) {
        return comboRowDisplayValue(widget);
    }

    return widget instanceof Gtk.DropDown
        ? (dropDownFaceText(widget) ?? getWidgetValueText(widget) ?? "")
        : (getWidgetValueText(widget) ?? dropDownFaceText(widget) ?? "");
};

const hasEditableValue = (widget: Gtk.Widget): widget is EditableTarget & Gtk.Widget =>
    widget instanceof Gtk.EditableLabel || (EDITABLE_ROLES.has(widget.getAccessibleRole()) && isEditable(widget));

const getWidgetDisplayValue = (widget: Gtk.Widget): string | null => {
    if (hasEditableValue(widget)) {
        return readEditableText(widget);
    }

    if (widget.getAccessibleRole() === Gtk.AccessibleRole.COMBO_BOX) {
        return comboBoxDisplayValue(widget);
    }

    return null;
};

const hasDisplayValue = (widget: Gtk.Widget): boolean =>
    hasEditableValue(widget) || widget.getAccessibleRole() === Gtk.AccessibleRole.COMBO_BOX;

const isWidgetDisabled = (widget: Gtk.Widget): boolean => !widget.isSensitive();

/**
 * Why a widget does not count as visible: the nearest widget, itself or an ancestor, that is hidden,
 * that its container does not show, such as a collapsed revealer's child or an inactive stack page,
 * or that is fully transparent.
 */
type HiddenCause = { widget: Gtk.Widget; cause: "hidden" | "unshown" | "transparent" };

const findHiddenCause = (widget: Gtk.Widget): HiddenCause | null => {
    let current: Gtk.Widget | null = widget;

    while (current) {
        if (!current.getVisible()) {
            return { widget: current, cause: "hidden" };
        }

        if (!current.getChildVisible()) {
            return { widget: current, cause: "unshown" };
        }

        if (current.getOpacity() === 0) {
            return { widget: current, cause: "transparent" };
        }

        current = current.getParent();
    }

    return null;
};

const getWidgetRequiredState = (widget: Gtk.Accessible): boolean | null =>
    readAccessibleBooleanProperty(widget, Gtk.AccessibleProperty.REQUIRED);

const readTextViewSelection = (view: Gtk.TextView): string | null => {
    const buffer = view.getBuffer();
    const [hasSelection, start, end] = buffer.getSelectionBounds();

    return hasSelection ? buffer.getText(start, end, true) : null;
};

const sliceSelectedText = (widget: Gtk.Widget, start: number, end: number): string | null => {
    const chars = getCallableMethod<[number, number], string | null>(widget, "getChars");

    if (chars) {
        return chars(start, end) ?? null;
    }

    const text = callStringGetter(widget, "getText");

    /* Selection bounds are code point offsets. */
    return text === null ? null : [...text].slice(start, end).join("");
};

const readBoundedSelection = (widget: Gtk.Widget): string | null => {
    const bounds = getCallableMethod<[], [boolean, number, number]>(widget, "getSelectionBounds");

    if (!bounds) {
        return null;
    }

    const [hasSelection, start, end] = bounds();

    return hasSelection ? sliceSelectedText(widget, start, end) : null;
};

const getWidgetSelection = (widget: Gtk.Widget): string | null =>
    widget instanceof Gtk.TextView ? readTextViewSelection(widget) : readBoundedSelection(widget);

const isRadioToggle = (widget: Gtk.Accessible): widget is Gtk.ToggleButton =>
    widget instanceof Gtk.ToggleButton && widget.getAccessibleRole() === Gtk.AccessibleRole.RADIO;

const getWidgetCheckedState = (widget: Gtk.Accessible): CheckedState | null => {
    const tristate = readAccessibleState(widget, Gtk.AccessibleState.CHECKED);
    const state = tristate === null ? undefined : CHECKED_BY_TRISTATE.get(tristate);

    if (state !== undefined) {
        return state;
    }

    if (!isRadioToggle(widget)) {
        return null;
    }

    return widget.getActive() ? "checked" : "unchecked";
};

const isWidgetChecked = (widget: Gtk.Accessible): boolean | null => {
    const state = getWidgetCheckedState(widget);

    return state === null || state === "mixed" ? null : state === "checked";
};

const getWidgetPressedState = (widget: Gtk.Accessible): boolean | null => {
    const tristate = readAccessibleState(widget, Gtk.AccessibleState.PRESSED);

    return tristate === null ? null : (PRESSED_BY_TRISTATE.get(tristate) ?? null);
};

const getWidgetExpandedState = (widget: Gtk.Accessible): boolean | null => {
    if (widget instanceof Gtk.TreeExpander) {
        return widget.getListRow()?.getExpanded() ?? null;
    }

    return readAccessibleFlag(widget, Gtk.AccessibleState.EXPANDED);
};

const getWidgetSelectedState = (widget: Gtk.Accessible): boolean | null => {
    const selected = readAccessibleFlag(widget, Gtk.AccessibleState.SELECTED);

    if (selected !== null) {
        return selected;
    }

    if (widget instanceof Gtk.Widget && SELECTABLE_ROLES.has(widget.getAccessibleRole())) {
        return (widget.getStateFlags() & Gtk.StateFlags.SELECTED) !== 0;
    }

    return null;
};

const getWidgetLevel = (widget: Gtk.Accessible): number | null =>
    readAccessibleInt(widget, Gtk.AccessibleProperty.LEVEL);

const getWidgetInvalidState = (widget: Gtk.Accessible): Gtk.AccessibleInvalidState | null =>
    readAccessibleState(widget, Gtk.AccessibleState.INVALID);

const getWidgetErrorMessage = (widget: Gtk.Accessible): Gtk.Widget[] | null =>
    readAccessibleWidgets(widget, Gtk.AccessibleRelation.ERROR_MESSAGE);

const getWidgetBusyState = (widget: Gtk.Accessible): boolean | null =>
    readAccessibleFlag(widget, Gtk.AccessibleState.BUSY);

const getWidgetStates = (widget: Gtk.Accessible): WidgetStates => ({
    checked: isWidgetChecked(widget) ?? undefined,
    pressed: getWidgetPressedState(widget) ?? undefined,
    selected: getWidgetSelectedState(widget) ?? undefined,
    expanded: getWidgetExpandedState(widget) ?? undefined,
    busy: getWidgetBusyState(widget) ?? undefined,
});

const getWidgetDescription = (widget: Gtk.Accessible): string | null =>
    readAccessibleString(widget, Gtk.AccessibleProperty.DESCRIPTION);

const getWidgetValueNow = (widget: Gtk.Accessible): number | null =>
    widget instanceof Gtk.AccessibleRange ? readAccessibleNumber(widget, Gtk.AccessibleProperty.VALUE_NOW) : null;

const getWidgetValueText = (widget: Gtk.Accessible): string | null =>
    readAccessibleString(widget, Gtk.AccessibleProperty.VALUE_TEXT);

const isWidgetValueMatch = (widget: Gtk.Accessible, field: WidgetValueField, expected: number): boolean =>
    widget instanceof Gtk.AccessibleRange && isAccessibleNumberMatch(widget, VALUE_PROPERTIES[field], expected);

const getWidgetOwnLabel = (widget: Gtk.Widget): string | null =>
    readAccessibleString(widget, Gtk.AccessibleProperty.LABEL);

const collectAccessibleNames = (targets: Gtk.Widget[]): string[] =>
    targets.map(getTargetName).filter((text): text is string => text !== null && text !== "");

const isSelfLabelling = (widget: Gtk.Widget, targets: Gtk.Widget[]): boolean => {
    const own = new Set(descendants(widget));

    return targets.every((target) => own.has(target));
};

/**
 * Whether the label of a drop-down names it instead of the item on its button, which GTK's template relates it to.
 * Glitter prefers the label, unless the app sets a relation of its own.
 */
const isLabelPreferred = (accessible: Gtk.Accessible): boolean =>
    future.v3UseGlitter &&
    accessible instanceof Gtk.DropDown &&
    Boolean(getWidgetOwnLabel(accessible)) &&
    isSelfLabelling(accessible, readAccessibleWidgets(accessible, Gtk.AccessibleRelation.LABELLED_BY) ?? []);

const joinTexts = (texts: string[]): string | null => (texts.length > 0 ? texts.join(" ") : null);

const labelledByText = (widget: Gtk.Widget, targets: Gtk.Widget[]): string | null =>
    joinTexts(collectAccessibleNames(targets.filter((target) => target !== widget)));

const referencedName = (target: Gtk.Widget, isPresentationIncluded: boolean, visited: Set<Gtk.Accessible>): string =>
    getInferredName(target, visited) ||
    (isPresentationIncluded ? namingLabelText(target) : null) ||
    collectLabels(target).join(" ");

const getWidgetLabelledByName = (widget: Gtk.Accessible, visited: Set<Gtk.Accessible>): string | null => {
    if (visited.has(widget)) {
        return null;
    }

    const targets = readAccessibleWidgets(widget, Gtk.AccessibleRelation.LABELLED_BY) ?? [];
    const isPresentationIncluded = MENU_ITEM_ROLES.has(widget.getAccessibleRole());
    const visitedNext = new Set([...visited, widget]);

    return joinTexts(
        targets
            .filter((target) => !visited.has(target))
            .map((target) => referencedName(target, isPresentationIncluded, visitedNext))
            .filter((text) => text !== ""),
    );
};

const getWidgetLabelledByText = (widget: Gtk.Widget): string | null => {
    const targets = readAccessibleWidgets(widget, Gtk.AccessibleRelation.LABELLED_BY);

    return targets === null ? null : labelledByText(widget, targets);
};

const getWidgetExternalLabelText = (widget: Gtk.Widget): string | null => {
    const targets = readAccessibleWidgets(widget, Gtk.AccessibleRelation.LABELLED_BY);

    return targets === null || isSelfLabelling(widget, targets) ? null : labelledByText(widget, targets);
};

/** The text a walk computes as GTK does: the accessible name or the accessible description. */
type TextProperty = Gtk.AccessibleProperty.LABEL | Gtk.AccessibleProperty.DESCRIPTION;

/** Where a text walk stands: on the widget it names or describes, on a relation target, or inside either's content. */
type TextSource = "widget" | "reference" | "content";

const TEXT_RELATIONS: Record<TextProperty, Gtk.AccessibleRelation> = {
    [Gtk.AccessibleProperty.LABEL]: Gtk.AccessibleRelation.LABELLED_BY,
    [Gtk.AccessibleProperty.DESCRIPTION]: Gtk.AccessibleRelation.DESCRIBED_BY,
};

const RANGE_ROLES: Set<Gtk.AccessibleRole> = new Set<Gtk.AccessibleRole>([
    Gtk.AccessibleRole.METER,
    Gtk.AccessibleRole.PROGRESS_BAR,
    Gtk.AccessibleRole.SCROLLBAR,
    Gtk.AccessibleRole.SLIDER,
    Gtk.AccessibleRole.SPIN_BUTTON,
]);

const hasVisibleText = (text: string | null): text is string => text !== null && /\S/.test(text);

/**
 * The text that a relation gives a widget, or null when the widget's own text counts instead: when it has no such
 * relation, and on Glitter also when the targets have no text or a drop-down's label is preferred. A target that is
 * still being read, as the row around a spin button, or that already gave its text adds none and keeps the widget's
 * own text out.
 */
const getRelatedParts = (
    accessible: Gtk.Accessible,
    property: TextProperty,
    visited: Set<Gtk.Widget>,
): string[] | null => {
    if (
        !Gtk.testAccessibleHasRelation(accessible, TEXT_RELATIONS[property]) ||
        (property === Gtk.AccessibleProperty.LABEL && isLabelPreferred(accessible))
    ) {
        return null;
    }

    const parts: string[] = [];
    let isTargetVisited = false;

    for (const target of readAccessibleWidgets(accessible, TEXT_RELATIONS[property]) ?? []) {
        if (visited.has(target)) {
            isTargetVisited = true;
        } else {
            visited.add(target);
            const targetParts = getTextParts(target, property, visited, "reference");

            if (targetParts.length === 0) {
                visited.delete(target);
            }

            parts.push(...targetParts);
        }
    }

    return parts.length === 0 && !isTargetVisited && future.v3UseGlitter ? null : parts;
};

const getControlValueParts = (accessible: Gtk.Accessible, role: Gtk.AccessibleRole): string[] | null => {
    if (role === Gtk.AccessibleRole.TEXT_BOX) {
        const text = isEditable(accessible) ? readEditableText(accessible) : null;

        return hasVisibleText(text) ? [text] : [];
    }

    if (!RANGE_ROLES.has(role)) {
        return null;
    }

    const value =
        readAccessibleString(accessible, Gtk.AccessibleProperty.VALUE_TEXT) ??
        readAccessibleNumberText(accessible, Gtk.AccessibleProperty.VALUE_NOW);

    return value === null ? [] : [value];
};

const isTooltipText = (widget: Gtk.Widget, property: TextProperty, tooltip: string | null): tooltip is string =>
    hasVisibleText(tooltip) &&
    (property === Gtk.AccessibleProperty.LABEL || tooltip !== getWidgetAccessibleName(widget));

const getTextParts = (
    accessible: Gtk.Accessible,
    property: TextProperty,
    visited: Set<Gtk.Widget>,
    source: TextSource,
): string[] => {
    if (source !== "reference" && readAccessibleFlag(accessible, Gtk.AccessibleState.HIDDEN) === true) {
        return [];
    }

    const role = accessible.getAccessibleRole();

    if (isNameFromAuthor(role)) {
        const related = source === "reference" ? null : getRelatedParts(accessible, property, visited);

        if (related !== null) {
            return related;
        }

        const text = readAccessibleString(accessible, property);

        if (text) {
            return [text];
        }
    }

    const controlValue =
        property === Gtk.AccessibleProperty.LABEL && source !== "widget"
            ? getControlValueParts(accessible, role)
            : null;

    if (controlValue !== null) {
        return controlValue;
    }

    if (!(accessible instanceof Gtk.Widget)) {
        const text = property === Gtk.AccessibleProperty.LABEL ? getLinkText(accessible) : null;

        return text ? [text] : [];
    }

    if (source !== "widget" || isNameFromContent(role)) {
        const content = contentChildren(accessible).flatMap((child) =>
            getTextParts(child, property, visited, "content"),
        );

        if (content.length > 0) {
            return content;
        }
    }

    const tooltip = accessible.getTooltipText();

    return isTooltipText(accessible, property, tooltip) ? [tooltip] : [];
};

const isButtonWrapper = (button: Gtk.Button, parent: Gtk.Widget): boolean =>
    parent instanceof Gtk.ColorDialogButton ||
    parent instanceof Gtk.FontDialogButton ||
    parent instanceof Gtk.ScaleButton ||
    (button instanceof Gtk.ToggleButton && (parent instanceof Gtk.DropDown || parent instanceof Gtk.MenuButton));

const findButtonWrapper = (accessible: Gtk.Accessible): Gtk.Widget | null => {
    if (!(accessible instanceof Gtk.Button)) {
        return null;
    }

    const parent = accessible.getParent();

    return parent !== null && isButtonWrapper(accessible, parent) ? parent : null;
};

const getComputedText = (accessible: Gtk.Accessible, property: TextProperty): string | null =>
    isNameProhibited(accessible.getAccessibleRole())
        ? null
        : joinTexts(getTextParts(findButtonWrapper(accessible) ?? accessible, property, new Set(), "widget"));

const readTextContents = (widget: Gtk.Widget): string | null =>
    readAccessibleTextContents(widget) ?? (widget instanceof Gtk.Editable ? widget.getText() || null : null);

const getOwnName = (widget: Gtk.Widget): string | null =>
    future.v3SpokenNames ? getComputedText(widget, Gtk.AccessibleProperty.LABEL) : getInferredName(widget);

const getPresentedName = (target: Gtk.Widget): string | null =>
    (readAccessibleFlag(target, Gtk.AccessibleState.HIDDEN) === true ? null : getOwnName(target)) ||
    readTextContents(target);

/**
 * Returns the name a relation target gives the widget it labels or explains: under `future.v3SpokenNames` the target's
 * GTK name, or its text when it has none, as screen readers read it, and otherwise its accessible name.
 *
 * @param target The `labelled-by` or `error-message` target.
 */
const getTargetName = (target: Gtk.Widget): string | null =>
    future.v3SpokenNames ? getPresentedName(target) : getInferredName(target);

const isPresented = (accessible: Gtk.Accessible): boolean => {
    const role = accessible.getAccessibleRole();

    return (
        role !== Gtk.AccessibleRole.NONE &&
        role !== Gtk.AccessibleRole.PRESENTATION &&
        readAccessibleFlag(accessible, Gtk.AccessibleState.HIDDEN) !== true
    );
};

const getRelationNames = (accessible: Gtk.Accessible, relation: Gtk.AccessibleRelation): string | null =>
    joinTexts(
        (readAccessibleWidgets(accessible, relation) ?? [])
            .map(getPresentedName)
            .filter((text): text is string => text !== null),
    );

const getSpokenName = (accessible: Gtk.Accessible): string | null =>
    isPresented(accessible)
        ? (getComputedText(accessible, Gtk.AccessibleProperty.LABEL) ??
          getRelationNames(accessible, Gtk.AccessibleRelation.LABELLED_BY))
        : null;

const getDescribedByNames = (accessible: Gtk.Accessible): string | null => {
    const text = getRelationNames(accessible, Gtk.AccessibleRelation.DESCRIBED_BY);

    return text === getWidgetAccessibleName(accessible) ? null : text;
};

/**
 * Returns the accessible description a screen reader conveys, or null when it is empty: the description GTK computes,
 * following GTK rather than the Accessible Name specification where the two differ, or else the names of the
 * `described-by` targets, as Orca reads them.
 *
 * @param accessible The widget or accessible object to describe.
 */
const getWidgetAccessibleDescription = (accessible: Gtk.Accessible): string | null =>
    isPresented(accessible)
        ? (getComputedText(accessible, Gtk.AccessibleProperty.DESCRIPTION) ?? getDescribedByNames(accessible))
        : null;

const isHiddenWithin = (widget: Gtk.Accessible, hiddenWidgets: Map<Gtk.Accessible, boolean>): boolean => {
    const cached = hiddenWidgets.get(widget);

    if (cached !== undefined) {
        return cached;
    }

    const parent = widget instanceof Gtk.Widget ? widget.getParent() : widget.getAccessibleParent();

    const isHidden =
        readAccessibleFlag(widget, Gtk.AccessibleState.HIDDEN) === true ||
        (parent !== null && isHiddenWithin(parent, hiddenWidgets));

    hiddenWidgets.set(widget, isHidden);

    return isHidden;
};

const buildInaccessibilityCheck = (): ((target: Gtk.Accessible) => boolean) => {
    const hiddenWidgets: Map<Gtk.Accessible, boolean> = new Map();

    return (target) => isHiddenWithin(target, hiddenWidgets);
};

/**
 * Returns whether a widget or another accessible object is excluded from the accessibility tree,
 * because it or one of its ancestors is marked hidden.
 *
 * @param target The widget or accessible object to test.
 */
const isInaccessible = (target: Gtk.Accessible): boolean => buildInaccessibilityCheck()(target);

export {
    buildInaccessibilityCheck,
    getShownText,
    isTextWidget,
    getWidgetText,
    getWidgetTextContent,
    getWidgetLabelText,
    getWidgetAccessibleName,
    getTargetName,
    getWidgetName,
    getWidgetPlaceholderText,
    getWidgetDisplayValue,
    hasDisplayValue,
    isWidgetDisabled,
    findHiddenCause,
    getWidgetRequiredState,
    getWidgetSelection,
    getWidgetAccessibleDescription,
    getWidgetCheckedState,
    isWidgetChecked,
    getWidgetPressedState,
    getWidgetExpandedState,
    getWidgetSelectedState,
    getWidgetLevel,
    getWidgetInvalidState,
    getWidgetErrorMessage,
    getWidgetBusyState,
    getWidgetStates,
    getWidgetDescription,
    getWidgetValueNow,
    getWidgetValueText,
    getWidgetOwnLabel,
    getWidgetExternalLabelText,
    getWidgetLabelledByText,
    isInaccessible,
    isWidgetValueMatch,
    type CheckedState,
    type WidgetStates,
    type WidgetValueField,
};
