/** How GTKX keeps one controlled prop at its rendered value. */
type ControlledProp = {
    /** Signal the widget emits when the user changes the prop. */
    signal: string;
};

/**
 * Props that hold state the user edits, keyed by GLib type name. Under `future.v3ControlledRestore`, GTKX restores
 * each one to its rendered value after every change the user makes. Subtypes inherit the entries of their ancestors
 * and interfaces.
 */
const CONTROLLED_PROPS: Record<string, Record<string, ControlledProp>> = {
    GtkAdjustment: { value: { signal: "value-changed" } },
    GtkCheckButton: { active: { signal: "toggled" } },
    GtkDropDown: { selected: { signal: "notify::selected" } },
    GtkEditable: { text: { signal: "changed" } },
    GtkExpander: { expanded: { signal: "notify::expanded" } },
    GtkNotebook: { page: { signal: "notify::page" } },
    GtkSpinButton: { value: { signal: "value-changed" } },
    GtkSwitch: { active: { signal: "notify::active" } },
    GtkTextBuffer: { text: { signal: "changed" } },
    GtkToggleButton: { active: { signal: "toggled" } },
};

export { CONTROLLED_PROPS, type ControlledProp };
