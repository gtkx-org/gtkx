import { upperFirst } from "@gtkx/utils";

/** How GTKX keeps one controlled prop at its rendered value. */
type ControlledProp = {
    /** Signal the widget emits when the user changes the prop. */
    signal: string;
    /**
     * Props holding the lowest and highest value the widget currently accepts. GTKX writes the rendered value clamped
     * to them, and checks it again whenever they change, so a value out of reach settles on the nearest one the widget
     * accepts and returns once it comes into reach.
     */
    range?: [min: string, max: string];
};

/**
 * Props that hold state the user edits, keyed by GLib type name. Under `future.v3ControlledRestore`, GTKX restores
 * each one to its rendered value after every change the user makes. Every element that has one also takes its
 * `default*` prop, named by {@link defaultPropName}. Subtypes inherit the entries of their ancestors and interfaces.
 */
const CONTROLLED_PROPS: Record<string, Record<string, ControlledProp>> = {
    AdwComboRow: { selected: { signal: "notify::selected" } },
    AdwExpanderRow: {
        enableExpansion: { signal: "notify::enable-expansion" },
        expanded: { signal: "notify::expanded" },
    },
    AdwPreferencesDialog: { visiblePageName: { signal: "notify::visible-page-name" } },
    AdwSidebar: { selected: { signal: "notify::selected" } },
    AdwSpinRow: { value: { signal: "notify::value" } },
    AdwSwitchRow: { active: { signal: "notify::active" } },
    GtkAdjustment: { value: { signal: "value-changed" } },
    GtkCheckButton: { active: { signal: "toggled" } },
    GtkDropDown: { selected: { signal: "notify::selected" } },
    GtkEditable: { text: { signal: "changed" } },
    GtkExpander: { expanded: { signal: "notify::expanded" } },
    GtkNotebook: { page: { signal: "notify::page" } },
    GtkPaned: { position: { signal: "notify::position", range: ["minPosition", "maxPosition"] } },
    GtkSpinButton: { value: { signal: "value-changed" } },
    GtkSwitch: { active: { signal: "notify::active" } },
    GtkTextBuffer: { text: { signal: "changed" } },
    GtkToggleButton: { active: { signal: "toggled" } },
};

/**
 * The prop that gives the controlled prop `name` its value when the element is created and then leaves it to the
 * widget, such as `defaultText` for `text`.
 */
const defaultPropName = (name: string): string => `default${upperFirst(name)}`;

export { CONTROLLED_PROPS, defaultPropName, type ControlledProp };
