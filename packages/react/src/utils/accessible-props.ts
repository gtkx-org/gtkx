import type { ArrayProp } from "@gtkx/runtime";
import * as Gtk from "@gtkx/gi/gtk";
import type { Props } from "../reconciler/registry.js";
import { runPropWrite } from "../reconciler/commit-errors.js";
import { isWidgetProperty, type TypeInfo } from "../reconciler/metadata.js";

/**
 * Accessibility props available on every widget. Each member maps to a GTK4 accessible attribute
 * (a `Gtk.AccessibleProperty`, `Gtk.AccessibleState`, or `Gtk.AccessibleRelation`) and is applied
 * to the widget's accessible interface. Setting a member to `null` or `undefined`, or dropping it from the
 * props, resets that attribute to its default.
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

type AccessiblePropertyDescriptor = {
    kind: "property";
    property: Gtk.AccessibleProperty;
};

type AccessibleStateDescriptor = {
    kind: "state";
    state: Gtk.AccessibleState;
};

type AccessibleRelationDescriptor = {
    kind: "relation";
    relation: Gtk.AccessibleRelation;
};

type AccessibleDescriptor = AccessiblePropertyDescriptor | AccessibleStateDescriptor | AccessibleRelationDescriptor;

const ACCESSIBLE_PROP_MAP: Record<keyof AccessibleProps, AccessibleDescriptor> = {
    accessibleAutocomplete: buildProperty(Gtk.AccessibleProperty.AUTOCOMPLETE),
    accessibleDescription: buildProperty(Gtk.AccessibleProperty.DESCRIPTION),
    accessibleHasPopup: buildProperty(Gtk.AccessibleProperty.HAS_POPUP),
    accessibleKeyShortcuts: buildProperty(Gtk.AccessibleProperty.KEY_SHORTCUTS),
    accessibleLabel: buildProperty(Gtk.AccessibleProperty.LABEL),
    accessibleLevel: buildProperty(Gtk.AccessibleProperty.LEVEL),
    accessibleModal: buildProperty(Gtk.AccessibleProperty.MODAL),
    accessibleMultiLine: buildProperty(Gtk.AccessibleProperty.MULTI_LINE),
    accessibleMultiSelectable: buildProperty(Gtk.AccessibleProperty.MULTI_SELECTABLE),
    accessibleOrientation: buildProperty(Gtk.AccessibleProperty.ORIENTATION),
    accessiblePlaceholder: buildProperty(Gtk.AccessibleProperty.PLACEHOLDER),
    accessibleReadOnly: buildProperty(Gtk.AccessibleProperty.READ_ONLY),
    accessibleRequired: buildProperty(Gtk.AccessibleProperty.REQUIRED),
    accessibleRoleDescription: buildProperty(Gtk.AccessibleProperty.ROLE_DESCRIPTION),
    accessibleSort: buildProperty(Gtk.AccessibleProperty.SORT),
    accessibleValueMax: buildProperty(Gtk.AccessibleProperty.VALUE_MAX),
    accessibleValueMin: buildProperty(Gtk.AccessibleProperty.VALUE_MIN),
    accessibleValueNow: buildProperty(Gtk.AccessibleProperty.VALUE_NOW),
    accessibleValueText: buildProperty(Gtk.AccessibleProperty.VALUE_TEXT),
    accessibleHelpText: buildProperty(Gtk.AccessibleProperty.HELP_TEXT),
    accessibleBusy: buildState(Gtk.AccessibleState.BUSY),
    accessibleChecked: buildState(Gtk.AccessibleState.CHECKED),
    accessibleDisabled: buildState(Gtk.AccessibleState.DISABLED),
    accessibleExpanded: buildState(Gtk.AccessibleState.EXPANDED),
    accessibleHidden: buildState(Gtk.AccessibleState.HIDDEN),
    accessibleInvalid: buildState(Gtk.AccessibleState.INVALID),
    accessiblePressed: buildState(Gtk.AccessibleState.PRESSED),
    accessibleSelected: buildState(Gtk.AccessibleState.SELECTED),
    accessibleVisited: buildState(Gtk.AccessibleState.VISITED),
    accessibleActiveDescendant: buildRelation(Gtk.AccessibleRelation.ACTIVE_DESCENDANT),
    accessibleColCount: buildRelation(Gtk.AccessibleRelation.COL_COUNT),
    accessibleColIndex: buildRelation(Gtk.AccessibleRelation.COL_INDEX),
    accessibleColIndexText: buildRelation(Gtk.AccessibleRelation.COL_INDEX_TEXT),
    accessibleColSpan: buildRelation(Gtk.AccessibleRelation.COL_SPAN),
    accessibleControls: buildRelation(Gtk.AccessibleRelation.CONTROLS),
    accessibleDescribedBy: buildRelation(Gtk.AccessibleRelation.DESCRIBED_BY),
    accessibleDetails: buildRelation(Gtk.AccessibleRelation.DETAILS),
    accessibleErrorMessage: buildRelation(Gtk.AccessibleRelation.ERROR_MESSAGE),
    accessibleFlowTo: buildRelation(Gtk.AccessibleRelation.FLOW_TO),
    accessibleLabelledBy: buildRelation(Gtk.AccessibleRelation.LABELLED_BY),
    accessibleOwns: buildRelation(Gtk.AccessibleRelation.OWNS),
    accessiblePosInSet: buildRelation(Gtk.AccessibleRelation.POS_IN_SET),
    accessibleRowCount: buildRelation(Gtk.AccessibleRelation.ROW_COUNT),
    accessibleRowIndex: buildRelation(Gtk.AccessibleRelation.ROW_INDEX),
    accessibleRowIndexText: buildRelation(Gtk.AccessibleRelation.ROW_INDEX_TEXT),
    accessibleRowSpan: buildRelation(Gtk.AccessibleRelation.ROW_SPAN),
    accessibleSetSize: buildRelation(Gtk.AccessibleRelation.SET_SIZE),
};

/**
 * The properties of GtkWidget that no accessible attribute depends on. The others, such as `sensitive` and
 * `tooltipMarkup`, set one, and GTK does not say which properties of its other types do, so none of those is listed.
 */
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

