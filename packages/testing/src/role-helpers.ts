import * as Gtk from "@gtkx/gi/gtk";
import { getClassType, typeIsA } from "@gtkx/runtime";
import { sortStringsBy } from "@gtkx/utils";
import type { WidgetType } from "./types.js";
import { readMaskedText } from "./editable.js";
import { type Container, traverse, traverseAccessibles } from "./traversal.js";
import { buildInaccessibilityCheck, getWidgetAccessibleName, getWidgetLevel } from "./widget-accessible-properties.js";
import { getTypeTag } from "./widget-getters.js";

const ROLE_NAMES_BY_VALUE = enumNamesByValue(Gtk.AccessibleRole);

function enumNamesByValue(enumObject: Readonly<Record<string, unknown>>): Map<number, string> {
    return new Map<number, string>(
        Object.entries(enumObject)
            .filter((entry): entry is [string, number] => typeof entry[1] === "number")
            .map(([name, value]) => [value, name]),
    );
}

/**
 * Converts an accessible role enum value into its lowercase name, falling back
 * to the numeric value when the role is unknown.
 *
 * @param role The accessible role to format.
 */
const formatRole = (role: Gtk.AccessibleRole): string => {
    const name = ROLE_NAMES_BY_VALUE.get(role);

    if (!name) {
        return String(role);
    }

    return name.toLowerCase();
};

const formatRoleList = (roles: Iterable<Gtk.AccessibleRole>): string => {
    const names = [...roles].map((role) => formatRole(role).toUpperCase());

    if (names.length <= 1) {
        return names.join("");
    }

    if (names.length === 2) {
        return names.join(" or ");
    }

    const head = names.slice(0, -1);
    const last = names.at(-1) ?? "";

    return `${head.join(", ")}, or ${last}`;
};

const isWidgetClass = (type: WidgetType | undefined): boolean =>
    type === undefined || typeIsA(getClassType(type), getClassType(Gtk.Widget));

const roleCandidates = (container: Container, type: WidgetType | undefined): IteratorObject<Gtk.Accessible> =>
    isWidgetClass(type) ? traverse(container) : traverseAccessibles(container);

const groupByRole = <T extends Gtk.Accessible>(accessibles: Iterable<T>): Map<string, T[]> =>
    Map.groupBy(accessibles, (accessible) => formatRole(accessible.getAccessibleRole()));

/**
 * Groups every mapped widget in a container's tree by its accessible role name. Widgets that are not
 * mapped are left out.
 *
 * @param container The scope to traverse.
 * @returns A map from role name to the mapped widgets that have that role.
 */
const getRoles = (container: Container): Map<string, Gtk.Widget[]> => groupByRole(traverse(container));

const formatAccessiblePreview = (accessible: Gtk.Accessible): string => {
    const name = getWidgetAccessibleName(accessible, readMaskedText);
    const tagName = getTypeTag(accessible);
    const roleAttr = formatRole(accessible.getAccessibleRole());
    const nameDisplay = name ? `Name "${name}"` : 'Name ""';

    return `${nameDisplay}: <${tagName} role="${roleAttr}">${name ?? ""}</${tagName}>`;
};

const formatRoleGroups = (accessibles: Iterable<Gtk.Accessible>): string => {
    const lines: string[] = [];
    const sortedRoles = sortStringsBy([...groupByRole(accessibles)], ([roleName]) => roleName);

    for (const [roleName, members] of sortedRoles) {
        lines.push(`${roleName}:`);

        for (const member of members) {
            lines.push(`  ${formatAccessiblePreview(member)}`);
        }

        lines.push("");
    }

    return lines.join("\n").trimEnd();
};

const formatAccessibleRoles = (accessibles: Iterable<Gtk.Accessible>): string => {
    const isInaccessible = buildInaccessibilityCheck();

    const { accessible, hidden } = Object.groupBy(accessibles, (candidate) =>
        isInaccessible(candidate) ? "hidden" : "accessible",
    );

    const sections = [accessible ? formatRoleGroups(accessible) : "No accessible roles found in the widget tree."];

    if (hidden) {
        sections.push(
            "These roles are hidden from the accessibility tree, and only a role query with `hidden: true` finds them:",
            formatRoleGroups(hidden),
        );
    }

    return sections.join("\n\n");
};

/**
 * Formats the accessible roles in a container's tree as a readable string,
 * listing each role together with its widgets and their accessible names.
 * Widgets excluded from the accessibility tree, which role queries find only
 * with `hidden: true`, are listed after the others under a heading of their own.
 * Widgets that are not mapped are left out.
 *
 * @param container The scope to inspect.
 */
const prettyRoles = (container: Container): string => formatAccessibleRoles(traverse(container));

/**
 * Prints the accessible roles in a container's tree to the console using
 * {@link prettyRoles}.
 *
 * @param container The scope to inspect.
 */
const logRoles = (container: Container): void => {
    console.log(prettyRoles(container));
};

/**
 * Returns the heading or hierarchy level GTK reports for a widget or another accessible object, or
 * undefined when it declares none.
 *
 * @param widget The widget or accessible object to read the level from.
 */
const computeHeadingLevel = (widget: Gtk.Accessible): number | undefined => getWidgetLevel(widget) ?? undefined;

export {
    computeHeadingLevel,
    formatAccessiblePreview,
    formatAccessibleRoles,
    formatRole,
    formatRoleList,
    getRoles,
    logRoles,
    prettyRoles,
    roleCandidates,
};
