import * as Gtk from "@gtkx/gi/gtk";
import { formatRole } from "./role-helpers.js";
import {
    getWidgetAccessibleName,
    getWidgetDisplayValue,
    getWidgetLabelledByText,
    getWidgetLabelText,
    getWidgetName,
    getWidgetOwnLabel,
    getWidgetPlaceholderText,
    readDisplayedText,
} from "./widget-accessible-properties.js";
import { requireWidget } from "./widget-target.js";

/** The query variant a suggestion targets. */
type Variant = "get" | "getAll" | "query" | "queryAll" | "find" | "findAll";
/** The query family a suggestion targets. */
type Method = "Role" | "LabelText" | "PlaceholderText" | "Text" | "DisplayValue" | "Name";

/**
 * A suggested query for reaching a widget, including its family, variant, method name, and a
 * `toString` that renders the full call.
 */
type Suggestion = {
    /** The query family, such as `Role`. */
    queryName: Method;
    /** The full query function name, such as `getByRole`. */
    queryMethod: string;
    /** The variant the suggestion was asked for, which prefixes `Suggestion.queryMethod`. */
    variant: Variant;
    /** Renders the suggested call with its arguments, such as `getByRole(Gtk.AccessibleRole.BUTTON)`. */
    toString: () => string;
};

const makeSuggestion = (queryName: Method, variant: Variant, argsText: string): Suggestion => {
    const queryMethod = `${variant}By${queryName}`;

    return {
        queryName,
        queryMethod,
        variant,
        toString: () => `${queryMethod}(${argsText})`,
    };
};

const roleSuggestion = (widget: Gtk.Widget, variant: Variant): Suggestion | undefined => {
    const role = widget.getAccessibleRole();

    if (role === Gtk.AccessibleRole.NONE || role === Gtk.AccessibleRole.GENERIC) {
        return undefined;
    }

    const roleText = `Gtk.AccessibleRole.${formatRole(role).toUpperCase()}`;
    const name = getWidgetAccessibleName(widget, readDisplayedText);

    if (name === null) {
        return makeSuggestion("Role", variant, roleText);
    }

    return makeSuggestion("Role", variant, `${roleText}, { name: ${JSON.stringify(name)} }`);
};

const textSuggestion = (queryName: Method, variant: Variant, value: string | null): Suggestion | undefined => {
    if (value === null) {
        return undefined;
    }

    return makeSuggestion(queryName, variant, JSON.stringify(value));
};

/**
 * Computes the recommended query for reaching the given widget, preferring role, then label text,
 * placeholder text, text, display value, and name.
 * @param target Widget to build a suggestion for.
 * @param variant Query variant the suggestion should use.
 * @param method Restrict the suggestion to a specific query family instead of choosing by priority.
 * @returns The best available suggestion, or undefined when no query applies.
 */
const getSuggestedQuery = (
    target: Gtk.Accessible,
    variant: Variant = "get",
    method?: Method,
): Suggestion | undefined => {
    const widget = requireWidget(target);

    const builders: Record<Method, () => Suggestion | undefined> = {
        Role: () => roleSuggestion(widget, variant),
        LabelText: () =>
            textSuggestion("LabelText", variant, getWidgetOwnLabel(widget) ?? getWidgetLabelledByText(widget)),
        PlaceholderText: () => textSuggestion("PlaceholderText", variant, getWidgetPlaceholderText(widget)),
        Text: () => textSuggestion("Text", variant, getWidgetLabelText(widget)),
        DisplayValue: () => textSuggestion("DisplayValue", variant, getWidgetDisplayValue(widget)),
        Name: () => textSuggestion("Name", variant, getWidgetName(widget)),
    };

    if (method) {
        return builders[method]();
    }

    const priority: Method[] = ["Role", "LabelText", "PlaceholderText", "Text", "DisplayValue", "Name"];

    for (const candidate of priority) {
        const suggestion = builders[candidate]();

        if (suggestion) {
            return suggestion;
        }
    }

    return undefined;
};

export { getSuggestedQuery, type Variant, type Method, type Suggestion };