function buildProperty(property: Gtk.AccessibleProperty): AccessiblePropertyDescriptor {
    return {
        kind: "property",
        property,
    };
}

function buildState(state: Gtk.AccessibleState): AccessibleStateDescriptor {
    return {
        kind: "state",
        state,
    };
}

function buildRelation(relation: Gtk.AccessibleRelation): AccessibleRelationDescriptor {
    return {
        kind: "relation",
        relation,
    };
}

const isAccessibleProp = (name: string): name is keyof AccessibleProps => Object.hasOwn(ACCESSIBLE_PROP_MAP, name);

/**
 * Whether writing the prop `name` leaves every accessible attribute of an element of the type `info` describes as it
 * is. A property of the same name that a subclass declares itself may set one.
 */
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

function applyDescriptor(widget: Gtk.Accessible, descriptor: AccessibleDescriptor, value: AccessibleValue): void {
    switch (descriptor.kind) {
        case "property": {
            widget.updateProperty([descriptor.property], [value]);
            break;
        }
        case "state": {
            widget.updateState([descriptor.state], [value]);
            break;
        }
        case "relation": {
            widget.updateRelation([descriptor.relation], [value]);
            break;
        }
    }
}

function resetDescriptor(widget: Gtk.Accessible, descriptor: AccessibleDescriptor): void {
    switch (descriptor.kind) {
        case "property": {
            widget.resetProperty(descriptor.property);
            break;
        }
        case "state": {
            widget.resetState(descriptor.state);
            break;
        }
        case "relation": {
            widget.resetRelation(descriptor.relation);
            break;
        }
    }
}

const applyChangedProp = (widget: Gtk.Accessible, name: keyof AccessibleProps, newValue: unknown): void => {
    if (newValue == null) {
        resetDescriptor(widget, ACCESSIBLE_PROP_MAP[name]);
    } else {
        applyDescriptor(widget, ACCESSIBLE_PROP_MAP[name], newValue as AccessibleValue);
    }
};

const applyChangedProps = (widget: Gtk.Accessible, newProps: Props, isChanged: (name: string) => boolean): void => {
    for (const name in newProps) {
        if (!isAccessibleProp(name) || !isChanged(name)) {
            continue;
        }

        runPropWrite(widget, name, newProps[name], () => {
            applyChangedProp(widget, name, newProps[name]);
        });
    }
};

const isRemovedAccessibleProp = (name: string, oldProps: Props, newProps: Props): name is keyof AccessibleProps =>
    !Object.hasOwn(newProps, name) && isAccessibleProp(name) && oldProps[name] !== undefined;

const resetRemovedProps = (widget: Gtk.Accessible, oldProps: Props, newProps: Props): void => {
    for (const name in oldProps) {
        if (!isRemovedAccessibleProp(name, oldProps, newProps)) {
            continue;
        }

        resetDescriptor(widget, ACCESSIBLE_PROP_MAP[name]);
    }
};

const applyAccessibleProps = (widget: Gtk.Accessible, oldProps: Props | null, newProps: Props): void => {
    applyChangedProps(widget, newProps, () => true);

    if (oldProps) {
        resetRemovedProps(widget, oldProps, newProps);
    }
};

/**
 * Writes the accessible props whose values differ between `oldProps` and `newProps`, and resets those `newProps`
 * leaves out, for an update that wrote nothing through which GTK could have changed the others.
 */
const updateAccessibleProps = (widget: Gtk.Accessible, oldProps: Props, newProps: Props): void => {
    applyChangedProps(widget, newProps, (name) => !Object.is(oldProps[name], newProps[name]));
    resetRemovedProps(widget, oldProps, newProps);
};

export {
    isAccessibleProp,
    isNeutralWidgetProp,
    hasAccessibleProps,
    applyAccessibleProps,
    updateAccessibleProps,
    type AccessibleProps,
};
