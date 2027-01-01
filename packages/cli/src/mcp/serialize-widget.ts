import type { TextReader, WidgetStates } from "@gtkx/testing/internal";
import * as Gtk from "@gtkx/gi/gtk";
import {
    DEFAULT_SUBTREE_DEPTH,
    DEFAULT_TEXT_LENGTH,
    MAX_SUBTREE_WIDGETS,
    type SerializedObject,
    type SerializedWidget,
} from "@gtkx/mcp/internal";

type SerializeLimits = { maxDepth?: number | undefined; maxTextLength?: number | undefined };
type IdResolver = (target: Gtk.Accessible) => string;

type WidgetFormatting = {
    formatRole(role: Gtk.AccessibleRole): string;
    getTypeTag(widget: Gtk.Accessible): string;
    getWidgetAccessibleDescription(widget: Gtk.Accessible, readText: TextReader): string | null;
    getWidgetAccessibleName(widget: Gtk.Accessible, readText: TextReader): string | null;
    getWidgetMaskedText(widget: Gtk.Accessible): string | null;
    getWidgetStates(widget: Gtk.Accessible): WidgetStates;
    readMaskedText: TextReader;
};

type PendingWidget = {
    depth: number;
    node: SerializedWidget;
    widget: Gtk.Widget;
};

type Expansion = {
    budget: number;
    limits: SerializeLimits;
    pending: PendingWidget[];
    resolveId: IdResolver;
    testing: WidgetFormatting;
};

const getChildren = (widget: Gtk.Widget): Gtk.Widget[] => {
    const children: Gtk.Widget[] = [];
    let child = widget.getFirstChild();

    while (child) {
        children.push(child);
        child = child.getNextSibling();
    }

    return children;
};

const readTextViewText = (view: Gtk.TextView): string => {
    const buffer = view.getBuffer();

    return buffer.getText(buffer.getStartIter(), buffer.getEndIter(), false);
};

const readWidgetText = (widget: Gtk.Accessible, testing: WidgetFormatting): string | null =>
    widget instanceof Gtk.TextView ? readTextViewText(widget) : testing.getWidgetMaskedText(widget);

const shorten = (text: string | null, maxLength: number): string | null =>
    text === null || text.length <= maxLength
        ? text
        : `${text.slice(0, maxLength)}… (${String(text.length - maxLength)} more characters)`;

const serializeObject = (
    object: Gtk.Accessible,
    resolveId: IdResolver,
    testing: WidgetFormatting,
    { maxTextLength = DEFAULT_TEXT_LENGTH }: SerializeLimits,
): SerializedObject => ({
    id: resolveId(object),
    type: testing.getTypeTag(object),
    role: testing.formatRole(object.getAccessibleRole()),
    name: shorten(testing.getWidgetAccessibleName(object, testing.readMaskedText), maxTextLength),
    description:
        shorten(testing.getWidgetAccessibleDescription(object, testing.readMaskedText), maxTextLength) ?? undefined,
    text: shorten(readWidgetText(object, testing), maxTextLength),
    ...testing.getWidgetStates(object),
});

const createNode = (widget: Gtk.Widget, expansion: Expansion): SerializedWidget => ({
    ...serializeObject(widget, expansion.resolveId, expansion.testing, expansion.limits),
    isSensitive: widget.isSensitive(),
    isVisible: widget.getMapped(),
    cssClasses: widget.getCssClasses(),
    children: [],
});

const expandNode = (expansion: Expansion, parent: PendingWidget): void => {
    const { maxDepth = DEFAULT_SUBTREE_DEPTH } = expansion.limits;
    const children = getChildren(parent.widget);
    const canDescend = parent.depth < maxDepth;
    const shownCount = canDescend ? Math.min(children.length, expansion.budget) : 0;
    expansion.budget -= shownCount;

    for (const child of children.slice(0, shownCount)) {
        const node = createNode(child, expansion);
        parent.node.children.push(node);
        expansion.pending.push({ depth: parent.depth + 1, node, widget: child });
    }

    if (shownCount < children.length) {
        parent.node.hiddenChildren = children.length - shownCount;
    }
};

const serializeWidget = (
    widget: Gtk.Widget,
    resolveId: IdResolver,
    testing: WidgetFormatting,
    limits: SerializeLimits,
): SerializedWidget => {
    const expansion: Expansion = {
        budget: MAX_SUBTREE_WIDGETS - 1,
        limits,
        pending: [],
        resolveId,
        testing,
    };

    const root = createNode(widget, expansion);
    let parent: PendingWidget | undefined = { depth: 0, node: root, widget };

    while (parent !== undefined) {
        expandNode(expansion, parent);
        parent = expansion.pending.shift();
    }

    return root;
};

export { serializeObject, serializeWidget, type SerializeLimits };
