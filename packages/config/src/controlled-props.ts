import { upperFirst } from "@gtkx/utils";

/** How GTKX keeps one controlled prop at its rendered value. */
type ControlledProp = {
    /** Signal the widget emits when the user changes the prop, such as `value-changed` or `notify::active`. */
    signal: string;
    /**
     * Other signals the widget emits for the same change, such as a notebook's `switch-page`. In development, an
     * element that passes the prop warns unless it has a handler for one of these, for `signal`, or for the prop's
     * notification, which a bare `onNotify` also receives.
     */
    reportedBy?: string[] | undefined;
    /**
     * Prop of the widget the user changes the value through, the element itself or the text view showing a buffer,
     * that keeps the user from changing it while false, such as `editable` for text. Pass an array when the user is
     * kept from it only while every one of several props is false. In development, an element whose widget has them
     * set to false does not warn about a missing handler.
     */
    enabledBy?: string | string[] | undefined;
    /**
     * Props holding the lowest and highest value the widget currently accepts. A third one, such as the `pageSize` of
     * an adjustment, holds a length to subtract from the highest. GTKX writes the rendered value clamped to them, and
     * checks it again whenever they change, so a value out of reach settles on the nearest one the widget accepts and
     * returns once it comes into reach.
     */
    range?: [min: string, max: string, length?: string | undefined] | undefined;
    /**
     * Whether the value is the `name` of one of the element's children, or of the page the element creates for one,
     * such as the page a preferences dialog shows. GTKX then leaves it out of construction, writes it only while a
     * child the element holds has that name, and writes it again when a child with that name is placed, so a page
     * rendered after the element or removed and added back is shown, with or without `future.v3ControlledRestore`. In
     * development, it warns when a commit ends and no child has the name.
     */
    namesChild?: boolean | undefined;
    /**
     * Property of the element holding the list model of the children the value is a position among, such as a
     * notebook's `pages`. GTKX then writes the value again when placing children adds the one at that position to that
     * model, so a page rendered after the element or removed and added back is the one selected, with or without
     * `future.v3ControlledRestore`.
     */
    positionIn?: string | undefined;
    /**
     * Signal through which the user asks for a change that could not be undone, such as closing a window, which
     * destroys it. Once the app's own handlers have run, GTKX stops the signal by returning `true`, so only the app
     * makes the change, by rendering it.
     */
    refusedSignal?: string | undefined;
    /**
     * Prop that lets the widget make the change the refused signal asks for itself, before GTKX can refuse it, as
     * `hideOnClose` hides a window. While it is `false`, the prop never changes when the user asks, so only the refused
     * signal's handler reports the request.
     */
    refusedUnless?: string | undefined;
    /**
     * Whether writing the prop shows something anchored to the widget, such as a menu button's popover, which the
     * compositor only places once the widget is mapped in a window that has painted a frame. With or without
     * `future.v3ControlledRestore`, GTKX leaves the prop out of construction and writes `true` only then, after the
     * commit that renders it, and an `Activity` boundary around the widget closes it while hidden and opens it again
     * on reveal.
     */
    isAnchored?: boolean | undefined;
};

/**
 * Props that hold state the user edits, keyed by GLib type name. Under `future.v3ControlledRestore`, GTKX restores
 * each one to its rendered value after every change the user makes. Every element that has one also takes its
 * `default*` prop, named by {@link defaultPropName}. Subtypes inherit the entries of their ancestors and interfaces.
 * An app adds entries, or replaces these, through `controlledProps` in `elements.config`.
 */
const CONTROLLED_PROPS: Record<string, Record<string, ControlledProp>> = {
    AdwComboRow: { selected: { signal: "notify::selected", reportedBy: ["notify::selected-item"] } },
    AdwExpanderRow: {
        enableExpansion: { signal: "notify::enable-expansion", enabledBy: "showEnableSwitch" },
        expanded: { signal: "notify::expanded" },
    },
    AdwPreferencesDialog: {
        visiblePageName: {
            signal: "notify::visible-page-name",
            reportedBy: ["notify::visible-page"],
            namesChild: true,
        },
    },
    AdwPreferencesWindow: {
        visiblePageName: {
            signal: "notify::visible-page-name",
            reportedBy: ["notify::visible-page"],
            namesChild: true,
        },
    },
    AdwSidebar: {
        selected: {
            signal: "notify::selected",
            reportedBy: ["notify::selected-item", "activated"],
            positionIn: "items",
        },
    },
    AdwSpinRow: { value: { signal: "notify::value", reportedBy: ["changed"] } },
    AdwSwitchRow: { active: { signal: "notify::active" } },
    GtkAdjustment: { value: { signal: "value-changed", range: ["lower", "upper", "pageSize"] } },
    GtkCalendar: { date: { signal: "notify::date" } },
    GtkCheckButton: { active: { signal: "toggled" } },
    GtkColorDialogButton: { rgba: { signal: "notify::rgba" } },
    GtkDropDown: { selected: { signal: "notify::selected", reportedBy: ["notify::selected-item"] } },
    GtkEditable: { text: { signal: "changed", enabledBy: "editable" } },
    GtkExpander: { expanded: { signal: "notify::expanded" } },
    GtkFontDialogButton: {
        fontDesc: { signal: "notify::font-desc" },
        fontFeatures: { signal: "notify::font-features" },
        language: { signal: "notify::language" },
    },
    GtkMenuButton: { active: { signal: "notify::active", isAnchored: true } },
    GtkNotebook: { page: { signal: "notify::page", reportedBy: ["switch-page"], positionIn: "pages" } },
    GtkPaned: { position: { signal: "notify::position", range: ["minPosition", "maxPosition"] } },
    GtkPopover: {
        visible: { signal: "notify::visible", reportedBy: ["closed"], enabledBy: ["autohide", "canFocus"] },
    },
    GtkSpinButton: { value: { signal: "value-changed", reportedBy: ["changed"] } },
    GtkSwitch: { active: { signal: "notify::active", reportedBy: ["state-set"] } },
    GtkTextBuffer: { text: { signal: "changed", enabledBy: "editable" } },
    GtkToggleButton: { active: { signal: "toggled", reportedBy: ["clicked"] } },
    GtkWindow: { visible: { signal: "notify::visible", refusedSignal: "close-request", refusedUnless: "hideOnClose" } },
};

/**
 * The prop that gives the controlled prop `name` its value when the element is created and then leaves it to the
 * widget, such as `defaultText` for `text`.
 */
const defaultPropName = (name: string): string => `default${upperFirst(name)}`;

/**
 * Merges controlled-prop tables keyed by GLib type name. An entry of a later table replaces the entry an earlier one
 * holds for the same type and prop.
 */
const mergeControlledProps = (
    ...tables: Record<string, Record<string, ControlledProp>>[]
): Record<string, Record<string, ControlledProp>> => {
    const merged: Record<string, Record<string, ControlledProp>> = {};

    for (const table of tables) {
        for (const [glibName, props] of Object.entries(table)) {
            merged[glibName] = { ...merged[glibName], ...props };
        }
    }

    return merged;
};

export { CONTROLLED_PROPS, defaultPropName, mergeControlledProps, type ControlledProp };
