import { defaultPropName } from "@gtkx/config/elements";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { drain, indexBeforeOrEnd } from "@gtkx/utils";
import type { ContentChild, ContentKind, ElementNode, ParentNode, TextNode } from "./node.js";
import type { Props } from "./registry.js";
import { ELEMENT_KIND, isUncommitted, TEXT_KIND } from "./node.js";
import { applyMutation } from "./signals.js";

type OffsetResult = { wasFound: boolean; offset: number };

type BufferBuild = {
    buffer: Gtk.TextBuffer;
    view: Gtk.TextView | null;
    offset: number;
    marks: { node: ElementNode; offset: number }[];
};

const dirtyHosts: Set<ElementNode> = new Set();
const tagTables: WeakMap<object, Gtk.TextTagTable> = new WeakMap();
const placedAnchors: WeakSet<Gtk.TextChildAnchor> = new WeakSet();
const TEXT_CONTENT_KINDS: Set<string> = new Set(["label", "buffer", "tag"]);
const PAINTABLE_PROP = "paintable";
const TEXT_PROP = "text";
const BUFFER_TEXT_PROPS = [TEXT_PROP, defaultPropName(TEXT_PROP)];

const CONTENT_MIX_RULES: { kind: ContentKind; props: string[]; message: string }[] = [
    {
        kind: "label",
        props: ["label"],
        message: "<GtkLabel> cannot mix a `label` prop with text children; use one or the other",
    },
    {
        kind: "buffer",
        props: BUFFER_TEXT_PROPS,
        message:
            "<GtkTextBuffer> cannot mix a `text` or `defaultText` prop with content children; use one or the other",
    },
    {
        kind: "anchor",
        props: [PAINTABLE_PROP],
        message: "<GtkTextChildAnchor> cannot mix a `paintable` prop with a child widget; use one or the other",
    },
];

const charLength = (text: string): number => text[Symbol.iterator]().toArray().length;

const bufferText = (buffer: Gtk.TextBuffer): string =>
    buffer.getText(buffer.getStartIter(), buffer.getEndIter(), false);

const currentText = (object: GObject.Object): string | null => {
    if (object instanceof Gtk.TextBuffer) {
        return bufferText(object);
    }

    if (object instanceof Gtk.Editable || object instanceof Gtk.EntryBuffer) {
        return object.getText();
    }

    return null;
};

const hasSameText = (object: GObject.Object, prop: string, value: unknown): boolean =>
    prop === TEXT_PROP && typeof value === "string" && currentText(object) === value;

/** Runs `write`, which replaces the text `editable` shows, keeping its cursor and selection within the text it then holds. */
const keepingEditableSelection = (editable: Gtk.Editable, write: () => void): void => {
    const cursor = editable.cursorPosition;
    const bound = editable.selectionBound;
    write();
    const length = charLength(editable.text);
    editable.selectRegion(Math.min(bound, length), Math.min(cursor, length));
};

/** Writes `text` to `editable`, keeping its cursor and selection within the text it then holds. */
const writeEditableText = (editable: Gtk.Editable, text: string): void => {
    keepingEditableSelection(editable, () => {
        editable.text = text;
    });
};

/** Runs `write`, which replaces the text of `buffer`, keeping its cursor and selection within the text it then holds. */
const keepingBufferSelection = (buffer: Gtk.TextBuffer, write: () => void): void => {
    const cursor = buffer.cursorPosition;
    const bound = buffer.getIterAtMark(buffer.getSelectionBound()).getOffset();
    write();
    const length = buffer.getCharCount();
    buffer.selectRange(
        buffer.getIterAtOffset(Math.min(cursor, length)),
        buffer.getIterAtOffset(Math.min(bound, length)),
    );
};

const contentTextLength = (node: ContentChild): number => {
    if (node.kind === TEXT_KIND) {
        return charLength(node.text);
    }

    if (node.contentKind === "tag") {
        return node.content.reduce((sum, child) => sum + contentTextLength(child), 0);
    }

    return node.contentKind === "anchor" ? 1 : 0;
};

const isTagElement = (node: ContentChild): node is ElementNode =>
    node.kind === ELEMENT_KIND && node.contentKind === "tag";

