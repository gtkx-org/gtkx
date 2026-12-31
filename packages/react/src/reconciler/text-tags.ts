import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { drain } from "@gtkx/utils";
import type { Props } from "./registry.js";
import type { CharRange, TextChange } from "./text-diff.js";
import { runCommitWork } from "./commit-errors.js";
import { ELEMENT_KIND, type ElementNode, elementNodes } from "./node.js";
import { applyMutation, moveSignalTarget } from "./signals.js";

type LaidOutTag = CharRange & { node: ElementNode; tag: Gtk.TextTag };
type HeldRange = CharRange & { isExact: boolean };
type HeldTag = { tag: Gtk.TextTag; table: Gtk.TextTagTable; holders: Set<ElementNode>; props: Props };
type PropsWriter = (node: ElementNode, prev: Props) => void;
type NestedTag = { tag: Gtk.TextTag; around: Gtk.TextTag };
type TagRanges = Map<Gtk.TextTag, CharRange[] | null>;

const heldTags: WeakMap<GObject.Object, HeldTag> = new WeakMap();
const tableTags: WeakSet<Gtk.TextTag> = new WeakSet();
const queuedTags: WeakSet<Gtk.TextTag> = new WeakSet();
const changedTags: Set<HeldTag> = new Set();
const writtenRanges: WeakMap<Gtk.TextBuffer, TagRanges> = new WeakMap();

const tagNameError = (name: string | null): Error =>
    new Error(`<GtkTextTag> cannot be named ${JSON.stringify(name)}: the tag table already has a tag with that name`);

const dropTag = (held: HeldTag): void => {
    const { tag, table } = held;

    applyMutation(() => {
        table.remove(tag);
    });

    heldTags.delete(tag);
    changedTags.delete(held);
};

const addTableTag = (table: Gtk.TextTagTable, tag: Gtk.TextTag): void => {
    const existing = tag.name === null ? null : table.lookup(tag.name);
    const held = existing === null ? undefined : heldTags.get(existing);

    if (held?.holders.size === 0) {
        dropTag(held);
    }

    if (!table.add(tag)) {
        throw tagNameError(tag.name);
    }

    tableTags.add(tag);
};

const queueTableTag = (_table: Gtk.TextTagTable, tag: Gtk.TextTag): void => {
    queuedTags.add(tag);
};

const removeTableTag = (table: Gtk.TextTagTable, tag: Gtk.TextTag): void => {
    if (tableTags.delete(tag)) {
        table.remove(tag);
    }
};

const rankTag = (tag: Gtk.TextTag, below: Gtk.TextTag | undefined, above: Gtk.TextTag | undefined): void => {
    const current = tag.getPriority();
    let priority = current;

    if (below !== undefined) {
        const lower = below.getPriority();
        priority = current < lower ? lower : lower + 1;
    } else if (above !== undefined) {
        priority = Math.min(current, above.getPriority());
    }

    if (priority !== current) {
        tag.setPriority(priority);
        tag.changed(true);
    }
};

const placeTableTags = (table: Gtk.TextTagTable, tags: readonly Gtk.TextTag[]): void => {
    const isPlaced = (tag: Gtk.TextTag): boolean => !queuedTags.has(tag);
    let below: Gtk.TextTag | undefined;

    for (const [index, tag] of tags.entries()) {
        const node = elementNodes.get(tag);

        if (node !== undefined && !isPlaced(tag)) {
            runCommitWork(node, () => {
                if (!tableTags.has(tag)) {
                    addTableTag(table, tag);
                }

                rankTag(tag, below, tags.slice(index + 1).find(isPlaced));
                queuedTags.delete(tag);
            });
        }

        if (isPlaced(tag)) {
            below = tag;
        }
    }
};

