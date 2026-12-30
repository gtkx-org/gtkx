import type * as Gdk from "@gtkx/gi/gdk";
import type * as Gtk from "@gtkx/gi/gtk";

type InlineObject = Gdk.Paintable | Gtk.TextChildAnchor;
type InlineText = { text: string; objects: Map<number, InlineObject> };
type CharRange = { start: number; end: number };
type TextChange = CharRange & { length: number };
type TextEdit = TextChange & { removed: string; inserted: string };
type TextWindow = { from: number; to: number };
type Stretch = TextWindow & { heldFrom: number; heldTo: number };
type SharedLine = Stretch & { link: SharedLine | null };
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

const completesPair = (before: string, after: string): boolean =>
    isLowSurrogate(after.charCodeAt(0)) && isHighSurrogate(before.charCodeAt(before.length - 1));

const plainContent = (text: string): InlineText => ({ text: text.toWellFormed(), objects: new Map() });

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

const findTailIndex = (tails: readonly SharedLine[], heldFrom: number): number => {
    let low = 0;
    let high = tails.length;

    while (low < high) {
        const middle = (low + high) >>> 1;

        if ((tails[middle]?.heldFrom ?? heldFrom) < heldFrom) {
            low = middle + 1;
        } else {
            high = middle;
        }
    }

    return low;
};

const sharedLines = (held: InlineText, { text }: InlineText, stretch: Stretch): SharedLine[] => {
    const lines = heldLines(held.text, stretch);
    const tails: SharedLine[] = [];
    let from = stretch.from;

    while (from < stretch.to) {
        const to = lineEnd(text, from, stretch.to);
        const heldFrom = lines.get(text.slice(from, to)) ?? null;

        if (heldFrom !== null) {
            const index = findTailIndex(tails, heldFrom);
            tails[index] = { heldFrom, heldTo: heldFrom + to - from, from, to, link: tails[index - 1] ?? null };
        }

        from = to;
    }

    const shared: SharedLine[] = [];

    for (let line = tails.at(-1) ?? null; line !== null; line = line.link) {
        shared.push(line);
    }

    return shared.reverse();
};

const splitAtSharedLines = (held: InlineText, written: InlineText, stretch: Stretch): Stretch[] => {
    const stretches: Stretch[] = [];
    let rest = stretch;

    for (const line of sharedLines(held, written, stretch)) {
        stretches.push({ ...rest, heldTo: line.heldFrom, to: line.from });
        rest = { ...rest, heldFrom: line.heldTo, from: line.to };
    }

    return [...stretches, rest];
};

const trimmedEdits = (
    held: InlineText,
    content: InlineText,
    start: number,
    stretches: readonly Stretch[],
): ContentEdit[] => {
    const edits: ContentEdit[] = [];
    let offset = start;
    let read = 0;

    for (const stretch of stretches) {
        const { heldFrom, heldTo, from, to } = trimStretch(held, content, stretch);

        if (heldFrom < heldTo || from < to) {
            const editStart = offset + charsIn(held.text, read, heldFrom);
            offset = editStart + charsIn(held.text, heldFrom, heldTo);
            read = heldTo;

            edits.push({
                start: editStart,
                end: offset,
                length: charsIn(content.text, from, to),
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

const diffContent = (held: InlineText, content: InlineText, start: number, window: TextWindow): ContentEdit[] => {
    const whole = trimStretch(held, content, { ...window, heldFrom: 0, heldTo: held.text.length });

    return trimmedEdits(held, content, start, splitAtSharedLines(held, content, whole));
};

const diffText = (before: string, after: string): TextEdit[] =>
    trimmedEdits(plainContent(before), plainContent(after), 0, [
        { heldFrom: 0, heldTo: before.length, from: 0, to: after.length },
    ]);

export {
    OBJECT_CHAR,
    charsIn,
    charLength,
    completesPair,
    plainContent,
    diffContent,
    diffText,
    type InlineObject,
    type InlineText,
    type CharRange,
    type TextChange,
    type TextEdit,
    type ContentEdit,
};
