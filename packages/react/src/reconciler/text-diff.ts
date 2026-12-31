import type * as Gdk from "@gtkx/gi/gdk";
import type * as Gtk from "@gtkx/gi/gtk";
import { longestIncreasingBy } from "@gtkx/utils";

type InlineObject = Gdk.Paintable | Gtk.TextChildAnchor;
type InlineText = { text: string; objects: Map<number, InlineObject> };
type CharRange = { start: number; end: number };
type TextChange = CharRange & { length: number };
type TextEdit = TextChange & { kept: string; removed: string; inserted: string };
type TextWindow = { from: number; to: number };
type Stretch = TextWindow & { heldFrom: number; heldTo: number };
type ContentEdit = TextEdit & TextWindow & { content: InlineText };

const OBJECT_UNIT = 0xfffc;
const OBJECT_CHAR: string = String.fromCharCode(OBJECT_UNIT);

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

const charsIn = (text: string, from: number, to: number): number => {
    let chars = to - from;

    for (let unit = from + 1; unit < to; unit += 1) {
        if (isLowSurrogate(text.charCodeAt(unit)) && isHighSurrogate(text.charCodeAt(unit - 1))) {
            chars -= 1;
        }
    }

    return chars;
};

const charLength = (text: string): number => charsIn(text, 0, text.length);

const skipChars = (text: string, from: number, chars: number): number => {
    let unit = from;

    for (let skipped = 0; skipped < chars; skipped += 1) {
        unit += (text.codePointAt(unit) ?? 0) > 0xffff ? 2 : 1;
    }

    return unit;
};

const completesPair = (before: string, after: string): boolean =>
    isLowSurrogate(after.charCodeAt(0)) && isHighSurrogate(before.charCodeAt(before.length - 1));

const plainContent = (text: string): InlineText => ({ text: text.toWellFormed(), objects: new Map() });

const joinContent = (parts: readonly InlineText[]): InlineText => {
    const joined: InlineText = { text: "", objects: new Map() };

    for (const { text, objects } of parts) {
        for (const [index, object] of objects) {
            joined.objects.set(joined.text.length + index, object);
        }

        joined.text += text;
    }

    return joined;
};

const sliceContent = ({ text, objects }: InlineText, from: number, to: number): InlineText => ({
    text: text.slice(from, to),
    objects: new Map(
        [...objects].filter(([index]) => index >= from && index < to).map(([index, object]) => [index - from, object]),
    ),
});

const isSameUnit = (held: InlineText, heldIndex: number, written: InlineText, index: number): boolean => {
    const unit = held.text.charCodeAt(heldIndex);

    return (
        unit === written.text.charCodeAt(index) &&
        (unit !== OBJECT_UNIT || held.objects.get(heldIndex) === written.objects.get(index))
    );
};

const trimStretch = (held: InlineText, written: InlineText, stretch: Stretch): Stretch => {
    let { heldFrom, heldTo, from, to } = stretch;

    while (heldFrom < heldTo && from < to && isSameUnit(held, heldFrom, written, from)) {
        heldFrom += 1;
        from += 1;
    }

    if (from > stretch.from && isHighSurrogate(written.text.charCodeAt(from - 1))) {
        heldFrom -= 1;
        from -= 1;
    }

    while (heldFrom < heldTo && from < to && isSameUnit(held, heldTo - 1, written, to - 1)) {
        heldTo -= 1;
        to -= 1;
    }

    if (to < stretch.to && isLowSurrogate(written.text.charCodeAt(to))) {
        heldTo += 1;
        to += 1;
    }

    return { heldFrom, heldTo, from, to };
};

const lineEnd = (text: string, from: number, to: number): number => {
    const newline = text.indexOf("\n", from);

    return newline === -1 || newline >= to ? to : newline + 1;
};

const heldLines = (text: string, { heldFrom, heldTo }: Stretch): Map<string, number | null> => {
    const lines: Map<string, number | null> = new Map();
    let from = heldFrom;

    while (from < heldTo) {
        const to = lineEnd(text, from, heldTo);
        const line = text.slice(from, to);
        lines.set(line, lines.has(line) || line.includes(OBJECT_CHAR) ? null : from);
        from = to;
    }

    return lines;
};