const holdTag = (table: Gtk.TextTagTable, node: ElementNode, tag: Gtk.TextTag): HeldTag => {
    const { name } = node.props;
    const existing = typeof name === "string" ? table.lookup(name) : null;
    const shared = existing === null ? undefined : heldTags.get(existing);

    if (shared !== undefined) {
        moveSignalTarget(node, shared.tag);

        return shared;
    }

    if (existing !== null && tableTags.has(existing)) {
        throw tagNameError(existing.name);
    }

    if (existing !== null) {
        table.remove(existing);
    }

    table.add(tag);
    const held: HeldTag = { tag, table, holders: new Set(), props: node.props };
    heldTags.set(tag, held);

    return held;
};

const releaseTag = (node: ElementNode): void => {
    const held = heldTags.get(node.object);

    if (held !== undefined) {
        held.holders.delete(node);
        changedTags.add(held);
    }
};

const deferTagProps = (node: ElementNode): boolean => {
    const held = heldTags.get(node.object);

    if (held !== undefined) {
        changedTags.add(held);
    }

    return held !== undefined;
};

const trackTagRanges = (buffer: Gtk.TextBuffer): TagRanges => {
    const written: TagRanges = new Map();

    const forgetTag = (tag: Gtk.TextTag): void => {
        written.set(tag, null);
    };

    buffer.connect("apply-tag", forgetTag);
    buffer.connect("remove-tag", forgetTag);

    return written;
};

const addRange = <R extends CharRange>(ranges: R[], range: R): void => {
    const last = ranges.at(-1);

    if (last !== undefined && range.start <= last.end) {
        last.end = Math.max(last.end, range.end);
    } else if (range.start < range.end) {
        ranges.push(range);
    }
};

const pushRange = (ranges: CharRange[], start: number, end: number): void => {
    if (start < end) {
        ranges.push({ start, end });
    }
};

const rangesOutside = (ranges: readonly CharRange[], others: readonly CharRange[]): CharRange[] => {
    const outside: CharRange[] = [];
    let index = 0;

    for (const { start, end } of ranges) {
        let from = start;
        let other = others[index];

        while (other !== undefined && other.start < end) {
            pushRange(outside, from, other.start);
            from = Math.max(from, other.end);

            if (other.end > end) {
                break;
            }

            index += 1;
            other = others[index];
        }

        pushRange(outside, from, end);
    }

    return outside;
};

const readTagRanges = (buffer: Gtk.TextBuffer, tag: Gtk.TextTag, { start, end }: CharRange): CharRange[] => {
    const ranges: CharRange[] = [];
    const iter = buffer.getIterAtOffset(start);
    let isTagged = iter.hasTag(tag);
    let offset = start;

    while (offset < end) {
        const from = offset;
        offset = iter.forwardToTagToggle(tag) ? Math.min(iter.getOffset(), end) : end;

        if (isTagged) {
            ranges.push({ start: from, end: offset });
        }

        isTagged = !isTagged;
    }

    return ranges;
};

const movedRange = (range: HeldRange, { start, end, length }: TextChange): HeldRange => {
    if (range.end < start) {
        return range;
    }

    const shift = length - end + start;

    return range.start > end
        ? { ...range, start: range.start + shift, end: range.end + shift }
        : { start: Math.min(range.start, start), end: Math.max(range.end, end) + shift, isExact: false };
};

const currentTagRanges = (
    buffer: Gtk.TextBuffer,
    tag: Gtk.TextTag,
    written: TagRanges,
    changes: readonly TextChange[],
): CharRange[] => {
    const ranges = written.get(tag) ?? null;

    if (ranges === null) {
        return readTagRanges(buffer, tag, { start: 0, end: buffer.getCharCount() });
    }

    const held: HeldRange[] = [];

    for (const range of ranges) {
        addRange(held, changes.reduceRight(movedRange, { ...range, isExact: true }));
    }

    return held.flatMap((range) => (range.isExact ? range : readTagRanges(buffer, tag, range)));
};

