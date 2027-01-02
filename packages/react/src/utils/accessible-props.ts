import type { ArrayProp } from "@gtkx/runtime";
import * as Gtk from "@gtkx/gi/gtk";
import type { Props } from "../reconciler/registry.js";
import { runPropWrite } from "../reconciler/commit-errors.js";
import { isWidgetProperty, type TypeInfo } from "../reconciler/metadata.js";
import { isSameNativeValue } from "../reconciler/native-values.js";
import {
    type AccessibleAttribute,
    type AccessibleAttributeValue,
    readAccessibleAttribute,
} from "./accessible-attributes.js";

/**
 * Accessibility props available on every widget. Each member maps to a GTK4 accessible attribute
 * (a `Gtk.AccessibleProperty`, `Gtk.AccessibleState`, or `Gtk.AccessibleRelation`) and is applied
 * to the widget's accessible interface, in place of the value the widget gives the attribute itself, such as the
 * text of a `GtkLabel` for its label. A member that is `undefined` or left out leaves the widget's own value, and
 * brings it back when it was set before. Setting a member to `null` leaves the attribute without a value.
 */
type AccessibleProps = {
    /** How the widget completes the text being typed into it. */
    accessibleAutocomplete?: Gtk.AccessibleAutocomplete | null | undefined;
    /** Longer description announced after the label. */
    accessibleDescription?: string | null | undefined;
    /** Whether activating the widget opens a popup. */
    accessibleHasPopup?: boolean | null | undefined;
    /** Keyboard shortcuts that activate the widget. */
    accessibleKeyShortcuts?: string | null | undefined;
    /**
     * Short name announced for the widget. GTK ignores it on a widget whose role takes no name, such as a plain
     * `GtkBox` or a `GtkDrawingArea`, so give such a widget a role that is named.
     *
     * @example
     * ```tsx
     * <GtkDrawingArea accessibleRole={Gtk.AccessibleRole.IMG} accessibleLabel="Usage chart" />;
     * ```
     */
    accessibleLabel?: string | null | undefined;
    /** Depth of the widget within a hierarchy of headings, list items, or tree rows. */
    accessibleLevel?: number | null | undefined;
    /** Whether the widget blocks interaction with everything behind it. */
    accessibleModal?: boolean | null | undefined;
    /** Whether the text input accepts more than one line. */
    accessibleMultiLine?: boolean | null | undefined;
    /** Whether more than one of the widget's items can be selected at a time. */
    accessibleMultiSelectable?: boolean | null | undefined;
    /** Whether the widget arranges its items horizontally or vertically. */
    accessibleOrientation?: Gtk.Orientation | null | undefined;
    /** Hint announced while the input is empty. */
    accessiblePlaceholder?: string | null | undefined;
    /** Whether the value can be read but not changed. */
    accessibleReadOnly?: boolean | null | undefined;
    /** Whether a value has to be supplied before the form can be submitted. */
    accessibleRequired?: boolean | null | undefined;
    /** Wording that replaces the default announcement of the widget's role. */
    accessibleRoleDescription?: string | null | undefined;
    /** Direction the widget's items are sorted in. */
    accessibleSort?: Gtk.AccessibleSort | null | undefined;
    /**
     * Upper bound of the widget's value range. Assistive technologies can read it only from a widget that implements
     * `Gtk.AccessibleRange`, such as `Gtk.Scale`.
     */
    accessibleValueMax?: number | null | undefined;
    /**
     * Lower bound of the widget's value range. Assistive technologies can read it only from a widget that implements
     * `Gtk.AccessibleRange`, such as `Gtk.Scale`.
     */
    accessibleValueMin?: number | null | undefined;
    /**
     * Current value within the widget's range. Assistive technologies can read it only from a widget that implements
     * `Gtk.AccessibleRange`, such as `Gtk.Scale`.
     */
    accessibleValueNow?: number | null | undefined;
    /** Wording announced in place of the numeric value. */
    accessibleValueText?: string | null | undefined;
    /** Help text describing how to use the widget. */
    accessibleHelpText?: string | null | undefined;
    /** Whether the widget is still loading and its content may yet change. */
    accessibleBusy?: boolean | null | undefined;
    /** Checked state of a check button or menu item, which may be mixed. */
    accessibleChecked?: Gtk.AccessibleTristate | null | undefined;
    /** Whether the widget is visible but cannot be edited or operated. */
    accessibleDisabled?: boolean | null | undefined;
    /** Whether the content the widget discloses is showing. */
    accessibleExpanded?: boolean | null | undefined;
    /** Whether the widget is kept out of the accessibility tree. */
    accessibleHidden?: boolean | null | undefined;
    /** Whether the entered value fails validation, and in what way. */
    accessibleInvalid?: Gtk.AccessibleInvalidState | null | undefined;
    /** Pressed state of a toggle button, which may be mixed. */
    accessiblePressed?: Gtk.AccessibleTristate | null | undefined;
    /** Whether the widget is selected within its container. */
    accessibleSelected?: boolean | null | undefined;
    /** Whether the link has already been followed. */
    accessibleVisited?: boolean | null | undefined;
    /** Descendant that holds the focus while the widget itself keeps it. */
    accessibleActiveDescendant?: Gtk.Accessible | null | undefined;
    /** Total number of columns in the table, including any that are not rendered. */
    accessibleColCount?: number | null | undefined;
    /** One-based column position of the cell within its table. */
    accessibleColIndex?: number | null | undefined;
    /** Wording announced in place of the numeric column position. */
    accessibleColIndexText?: string | null | undefined;
    /** Number of columns the cell spans. */
    accessibleColSpan?: number | null | undefined;
    /** Widgets whose content or presence this widget controls. */
    accessibleControls?: ArrayProp<Gtk.Accessible> | null | undefined;
    /** Widgets that describe this one. */
    accessibleDescribedBy?: ArrayProp<Gtk.Accessible> | null | undefined;
    /** Widgets holding extended detail about this one. */
    accessibleDetails?: ArrayProp<Gtk.Accessible> | null | undefined;
    /** Widgets holding the message that explains why the value is invalid. */
    accessibleErrorMessage?: ArrayProp<Gtk.Accessible> | null | undefined;
    /** Widgets to read next, overriding the default reading order. */
    accessibleFlowTo?: ArrayProp<Gtk.Accessible> | null | undefined;
    /** Widgets that label this one. */
    accessibleLabelledBy?: ArrayProp<Gtk.Accessible> | null | undefined;
    /** Widgets this one owns that the widget hierarchy does not already imply. */
    accessibleOwns?: ArrayProp<Gtk.Accessible> | null | undefined;
    /** One-based position of the widget within its set. */
    accessiblePosInSet?: number | null | undefined;
    /** Total number of rows in the table, including any that are not rendered. */
    accessibleRowCount?: number | null | undefined;
    /** One-based row position of the cell within its table. */
    accessibleRowIndex?: number | null | undefined;
    /** Wording announced in place of the numeric row position. */
    accessibleRowIndexText?: string | null | undefined;
    /** Number of rows the cell spans. */
    accessibleRowSpan?: number | null | undefined;
    /** Total number of items in the set the widget belongs to. */
    accessibleSetSize?: number | null | undefined;
};

