/**
 * Props that report the same state as another prop of the same object under another name, keyed by GLib type name,
 * each mapped to the props it aliases. Under `future.v3ControlledRestore`, a GTKX write of a prop silences the
 * notifications of its aliases on that object. Subtypes inherit the entries of their ancestors and interfaces.
 */
const PROPERTY_ALIASES: Record<string, Record<string, string[]>> = {
    AdwComboRow: { selected: ["selectedItem"] },
    AdwMultiLayoutView: { layoutName: ["layout"], layout: ["layoutName"] },
    AdwSidebar: { selected: ["selectedItem"] },
    AdwToggleGroup: { activeName: ["active"], active: ["activeName"] },
    AdwViewStack: { visibleChildName: ["visibleChild"], visibleChild: ["visibleChildName"] },
    GtkDropDown: { selected: ["selectedItem"] },
    GtkSingleSelection: { selected: ["selectedItem"] },
    GtkStack: { visibleChildName: ["visibleChild"], visibleChild: ["visibleChildName"] },
    GtkSwitch: { active: ["state"] },
};

export { PROPERTY_ALIASES };
