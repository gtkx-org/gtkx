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
import {
    EDITABLE_ROLES,
    type EditableTarget,
    findTextField,
    isEditable,
    isPasswordWidget,
    readEditableText,
    readMaskedText,
    type TextReader,
} from "./editable.js";
import { getLinkText } from "./label-links.js";
import { isNameFromAuthor, isNameFromContent, isNameProhibited } from "./role-naming.js";
import {
    accessibleChildren,
    ancestorFor,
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

type WidgetStates = {
    checked: boolean | undefined;
    pressed: boolean | undefined;
    selected: boolean | undefined;
    expanded: boolean | undefined;
    busy: boolean | undefined;
    invalid: boolean | undefined;
    required: boolean | undefined;
};

type HiddenCause = { widget: Gtk.Widget; cause: "hidden" | "unshown" | "transparent" };
type TextProperty = Gtk.AccessibleProperty.LABEL | Gtk.AccessibleProperty.DESCRIPTION;
type TextSource = "widget" | "reference" | "content";
type TextRequest = { property: TextProperty; readText: TextReader; visited: Set<Gtk.Widget> };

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

const textDecoder = new TextDecoder();
const TRAILING_NULS = /\0+$/;

const MENU_ITEM_ROLES: Set<Gtk.AccessibleRole> = new Set<Gtk.AccessibleRole>([
    Gtk.AccessibleRole.MENU_ITEM,
    Gtk.AccessibleRole.MENU_ITEM_CHECKBOX,
    Gtk.AccessibleRole.MENU_ITEM_RADIO,
]);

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

const readMarkupText = (markup: string, accelMarker: string): string | null => {
    try {
        return Pango.parseMarkup(markup, -1, accelMarker)[2];
    } catch (error) {
        if (error instanceof GLib.Error) {
            return null;
        }

        throw error;
    }
};

const readNamingText = (widget: object, property: string, value: string): string | null => {
    if (property === EDITABLE_TEXT_PROPERTY) {
        return value;
    }

    if (callBooleanGetter(widget, "getUseMarkup")) {
        return readMarkupText(value, isUnderlineUsed(widget) ? "_" : "\0");
    }

    return isUnderlineUsed(widget) ? stripMnemonic(value) : value;
};

const readFirstText = (widget: object, properties: string[]): string | null => {
    for (const property of properties) {
        const value = readStringProperty(widget, property);
        const text = value ? readNamingText(widget, property, value) : null;

        if (text !== null) {
            return text;
        }
    }

    return null;
};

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
 * through `Gtk.AccessibleText`, or null when none produce a value. A property that holds markup counts
 * as empty when the markup is invalid, as GTK does not show it.
 *
 * @param widget The widget to read text from.
 */
const getWidgetText = (widget: Gtk.Accessible): string | null =>
    readPropertyText(widget) ?? readAccessibleTextContents(widget);

const nonEmptyText = (text: string | null): string | null => (text === null || text === "" ? null : text);

const readDisplayedText = (widget: Gtk.Editable): string => {
    const field = findTextField(widget);

    return field === null ? widget.getText() : (readAccessibleTextContents(field) ?? "");
};

const getWidgetMaskedText = (widget: Gtk.Accessible): string | null =>
    (isPasswordWidget(widget) ? nonEmptyText(readMaskedText(widget)) : null) ?? getWidgetText(widget);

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

const getWidgetAccessibleName = (widget: Gtk.Accessible, readText: TextReader): string | null =>
    future.v3SpokenNames ? getSpokenName(widget, readText) : getInferredName(widget);

const getWidgetName = (widget: Gtk.Widget): string | null => widget.getName();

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
    widget instanceof Gtk.EditableLabel ||
    (EDITABLE_ROLES.has(widget.getAccessibleRole()) &&
        isEditable(widget) &&
        ancestorFor(widget, Gtk.EditableLabel) === null);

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
    const isSelected = readAccessibleFlag(widget, Gtk.AccessibleState.SELECTED);

    if (isSelected !== null) {
        return isSelected;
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

const isWidgetInvalid = (widget: Gtk.Accessible): boolean | null => {
    const state = getWidgetInvalidState(widget);

    return state === null ? null : state !== Gtk.AccessibleInvalidState.FALSE;
};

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
    invalid: isWidgetInvalid(widget) ?? undefined,
    required: getWidgetRequiredState(widget) ?? undefined,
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
    targets
        .map((target) => getTargetName(target, readDisplayedText))
        .filter((text): text is string => text !== null && text !== "");

const isSelfLabelling = (widget: Gtk.Widget, targets: Gtk.Widget[]): boolean => {
    const own = new Set(descendants(widget));

    return targets.every((target) => own.has(target));
};

const isNamedByItsContent = (widget: Gtk.Widget): boolean =>
    widget instanceof Gtk.Button ||
    widget instanceof Gtk.DropDown ||
    widget instanceof Gtk.Expander ||
    widget instanceof Gtk.TreeExpander;

const isFrameLabel = (widget: Gtk.Widget, target: Gtk.Widget): boolean => {
    const parent = widget.getParent();

    return parent instanceof Gtk.Frame && parent.getLabelWidget() === target;
};

const isLabelPreferred = (accessible: Gtk.Accessible): boolean => {
    if (!future.v3UseGlitter || !(accessible instanceof Gtk.Widget) || !getWidgetOwnLabel(accessible)) {
        return false;
    }

    const [target, ...others] = readAccessibleWidgets(accessible, Gtk.AccessibleRelation.LABELLED_BY) ?? [];

    return (
        target !== undefined &&
        others.length === 0 &&
        (isFrameLabel(accessible, target) || (isNamedByItsContent(accessible) && target.isAncestor(accessible)))
    );
};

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

const hasVisibleText = (text: string | null): text is string => text !== null && /\S/.test(text);

const getReferencedParts = (target: Gtk.Widget, request: TextRequest): string[] => {
    request.visited.add(target);
    const parts = getTextParts(target, request, "reference");

    if (parts.length === 0) {
        request.visited.delete(target);
    }

    return parts;
};

const getRelatedParts = (accessible: Gtk.Accessible, request: TextRequest): string[] | null => {
    const { property, visited } = request;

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
            parts.push(...getReferencedParts(target, request));
        }
    }

    return parts.length === 0 && !isTargetVisited && future.v3UseGlitter ? null : parts;
};