type AccessibleValue = NonNullable<AccessibleProps[keyof AccessibleProps]>;

type HeldAttribute = {
    given: AccessibleValue | null;
    written: AccessibleAttributeValue | null;
    own: AccessibleAttributeValue | null;
};

const heldAttributes: WeakMap<Gtk.Accessible, Map<keyof AccessibleProps, HeldAttribute>> = new WeakMap();

const ACCESSIBLE_PROP_MAP: Record<keyof AccessibleProps, AccessibleAttribute> = {
    accessibleAutocomplete: property(Gtk.AccessibleProperty.AUTOCOMPLETE, "int"),
    accessibleDescription: property(Gtk.AccessibleProperty.DESCRIPTION, "string"),
    accessibleHasPopup: property(Gtk.AccessibleProperty.HAS_POPUP, "boolean"),
    accessibleKeyShortcuts: property(Gtk.AccessibleProperty.KEY_SHORTCUTS, "string"),
    accessibleLabel: property(Gtk.AccessibleProperty.LABEL, "string"),
    accessibleLevel: property(Gtk.AccessibleProperty.LEVEL, "int"),
    accessibleModal: property(Gtk.AccessibleProperty.MODAL, "boolean"),
    accessibleMultiLine: property(Gtk.AccessibleProperty.MULTI_LINE, "boolean"),
    accessibleMultiSelectable: property(Gtk.AccessibleProperty.MULTI_SELECTABLE, "boolean"),
    accessibleOrientation: property(Gtk.AccessibleProperty.ORIENTATION, "int"),
    accessiblePlaceholder: property(Gtk.AccessibleProperty.PLACEHOLDER, "string"),
    accessibleReadOnly: property(Gtk.AccessibleProperty.READ_ONLY, "boolean"),
    accessibleRequired: property(Gtk.AccessibleProperty.REQUIRED, "boolean"),
    accessibleRoleDescription: property(Gtk.AccessibleProperty.ROLE_DESCRIPTION, "string"),
    accessibleSort: property(Gtk.AccessibleProperty.SORT, "int"),
    accessibleValueMax: property(Gtk.AccessibleProperty.VALUE_MAX, "double"),
    accessibleValueMin: property(Gtk.AccessibleProperty.VALUE_MIN, "double"),
    accessibleValueNow: property(Gtk.AccessibleProperty.VALUE_NOW, "double"),
    accessibleValueText: property(Gtk.AccessibleProperty.VALUE_TEXT, "string"),
    accessibleHelpText: property(Gtk.AccessibleProperty.HELP_TEXT, "string"),
    accessibleBusy: state(Gtk.AccessibleState.BUSY, "boolean"),
    accessibleChecked: state(Gtk.AccessibleState.CHECKED, "int"),
    accessibleDisabled: state(Gtk.AccessibleState.DISABLED, "boolean"),
    accessibleExpanded: state(Gtk.AccessibleState.EXPANDED, "int"),
    accessibleHidden: state(Gtk.AccessibleState.HIDDEN, "boolean"),
    accessibleInvalid: state(Gtk.AccessibleState.INVALID, "int"),
    accessiblePressed: state(Gtk.AccessibleState.PRESSED, "int"),
    accessibleSelected: state(Gtk.AccessibleState.SELECTED, "int"),
    accessibleVisited: state(Gtk.AccessibleState.VISITED, "int"),
    accessibleActiveDescendant: relation(Gtk.AccessibleRelation.ACTIVE_DESCENDANT, "object"),
    accessibleColCount: relation(Gtk.AccessibleRelation.COL_COUNT, "int"),
    accessibleColIndex: relation(Gtk.AccessibleRelation.COL_INDEX, "int"),
    accessibleColIndexText: relation(Gtk.AccessibleRelation.COL_INDEX_TEXT, "string"),
    accessibleColSpan: relation(Gtk.AccessibleRelation.COL_SPAN, "int"),
    accessibleControls: relation(Gtk.AccessibleRelation.CONTROLS, "list"),
    accessibleDescribedBy: relation(Gtk.AccessibleRelation.DESCRIBED_BY, "list"),
    accessibleDetails: relation(Gtk.AccessibleRelation.DETAILS, "list"),
    accessibleErrorMessage: relation(Gtk.AccessibleRelation.ERROR_MESSAGE, "list"),
    accessibleFlowTo: relation(Gtk.AccessibleRelation.FLOW_TO, "list"),
    accessibleLabelledBy: relation(Gtk.AccessibleRelation.LABELLED_BY, "list"),
    accessibleOwns: relation(Gtk.AccessibleRelation.OWNS, "list"),
    accessiblePosInSet: relation(Gtk.AccessibleRelation.POS_IN_SET, "int"),
    accessibleRowCount: relation(Gtk.AccessibleRelation.ROW_COUNT, "int"),
    accessibleRowIndex: relation(Gtk.AccessibleRelation.ROW_INDEX, "int"),
    accessibleRowIndexText: relation(Gtk.AccessibleRelation.ROW_INDEX_TEXT, "string"),
    accessibleRowSpan: relation(Gtk.AccessibleRelation.ROW_SPAN, "int"),
    accessibleSetSize: relation(Gtk.AccessibleRelation.SET_SIZE, "int"),
};