const sharedLines = (held: InlineText, { text }: InlineText, stretch: Stretch): Stretch[] => {
    const lines = heldLines(held.text, stretch);
    const candidates: Stretch[] = [];
    let from = stretch.from;

    while (from < stretch.to) {
        const to = lineEnd(text, from, stretch.to);
        const heldFrom = lines.get(text.slice(from, to)) ?? null;

        if (heldFrom !== null) {
            candidates.push({ heldFrom, heldTo: heldFrom + to - from, from, to });
        }

        from = to;
    }

    return longestIncreasingBy(candidates, (line) => line.heldFrom);
};

const splitAround = (stretch: Stretch, shared: readonly Stretch[]): Stretch[] => {
    const stretches: Stretch[] = [];
    let rest = stretch;

    for (const { heldFrom, heldTo, from, to } of shared) {
        stretches.push({ ...rest, heldTo: heldFrom, to: from });
        rest = { ...rest, heldFrom: heldTo, from: to };
    }

    return [...stretches, rest];
};

const trimmedEdits = (held: InlineText, content: InlineText, stretches: readonly Stretch[]): ContentEdit[] => {
    const edits: ContentEdit[] = [];
    let offset = 0;
    let read = 0;

    for (const stretch of stretches) {
        const { heldFrom, heldTo, from, to } = trimStretch(held, content, stretch);

        if (heldFrom < heldTo || from < to) {
            const kept = held.text.slice(read, heldFrom);
            const editStart = offset + charLength(kept);
            offset = editStart + charsIn(held.text, heldFrom, heldTo);
            read = heldTo;

            edits.push({
                start: editStart,
                end: offset,
                length: charsIn(content.text, from, to),
                kept,
                removed: held.text.slice(heldFrom, heldTo),
                inserted: content.text.slice(from, to),
                content,
                from,
                to,
            });
        }
    }

    return edits;
};

const wholeStretch = (held: InlineText, content: InlineText): Stretch => ({
    heldFrom: 0,
    heldTo: held.text.length,
    from: 0,
    to: content.text.length,
});

const diffContent = (held: InlineText, content: InlineText, shared: readonly Stretch[] = []): ContentEdit[] => {
    const changed = trimStretch(held, content, wholeStretch(held, content));
    const inside = shared.filter(({ from }) => from >= changed.from && from < changed.to);

    return trimmedEdits(
        held,
        content,
        splitAround(changed, inside).flatMap((stretch) => {
            const trimmed = trimStretch(held, content, stretch);

            return splitAround(trimmed, sharedLines(held, content, trimmed));
        }),
    );
};

const diffLines = (before: string, after: string): ContentEdit[] =>
    diffContent(plainContent(before), plainContent(after));

const diffText = (before: string, after: string): ContentEdit[] => {
    const held = plainContent(before);
    const content = plainContent(after);

    return trimmedEdits(held, content, [wholeStretch(held, content)]);
};

const splitEdit = (edit: ContentEdit, removedChars: number, insertedChars: number): ContentEdit[] => {
    const held = plainContent(edit.removed);
    const content = sliceContent(edit.content, edit.from, edit.to);
    const heldAt = skipChars(held.text, 0, removedChars);
    const at = skipChars(content.text, 0, insertedChars);
    const cut = { heldFrom: heldAt, heldTo: heldAt, from: at, to: at };

    return trimmedEdits(held, content, splitAround(wholeStretch(held, content), [cut])).map((part) => ({
        ...part,
        start: edit.start + part.start,
        end: edit.start + part.end,
    }));
};

export {
    OBJECT_CHAR,
    charsIn,
    charLength,
    skipChars,
    completesPair,
    plainContent,
    joinContent,
    sliceContent,
    diffContent,
    diffLines,
    diffText,
    splitEdit,
    type InlineObject,
    type InlineText,
    type CharRange,
    type TextChange,
    type TextEdit,
    type Stretch,
    type ContentEdit,
};