const stepOffset = (node: ContentChild, target: TextNode, offset: number): OffsetResult => {
    if (node === target) {
        return { wasFound: true, offset };
    }

    if (isTagElement(node)) {
        return getOffset(node.content, target, offset);
    }

    return { wasFound: false, offset: offset + contentTextLength(node) };
};

const getOffset = (nodes: ContentChild[], target: TextNode, start: number): OffsetResult => {
    let offset = start;

    for (const node of nodes) {
        const step = stepOffset(node, target, offset);

        if (step.wasFound) {
            return step;
        }

        offset = step.offset;
    }

    return { wasFound: false, offset };
};

const enclosingTagNodes = (node: TextNode): ElementNode[] => {
    const nodes: ElementNode[] = [];
    let current: ParentNode | null = node.parent;

    while (current !== null && current.kind === ELEMENT_KIND) {
        if (current.contentKind === "tag") {
            nodes.push(current);
        }

        current = current.parent;
    }

    return nodes;
};

const textRestrictionError = (text: string): Error =>
    new Error(
        "Text strings must be rendered within a <GtkLabel> or <GtkTextBuffer> element; " +
            `received ${JSON.stringify(text)}`,
    );

const canAcceptText = (host: ElementNode): boolean =>
    host.contentKind !== null && TEXT_CONTENT_KINDS.has(host.contentKind);

const isRootHost = (node: ElementNode): boolean => node.contentKind === "label" || node.contentKind === "buffer";

const mapElementParent = <T>(parent: ParentNode | null, map: (element: ElementNode) => T): T | null =>
    parent !== null && parent.kind === ELEMENT_KIND ? map(parent) : null;

const parentElement = (node: ElementNode): ElementNode | null => mapElementParent(node.parent, (parent) => parent);

const getRootHost = (node: ElementNode): ElementNode | null => {
    let current: ElementNode | null = node;

    while (current !== null) {
        if (isRootHost(current)) {
            return current;
        }

        current = parentElement(current);
    }

    return null;
};

/** Queues the text of the host that holds `host` for the end of the commit, once React has committed that host. */
const markTextDirty = (host: ElementNode): void => {
    const root = getRootHost(host);

    if (root !== null && !isUncommitted(root)) {
        dirtyHosts.add(root);
    }
};

const enclosingHost = (node: TextNode): ElementNode | null => mapElementParent(node.parent, getRootHost);

const holdsPlacedAnchor = (node: ContentChild): boolean => {
    if (node.kind === TEXT_KIND) {
        return false;
    }

    if (node.contentKind === "tag") {
        return node.content.some(holdsPlacedAnchor);
    }

    return node.object instanceof Gtk.TextChildAnchor && placedAnchors.has(node.object);
};

/** Throws when moving `child`, already in `content`, before `before` carries an anchor in the buffer past another. */
const validateAnchorMove = (content: ContentChild[], child: ContentChild, before: ContentChild | null): void => {
    if (!holdsPlacedAnchor(child)) {
        return;
    }

    const from = content.indexOf(child);
    const to = indexBeforeOrEnd(content, before, (item, target) => item === target);
    const passed = to > from ? content.slice(from + 1, to) : content.slice(to, from);

    if (passed.some(holdsPlacedAnchor)) {
        throw new Error(
            "<GtkTextChildAnchor> cannot move past another anchor in its buffer; " +
                "give the anchor that moves a new key so it is created anew",
        );
    }
};

const addContent = (host: ElementNode, child: ContentChild, before: ContentChild | null): void => {
    const content = host.content;
    const existing = content.indexOf(child);

    if (existing !== -1) {
        validateAnchorMove(content, child, before);
        content.splice(existing, 1);
    }

    content.splice(
        indexBeforeOrEnd(content, before, (item, target) => item === target),
        0,
        child,
    );

    child.parent = host;
    markTextDirty(host);
};

const releaseAnchoredWidget = (node: ContentChild): void => {
    if (node.kind !== ELEMENT_KIND || !(node.object instanceof Gtk.Widget)) {
        return;
    }

    const view = node.object.getParent();

    if (view instanceof Gtk.TextView) {
        view.remove(node.object);
    }
};