const NEUTRAL_WIDGET_PROPS = new Set([
    "canFocus",
    "canTarget",
    "cssClasses",
    "cursor",
    "focusOnClick",
    "focusable",
    "halign",
    "hasTooltip",
    "heightRequest",
    "hexpand",
    "hexpandSet",
    "layoutManager",
    "limitEvents",
    "marginBottom",
    "marginEnd",
    "marginStart",
    "marginTop",
    "name",
    "opacity",
    "overflow",
    "receivesDefault",
    "valign",
    "vexpand",
    "vexpandSet",
    "widthRequest",
]);

function property(id: Gtk.AccessibleProperty, type: AccessibleAttribute["type"]): AccessibleAttribute {
    return { kind: "property", id, type };
}

function state(id: Gtk.AccessibleState, type: AccessibleAttribute["type"]): AccessibleAttribute {
    return { kind: "state", id, type };
}

function relation(id: Gtk.AccessibleRelation, type: AccessibleAttribute["type"]): AccessibleAttribute {
    return { kind: "relation", id, type };
}

const isAccessibleProp = (name: string): name is keyof AccessibleProps => Object.hasOwn(ACCESSIBLE_PROP_MAP, name);

const isNeutralWidgetProp = (info: TypeInfo, name: string): boolean =>
    NEUTRAL_WIDGET_PROPS.has(name) && isWidgetProperty(info, name);

