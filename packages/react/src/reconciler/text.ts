import { defaultPropName } from "@gtkx/config/elements";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { drain, indexBeforeOrEnd } from "@gtkx/utils";
import type { ContentChild, ContentKind, ElementNode, Instance, TextNode } from "./node.js";
import type { Props } from "./registry.js";
import { applyAccessibleProps } from "../utils/accessible-props.js";
import { runCommitWork, runPropWrite } from "./commit-errors.js";
import { ELEMENT_KIND, isBoundaryHidden, isUncommitted, TEXT_KIND } from "./node.js";
import { applyMutation, applyPlacement, applyWrite } from "./signals.js";
import { leavesUndoneText, TEXT_PROP, writeContent } from "./text-buffer.js";
import { findOutsideChange, holdContent, isPlacedAnchor, readHeldContent } from "./text-content.js";
import {
    charLength,
    completesPair,
    type ContentEdit,
    diffContent,
    type InlineObject,
    type InlineText,
    OBJECT_CHAR,
    type Stretch,
} from "./text-diff.js";
import { type LaidOutMark, placeMarks, releaseMark } from "./text-marks.js";
import { type LaidOutTag, type PropsWriter, releaseTag, settleTags, syncTags } from "./text-tags.js";

type BufferLayout = InlineText & {
    held: ReadonlyMap<InlineObject, number>;
    offset: number;
    anchors: ElementNode[];
    tags: LaidOutTag[];
    marks: LaidOutMark[];
};

const dirtyHosts: Set<ElementNode> = new Set();
const anchorMoveHosts: Set<ElementNode> = new Set();
const refusedHosts: Set<ElementNode> = new Set();
const TEXT_CONTENT_KINDS: Set<ContentKind> = new Set(["label", "buffer", "tag"]);
const PAINTABLE_PROP = "paintable";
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

const textRestrictionError = (text: string): Error =>
    new Error(
        "Text strings must be rendered within a <GtkLabel> or <GtkTextBuffer> element; " +
            `received ${JSON.stringify(text)}`,
    );

const canAcceptText = (contentKind: ContentKind | null): boolean =>
    contentKind !== null && TEXT_CONTENT_KINDS.has(contentKind);

const isBufferContent = (child: ElementNode): boolean =>
    child.contentKind === "tag" || child.contentKind === "anchor" || child.object instanceof Gtk.TextMark;

const CONTENT_ELEMENTS: Record<ContentKind, (child: ElementNode) => boolean> = {
    label: () => false,
    buffer: isBufferContent,
    tag: isBufferContent,
    anchor: (child) => child.object instanceof Gtk.Widget,
};

const isContentElement = (host: ElementNode, child: ElementNode): boolean =>
    host.contentKind !== null && CONTENT_ELEMENTS[host.contentKind](child);

const isRootHost = (node: ElementNode): boolean => node.contentKind === "label" || node.contentKind === "buffer";
const parentElement = ({ parent }: ContentChild): ElementNode | null => (parent?.kind === ELEMENT_KIND ? parent : null);

const getRootHost = (node: ElementNode | null): ElementNode | null =>
    node === null || isRootHost(node) ? node : getRootHost(parentElement(node));

const markTextDirty = (host: ElementNode): void => {
    const root = getRootHost(host);

    if (root !== null && !isUncommitted(root)) {
        dirtyHosts.add(root);
    }
};

const enclosingHost = (node: TextNode): ElementNode | null => getRootHost(parentElement(node));

const placedAnchorsIn = (nodes: readonly ContentChild[]): Gtk.TextChildAnchor[] =>
    nodes.flatMap((node) => {
        if (node.kind === TEXT_KIND) {
            return [];
        }

        if (node.contentKind === "tag") {
            return placedAnchorsIn(node.content);
        }

        const anchor = node.object;

        return isPlacedAnchor(anchor) && !anchor.getDeleted() ? [anchor] : [];
    });