const removeContent = (host: ElementNode, child: ContentChild): void => {
    const index = host.content.indexOf(child);

    if (index !== -1) {
        host.content.splice(index, 1);
    }

    if (host.contentKind === "anchor") {
        releaseAnchoredWidget(child);
    }

    markTextDirty(host);
};

const validateContentMix = (node: ElementNode, props: Props): void => {
    if (node.content.length === 0) {
        return;
    }

    const violated = CONTENT_MIX_RULES.find(
        (rule) => rule.kind === node.contentKind && rule.props.some((prop) => props[prop] !== undefined),
    );

    if (violated !== undefined) {
        throw new Error(violated.message);
    }
};

const detachTag = (tag: Gtk.TextTag, table: Gtk.TextTagTable, name: string | null): void => {
    const previous = tagTables.get(tag);

    if (previous !== undefined && previous !== table) {
        previous.remove(tag);
    }

    if (name === null) {
        return;
    }

    const existing = table.lookup(name);

    if (existing !== null && existing !== tag) {
        table.remove(existing);
        tagTables.delete(existing);
    }
};

const ensureTag = (table: Gtk.TextTagTable, node: ElementNode): void => {
    const tag = node.object;

    if (!(tag instanceof Gtk.TextTag) || tagTables.get(tag) === table) {
        return;
    }

    const name = typeof node.props.name === "string" ? node.props.name : null;
    detachTag(tag, table, name);

    if (name === null || table.lookup(name) !== tag) {
        table.add(tag);
    }

    tagTables.set(tag, table);
};

const releaseTag = (tag: Gtk.TextTag): void => {
    const table = tagTables.get(tag);

    if (table === undefined) {
        return;
    }

    applyMutation(() => {
        table.remove(tag);
    });
    tagTables.delete(tag);
};

const releaseMark = (mark: Gtk.TextMark): void => {
    const buffer = mark.getBuffer();

    if (buffer === null) {
        return;
    }

    applyMutation(() => {
        buffer.deleteMark(mark);
    });
};

const releaseTextResource = (node: ElementNode): void => {
    if (node.contentKind === "tag" && node.object instanceof Gtk.TextTag) {
        releaseTag(node.object);
    } else if (node.object instanceof Gtk.TextMark) {
        releaseMark(node.object);
    }
};

const buildIter = (build: BufferBuild): Gtk.TextIter => build.buffer.getIterAtOffset(build.offset);

const insertText = (build: BufferBuild, text: string): void => {
    build.buffer.insert(buildIter(build), text, -1);
    build.offset += charLength(text);
};

const insertTag = (build: BufferBuild, node: ElementNode): void => {
    const start = build.offset;
    insertContent(build, node.content);
    const tag = node.object;

    if (tag instanceof Gtk.TextTag) {
        ensureTag(build.buffer.getTagTable(), node);
        build.buffer.applyTag(tag, build.buffer.getIterAtOffset(start), buildIter(build));
    }
};

const contentPaintable = (node: ElementNode): Gdk.Paintable | null => {
    const value = node.props[PAINTABLE_PROP];

    return value instanceof Gdk.Paintable ? value : null;
};

const isContentPaintableProp = (node: ElementNode, name: string): boolean =>
    name === PAINTABLE_PROP && node.contentKind === "anchor";

/**
 * Places `anchor` at the build position. GTK takes an anchor only once, so an anchor already in the buffer stays where
 * it is and the old content before it is deleted. Returns false for an anchor GTK has deleted from the buffer.
 */
const placeAnchor = (build: BufferBuild, anchor: Gtk.TextChildAnchor): boolean => {
    if (!placedAnchors.has(anchor)) {
        build.buffer.insertChildAnchor(buildIter(build), anchor);
        placedAnchors.add(anchor);

        return true;
    }

    if (anchor.getDeleted()) {
        return false;
    }

    build.buffer.delete(buildIter(build), build.buffer.getIterAtChildAnchor(anchor));

    return true;
};

const insertAnchor = (build: BufferBuild, node: ElementNode): void => {
    const paintable = contentPaintable(node);

    if (paintable !== null) {
        build.buffer.insertPaintable(buildIter(build), paintable);
        build.offset += 1;

        return;
    }

    const anchor = node.object;

    if (!(anchor instanceof Gtk.TextChildAnchor) || !placeAnchor(build, anchor)) {
        return;
    }

    build.offset += 1;
    const child = node.content[0];

    if (
        build.view !== null &&
        child?.kind === ELEMENT_KIND &&
        child.object instanceof Gtk.Widget &&
        child.object.getParent() === null
    ) {
        build.view.addChildAtAnchor(child.object, anchor);
    }
};

