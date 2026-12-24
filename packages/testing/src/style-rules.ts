import type { Style } from "@gtkx/react";
import { scopedRule } from "@gtkx/css/internal";
import * as Gtk from "@gtkx/gi/gtk";
import { styleRuleFor } from "@gtkx/react/internal";
import postcss from "postcss";

/** CSS as GTK prints it, with longhands only and one spelling for each value, and why it rejected the rest. */
type PrintedCss = { text: string; errors: string[] };

const UNSTYLED = { className: "unstyled", css: "" };

const printCss = (css: string): PrintedCss => {
    const provider = new Gtk.CssProvider();
    const errors: string[] = [];

    provider.on("parsing-error", (_section, error) => {
        if (error instanceof Gtk.CssParserError) {
            errors.push(error.message);
        }
    });

    provider.loadFromString(css);

    return { text: provider.toString(), errors };
};

const printExpectedStyle = (className: string, style: Style): string => {
    const { text, errors } = printCss(scopedRule(className, style));

    if (errors.length > 0) {
        throw new TypeError(`toHaveStyle: GTK rejects the expected style: ${errors.join(", ")}`);
    }

    if (text === "") {
        throw new TypeError("toHaveStyle: the expected style declares nothing");
    }

    return text;
};

const readDeclarations = (css: string): Map<string, string> => {
    const declarations = new Map<string, string>();

    postcss.parse(css).walkRules((rule) => {
        rule.walkDecls(({ prop, value }) => {
            declarations.set(`${rule.selector} ${prop}`, value);
        });
    });

    return declarations;
};

/**
 * Compares the declarations of `style` with the ones the widget's `style` prop last applied, both as GTK prints them.
 *
 * @throws When GTK rejects a declaration of `style`, or when it has none.
 */
const compareStyle = (widget: Gtk.Widget, style: Style): { expected: string; applied: string; isApplied: boolean } => {
    const { className, css } = styleRuleFor(widget) ?? UNSTYLED;
    const expected = printExpectedStyle(className, style);
    const applied = printCss(css).text;
    const declarations = readDeclarations(applied);
    const isApplied = [...readDeclarations(expected)].every(([key, value]) => declarations.get(key) === value);

    return { expected, applied, isApplied };
};

export { compareStyle };