const isAscending = (offsets: readonly number[]): boolean =>
    offsets.every((offset, index) => offset > (offsets[index - 1] ?? -1));

const isInBufferOrder = (buffer: Gtk.TextBuffer, anchors: readonly Gtk.TextChildAnchor[]): boolean =>
    isAscending(anchors.map((anchor) => buffer.getIterAtChildAnchor(anchor).getOffset()));

const anchorOrderError = (): Error =>
    new Error(
        "<GtkTextChildAnchor> cannot move past another anchor in its buffer; " +
            "give the anchor that moves a new key so it is created anew",
    );

const validateAnchorMoves = (host: Instance): void => {
    if (host.kind !== ELEMENT_KIND || !anchorMoveHosts.delete(host)) {
        return;
    }

    const root = getRootHost(host);

    if (
        root !== null &&
        root.object instanceof Gtk.TextBuffer &&
        !isInBufferOrder(root.object, placedAnchorsIn(host.content))
    ) {
        refusedHosts.add(root);
        throw anchorOrderError();
    }
};

const addContent = (host: ElementNode, child: ContentChild, before: ContentChild | null): void => {
    const content = host.content;
    const existing = content.indexOf(child);

    if (existing !== -1) {
        if (placedAnchorsIn([child]).length > 0) {
            anchorMoveHosts.add(host);
        }

        content.splice(existing, 1);
    }

    content.splice(
        indexBeforeOrEnd(content, before, (item, target) => item === target),
        0,
        child,
    );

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

const syncContentVisibility = (host: ElementNode, child: ContentChild): void => {
    if (child.kind === ELEMENT_KIND && isBoundaryHidden(child)) {
        releaseTextResource(child);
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

const releaseTextResource = (node: ElementNode): void => {
    if (node.contentKind === "tag") {
        releaseTag(node);
    } else if (node.object instanceof Gtk.TextMark) {
        releaseMark(node.object);
    }
};

const addObject = (layout: BufferLayout, object: InlineObject): void => {
    layout.objects.set(layout.text.length, object);
    layout.text += OBJECT_CHAR;
    layout.offset += 1;
};

const addText = (layout: BufferLayout, text: string): void => {
    layout.offset += charLength(text) - (completesPair(layout.text, text) ? 1 : 0);
    layout.text += text;
};

const layOutTag = (layout: BufferLayout, node: ElementNode, tag: Gtk.TextTag): void => {
    const laidOut = { node, tag, start: layout.offset, end: layout.offset };
    layout.tags.push(laidOut);
    layOutContent(layout, node.content);
    laidOut.end = layout.offset;
};

const contentPaintable = (node: ElementNode): Gdk.Paintable | null => {
    const value = node.props[PAINTABLE_PROP];

    return value instanceof Gdk.Paintable ? value : null;
};

const isContentPaintableProp = (node: ElementNode, name: string): boolean =>
    name === PAINTABLE_PROP && node.contentKind === "anchor";

const layOutAnchor = (layout: BufferLayout, node: ElementNode): void => {
    const paintable = contentPaintable(node);
    const anchor = node.object;

    if (paintable !== null) {
        addObject(layout, paintable);
    } else if (anchor instanceof Gtk.TextChildAnchor && (layout.held.has(anchor) || !isPlacedAnchor(anchor))) {
        addObject(layout, anchor);
        layout.anchors.push(node);
    }
};

const layOutContent = (layout: BufferLayout, nodes: ContentChild[]): void => {
    for (const child of nodes) {
        if (isBoundaryHidden(child)) {
            for (const anchor of placedAnchorsIn([child])) {
                addObject(layout, anchor);
            }
        } else if (child.kind === TEXT_KIND) {
            addText(layout, child.text);
        } else if (child.object instanceof Gtk.TextTag) {
            layOutTag(layout, child, child.object);
        } else if (child.contentKind === "anchor") {
            layOutAnchor(layout, child);
        } else {
            layout.marks.push({ node: child, offset: layout.offset });
        }
    }
};

const attachAnchoredWidget = (view: Gtk.TextView | null, node: ElementNode): void => {
    const anchor = node.object;
    const child = node.content[0];

    if (
        view !== null &&
        anchor instanceof Gtk.TextChildAnchor &&
        child?.kind === ELEMENT_KIND &&
        child.object instanceof Gtk.Widget &&
        child.object.getParent() === null
    ) {
        view.addChildAtAnchor(child.object, anchor);
    }
};

const layOutBuffer = (node: ElementNode, { objects }: InlineText): BufferLayout => {
    const held = new Map([...objects].map(([index, object]) => [object, index]));
    const layout: BufferLayout = { text: "", objects: new Map(), held, offset: 0, anchors: [], tags: [], marks: [] };
    layOutContent(layout, node.content);

    return { ...layout, text: layout.text.toWellFormed() };
};

const diffLayout = (held: InlineText, layout: BufferLayout): ContentEdit[] => {
    const anchors = [...layout.objects].flatMap(([from, object]): Stretch[] => {
        const heldFrom = isPlacedAnchor(object) ? layout.held.get(object) : undefined;

        return heldFrom === undefined ? [] : [{ heldFrom, heldTo: heldFrom + 1, from, to: from + 1 }];
    });

    if (!isAscending(anchors.map(({ heldFrom }) => heldFrom))) {
        throw anchorOrderError();
    }

    return diffContent(held, layout, anchors);
};

const syncBuffer = (node: ElementNode): void => {
    const buffer = node.object;

    if (BUFFER_TEXT_PROPS.some((prop) => node.props[prop] !== undefined) || !(buffer instanceof Gtk.TextBuffer)) {
        return;
    }

    const outsideChange = findOutsideChange(buffer);
    const held = readHeldContent(buffer, outsideChange);
    const layout = layOutBuffer(node, held);
    const edits = diffLayout(held, layout);

    if (leavesUndoneText(buffer, edits)) {
        return;
    }

    if (edits.length > 0) {
        applyPlacement(node, () => {
            applyWrite(TEXT_PROP, () => {
                writeContent(buffer, edits);
            });
        });
    }

    const changes = outsideChange === null ? edits : [...edits, outsideChange];

    applyMutation(() => {
        for (const anchor of layout.anchors) {
            attachAnchoredWidget(node.bufferView, anchor);
        }

        syncTags(buffer, layout.tags, changes);
        placeMarks(buffer, layout.marks, changes);
    });

    holdContent(buffer, layout);
};

const rebuildLabel = (node: ElementNode): void => {
    if (node.props.label !== undefined) {
        return;
    }

    const label = node.object;

    if (!(label instanceof Gtk.Label)) {
        return;
    }

    const text = node.content
        .map((child) => (child.kind === TEXT_KIND && !isBoundaryHidden(child) ? child.text : ""))
        .join("");

    runPropWrite(label, "label", text, () => {
        applyWrite("label", () => {
            label.setLabel(text);
        });
    });

    applyAccessibleProps(label, null, node.props);
};

const syncTextHost = (host: ElementNode): void => {
    if (host.contentKind === "label") {
        rebuildLabel(host);
    } else if (host.contentKind === "buffer") {
        syncBuffer(host);
    }
};

const flushTextHosts = (writeProps: PropsWriter): void => {
    drain(dirtyHosts, (host) => {
        if (!refusedHosts.has(host)) {
            runCommitWork(host, syncTextHost);
        }
    });

    refusedHosts.clear();
    anchorMoveHosts.clear();
    settleTags(writeProps);
};

export {
    textRestrictionError,
    canAcceptText,
    isContentElement,
    isContentPaintableProp,
    markTextDirty,
    enclosingHost,
    addContent,
    removeContent,
    releaseTextResource,
    syncContentVisibility,
    validateContentMix,
    validateAnchorMoves,
    flushTextHosts,
};