const insertElement = (build: BufferBuild, node: ElementNode): void => {
    if (node.contentKind === "tag") {
        insertTag(build, node);
    } else if (node.contentKind === "anchor") {
        insertAnchor(build, node);
    } else {
        build.marks.push({ node, offset: build.offset });
    }
};

const insertContent = (build: BufferBuild, nodes: ContentChild[]): void => {
    for (const child of nodes) {
        if (child.kind === TEXT_KIND) {
            insertText(build, child.text);
        } else {
            insertElement(build, child);
        }
    }
};

const placeMark = (buffer: Gtk.TextBuffer, node: ElementNode, offset: number): void => {
    const mark = node.object;

    if (!(mark instanceof Gtk.TextMark)) {
        return;
    }

    const iter = buffer.getIterAtOffset(offset);

    if (mark.getBuffer() === null) {
        buffer.addMark(mark, iter);
    } else {
        buffer.moveMark(mark, iter);
    }
};

const rebuildBuffer = (node: ElementNode): void => {
    const buffer = node.object;

    if (BUFFER_TEXT_PROPS.some((prop) => node.props[prop] !== undefined) || !(buffer instanceof Gtk.TextBuffer)) {
        return;
    }

    applyMutation(() => {
        buffer.removeAllTags(buffer.getStartIter(), buffer.getEndIter());
        const build: BufferBuild = { buffer, view: node.bufferView, offset: 0, marks: [] };
        insertContent(build, node.content);
        buffer.delete(buildIter(build), buffer.getEndIter());

        for (const mark of build.marks) {
            placeMark(buffer, mark.node, mark.offset);
        }
    });
};

const rebuildLabel = (node: ElementNode): void => {
    if (node.props.label !== undefined) {
        return;
    }

    const label = node.object;

    if (!(label instanceof Gtk.Label)) {
        return;
    }

    label.setLabel(node.content.map((child) => (child.kind === TEXT_KIND ? child.text : "")).join(""));
};

const flushTextHosts = (): void => {
    drain(dirtyHosts, (host) => {
        if (host.contentKind === "label") {
            rebuildLabel(host);
        } else if (host.contentKind === "buffer") {
            rebuildBuffer(host);
        }
    });
};

const applyEnclosingTags = (
    buffer: Gtk.TextBuffer,
    node: TextNode,
    startIter: Gtk.TextIter,
    endIter: Gtk.TextIter,
): void => {
    for (const tagNode of enclosingTagNodes(node)) {
        ensureTag(buffer.getTagTable(), tagNode);

        if (tagNode.object instanceof Gtk.TextTag) {
            buffer.applyTag(tagNode.object, startIter, endIter);
        }
    }
};

const didUpdateTextSurgically = (host: ElementNode, node: TextNode, oldText: string, newText: string): boolean => {
    const buffer = host.object;

    if (host.contentKind !== "buffer" || !(buffer instanceof Gtk.TextBuffer)) {
        return false;
    }

    const located = getOffset(host.content, node, 0);

    if (!located.wasFound) {
        return false;
    }

    const start = located.offset;

    applyMutation(() => {
        buffer.delete(buffer.getIterAtOffset(start), buffer.getIterAtOffset(start + charLength(oldText)));
        buffer.insert(buffer.getIterAtOffset(start), newText, -1);
    });

    const startIter = buffer.getIterAtOffset(start);
    const endIter = buffer.getIterAtOffset(start + charLength(newText));
    applyEnclosingTags(buffer, node, startIter, endIter);

    return true;
};

export {
    TEXT_PROP,
    charLength,
    textRestrictionError,
    bufferText,
    hasSameText,
    keepingBufferSelection,
    keepingEditableSelection,
    writeEditableText,
    canAcceptText,
    isContentPaintableProp,
    markTextDirty,
    enclosingHost,
    addContent,
    removeContent,
    releaseTextResource,
    validateContentMix,
    flushTextHosts,
    didUpdateTextSurgically,
};