const applyTagRanges = (
    buffer: Gtk.TextBuffer,
    tag: Gtk.TextTag,
    ranges: readonly CharRange[],
    current: readonly CharRange[],
): void => {
    for (const { start, end } of rangesOutside(current, ranges)) {
        buffer.removeTag(tag, buffer.getIterAtOffset(start), buffer.getIterAtOffset(end));
    }

    for (const { start, end } of rangesOutside(ranges, current)) {
        buffer.applyTag(tag, buffer.getIterAtOffset(start), buffer.getIterAtOffset(end));
    }
};

const rankNestedTags = (nested: readonly NestedTag[]): void => {
    let isRanked = false;

    for (let pass = 0; pass < nested.length && !isRanked; pass += 1) {
        isRanked = true;

        for (const { tag, around } of nested) {
            const priority = around.getPriority();

            if (tag.getPriority() < priority) {
                tag.setPriority(priority);
                tag.changed(true);
                isRanked = false;
            }
        }
    }
};

const nestedTags = (tags: readonly LaidOutTag[]): NestedTag[] => {
    const nested: Map<Gtk.TextTag, Set<Gtk.TextTag>> = new Map();

    for (const { node, tag } of tags) {
        const around = node.parent?.kind === ELEMENT_KIND ? node.parent.object : null;

        if (around instanceof Gtk.TextTag && around !== tag) {
            nested.getOrInsertComputed(tag, () => new Set()).add(around);
        }
    }

    return [...nested].flatMap(([tag, arounds]) => [...arounds].map((around) => ({ tag, around })));
};

const holdTags = (buffer: Gtk.TextBuffer, tags: readonly LaidOutTag[], written: TagRanges): void => {
    const table = buffer.getTagTable();
    let isSharing = false;

    for (const laidOut of tags) {
        const { node, tag } = laidOut;
        const held = heldTags.get(tag) ?? holdTag(table, node, tag);

        if (held.holders.size === 0 && held.tag === tag) {
            written.set(tag, []);
        }

        isSharing ||= held.tag !== tag;
        laidOut.tag = held.tag;
        held.holders.delete(node);
        held.holders.add(node);
        changedTags.add(held);
    }

    if (isSharing) {
        rankNestedTags(nestedTags(tags));
    }
};

const laidOutRanges = (tags: readonly LaidOutTag[], written: TagRanges): Map<Gtk.TextTag, CharRange[]> => {
    const tagRanges: Map<Gtk.TextTag, CharRange[]> = new Map();

    for (const { tag, start, end } of tags) {
        addRange(
            tagRanges.getOrInsertComputed(tag, () => []),
            { start, end },
        );
    }

    for (const tag of written.keys()) {
        if ((heldTags.get(tag)?.holders.size ?? 0) > 0) {
            tagRanges.getOrInsertComputed(tag, () => []);
        }
    }

    return tagRanges;
};

const syncTags = (buffer: Gtk.TextBuffer, tags: readonly LaidOutTag[], changes: readonly TextChange[]): void => {
    const written = writtenRanges.getOrInsertComputed(buffer, trackTagRanges);
    holdTags(buffer, tags, written);
    const tagRanges = laidOutRanges(tags, written);

    for (const [tag, ranges] of tagRanges) {
        applyTagRanges(buffer, tag, ranges, currentTagRanges(buffer, tag, written, changes));
    }

    written.clear();

    for (const [tag, ranges] of tagRanges) {
        written.set(tag, ranges);
    }
};

const settleTag = (held: HeldTag, writeProps: PropsWriter): void => {
    const { holders, props } = held;
    const last = [...holders].at(-1);

    if (last === undefined) {
        dropTag(held);
    } else if (last.props !== props) {
        held.props = last.props;

        runCommitWork(last, (node) => {
            writeProps(node, props);
        });
    }
};

const settleTags = (writeProps: PropsWriter): void => {
    drain(changedTags, (held) => {
        settleTag(held, writeProps);
    });
};

export {
    queueTableTag,
    removeTableTag,
    placeTableTags,
    movedRange,
    releaseTag,
    deferTagProps,
    syncTags,
    settleTags,
    type LaidOutTag,
    type PropsWriter,
};