const hasAccessibleProps = (props: Props): boolean => {
    for (const name in props) {
        if (isAccessibleProp(name)) {
            return true;
        }
    }

    return false;
};

const updateAttribute = (widget: Gtk.Accessible, { kind, id }: AccessibleAttribute, value: AccessibleValue): void => {
    switch (kind) {
        case "property": {
            widget.updateProperty([id], [value]);
            break;
        }
        case "state": {
            widget.updateState([id], [value]);
            break;
        }
        case "relation": {
            widget.updateRelation([id], [value]);
            break;
        }
    }
};

const resetAttribute = (widget: Gtk.Accessible, { kind, id }: AccessibleAttribute): void => {
    switch (kind) {
        case "property": {
            widget.resetProperty(id);
            break;
        }
        case "state": {
            widget.resetState(id);
            break;
        }
        case "relation": {
            widget.resetRelation(id);
            break;
        }
    }
};

const writeAttribute = (
    widget: Gtk.Accessible,
    attribute: AccessibleAttribute,
    value: AccessibleValue | null,
): void => {
    if (value === null) {
        resetAttribute(widget, attribute);
    } else {
        updateAttribute(widget, attribute, value);
    }
};

const holdAccessibleProp = (
    widget: Gtk.Accessible,
    held: Map<keyof AccessibleProps, HeldAttribute>,
    name: keyof AccessibleProps,
    given: AccessibleValue | null,
): void => {
    const attribute = ACCESSIBLE_PROP_MAP[name];
    const last = held.get(name);
    const current = readAccessibleAttribute(widget, attribute);
    const isHeld = last !== undefined && isSameNativeValue(current, last.written);

    if (isHeld && isSameNativeValue(given, last.given)) {
        return;
    }

    writeAttribute(widget, attribute, given);
    const written = readAccessibleAttribute(widget, attribute);
    held.set(name, { given, written, own: isHeld ? last.own : current });
};

const holdAccessibleProps = (
    widget: Gtk.Accessible,
    props: Props,
    isDue: (name: string) => boolean = () => true,
): void => {
    for (const name in props) {
        if (!isAccessibleProp(name) || props[name] === undefined || !isDue(name)) {
            continue;
        }

        const given = props[name] as AccessibleValue | null;
        const held = heldAttributes.getOrInsertComputed(widget, () => new Map());

        runPropWrite(widget, name, given, () => {
            holdAccessibleProp(widget, held, name, given);
        });
    }
};

const releaseAccessibleProps = (widget: Gtk.Accessible, props: Props): void => {
    const held = heldAttributes.get(widget);

    for (const [name, { written, own }] of held ?? []) {
        if (props[name] !== undefined) {
            continue;
        }

        const attribute = ACCESSIBLE_PROP_MAP[name];
        held?.delete(name);

        if (isSameNativeValue(readAccessibleAttribute(widget, attribute), written)) {
            writeAttribute(widget, attribute, own);
        }
    }
};

export {
    isAccessibleProp,
    isNeutralWidgetProp,
    hasAccessibleProps,
    holdAccessibleProps,
    releaseAccessibleProps,
    type AccessibleProps,
};