const getControlValueParts = (
    accessible: Gtk.Accessible,
    role: Gtk.AccessibleRole,
    readText: TextReader,
): string[] | null => {
    if (role === Gtk.AccessibleRole.TEXT_BOX) {
        const text = accessible instanceof Gtk.Editable ? readText(accessible) : null;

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
    (property === Gtk.AccessibleProperty.LABEL || tooltip !== getWidgetAccessibleName(widget, readDisplayedText));

const isHiddenFrom = (source: TextSource, accessible: Gtk.Accessible): boolean =>
    source !== "reference" && readAccessibleFlag(accessible, Gtk.AccessibleState.HIDDEN) === true;

const getAuthorParts = (accessible: Gtk.Accessible, request: TextRequest, source: TextSource): string[] | null => {
    const related = source === "reference" ? null : getRelatedParts(accessible, request);

    if (related !== null) {
        return related;
    }

    const text = readAccessibleString(accessible, request.property);

    return text ? [text] : null;
};

const getLinkParts = (accessible: Gtk.Accessible, property: TextProperty): string[] => {
    const text = property === Gtk.AccessibleProperty.LABEL ? getLinkText(accessible) : null;

    return text ? [text] : [];
};

const getTooltipParts = (widget: Gtk.Widget, property: TextProperty): string[] => {
    const tooltip = widget.getTooltipText();

    return isTooltipText(widget, property, tooltip) ? [tooltip] : [];
};

const getTextParts = (accessible: Gtk.Accessible, request: TextRequest, source: TextSource): string[] => {
    if (isHiddenFrom(source, accessible)) {
        return [];
    }

    const { property, readText } = request;
    const role = accessible.getAccessibleRole();
    const authorParts = isNameFromAuthor(role) ? getAuthorParts(accessible, request, source) : null;

    if (authorParts !== null) {
        return authorParts;
    }

    const controlValue =
        property === Gtk.AccessibleProperty.LABEL && source !== "widget"
            ? getControlValueParts(accessible, role, readText)
            : null;

    if (controlValue !== null) {
        return controlValue;
    }

    if (!(accessible instanceof Gtk.Widget)) {
        return getLinkParts(accessible, property);
    }

    const content =
        source !== "widget" || isNameFromContent(role)
            ? contentChildren(accessible).flatMap((child) => getTextParts(child, request, "content"))
            : [];

    return content.length > 0 ? content : getTooltipParts(accessible, property);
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

const getComputedText = (accessible: Gtk.Accessible, property: TextProperty, readText: TextReader): string | null =>
    isNameProhibited(accessible.getAccessibleRole())
        ? null
        : joinTexts(
              getTextParts(
                  findButtonWrapper(accessible) ?? accessible,
                  { property, readText, visited: new Set() },
                  "widget",
              ),
          );

const readTextContents = (widget: Gtk.Widget, readText: TextReader): string | null => {
    const text = widget instanceof Gtk.Editable ? readText(widget) : readAccessibleTextContents(widget);

    return hasVisibleText(text) ? text : null;
};

const getOwnName = (widget: Gtk.Widget, readText: TextReader): string | null =>
    future.v3SpokenNames ? getComputedText(widget, Gtk.AccessibleProperty.LABEL, readText) : getInferredName(widget);

const getPresentedName = (target: Gtk.Widget, readText: TextReader): string | null =>
    (readAccessibleFlag(target, Gtk.AccessibleState.HIDDEN) === true ? null : getOwnName(target, readText)) ||
    readTextContents(target, readText);

const getTargetName = (target: Gtk.Widget, readText: TextReader): string | null =>
    future.v3SpokenNames ? getPresentedName(target, readText) : getInferredName(target);

const isPresented = (accessible: Gtk.Accessible): boolean => {
    const role = accessible.getAccessibleRole();

    return (
        role !== Gtk.AccessibleRole.NONE &&
        role !== Gtk.AccessibleRole.PRESENTATION &&
        readAccessibleFlag(accessible, Gtk.AccessibleState.HIDDEN) !== true
    );
};

const getRelationNames = (
    accessible: Gtk.Accessible,
    relation: Gtk.AccessibleRelation,
    readText: TextReader,
): string | null =>
    joinTexts(
        (readAccessibleWidgets(accessible, relation) ?? [])
            .map((target) => getPresentedName(target, readText))
            .filter((text): text is string => text !== null),
    );

const getSpokenName = (accessible: Gtk.Accessible, readText: TextReader): string | null =>
    isPresented(accessible)
        ? (getComputedText(accessible, Gtk.AccessibleProperty.LABEL, readText) ??
          getRelationNames(accessible, Gtk.AccessibleRelation.LABELLED_BY, readText))
        : null;

const getDescribedByNames = (accessible: Gtk.Accessible, readText: TextReader): string | null => {
    const text = getRelationNames(accessible, Gtk.AccessibleRelation.DESCRIBED_BY, readText);

    return text === getWidgetAccessibleName(accessible, readText) ? null : text;
};

const getWidgetAccessibleDescription = (accessible: Gtk.Accessible, readText: TextReader): string | null =>
    isPresented(accessible)
        ? (getComputedText(accessible, Gtk.AccessibleProperty.DESCRIPTION, readText) ??
          getDescribedByNames(accessible, readText))
        : null;

const isExcluded = (accessible: Gtk.Accessible): boolean =>
    future.v3SpokenNames
        ? !isPresented(accessible)
        : readAccessibleFlag(accessible, Gtk.AccessibleState.HIDDEN) === true;

const isHiddenWithin = (widget: Gtk.Accessible, hiddenWidgets: Map<Gtk.Accessible, boolean>): boolean => {
    const wasHidden = hiddenWidgets.get(widget);

    if (wasHidden !== undefined) {
        return wasHidden;
    }

    const parent = widget instanceof Gtk.Widget ? widget.getParent() : widget.getAccessibleParent();
    const isHidden = isExcluded(widget) || (parent !== null && isHiddenWithin(parent, hiddenWidgets));
    hiddenWidgets.set(widget, isHidden);

    return isHidden;
};

const buildInaccessibilityCheck = (): ((target: Gtk.Accessible) => boolean) => {
    const hiddenWidgets: Map<Gtk.Accessible, boolean> = new Map();

    return (target) => isHiddenWithin(target, hiddenWidgets);
};

/**
 * Returns whether a widget or another accessible object is excluded from the accessibility tree,
 * because it or one of its ancestors is marked hidden. With `future.v3SpokenNames`, the roles `NONE` and
 * `PRESENTATION` exclude a widget and everything inside it too.
 *
 * @param target The widget or accessible object to test.
 */
const isInaccessible = (target: Gtk.Accessible): boolean => buildInaccessibilityCheck()(target);

/**
 * Returns the accessible name of a widget or another accessible object, as `toHaveAccessibleName` compares it, or
 * an empty string when it has none.
 *
 * @param widget The widget or accessible object to name.
 */
const computeAccessibleName = (widget: Gtk.Accessible): string =>
    getWidgetAccessibleName(widget, readDisplayedText) ?? "";

/**
 * Returns the accessible description of a widget or another accessible object, as `toHaveAccessibleDescription`
 * compares it, or an empty string when it has none.
 *
 * @param widget The widget or accessible object to describe.
 */
const computeAccessibleDescription = (widget: Gtk.Accessible): string =>
    getWidgetAccessibleDescription(widget, readDisplayedText) ?? "";

export {
    buildInaccessibilityCheck,
    computeAccessibleDescription,
    computeAccessibleName,
    getShownText,
    isTextWidget,
    readDisplayedText,
    getWidgetMaskedText,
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
    isWidgetInvalid,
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
