import type { ReactElement, ReactNode, RefObject } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import * as GtkSource from "@gtkx/gi/gtksource";
import * as Pango from "@gtkx/gi/pango";
import {
    GtkBox,
    GtkButton,
    GtkDropTarget,
    GtkEntry,
    GtkEntryBuffer,
    GtkLabel,
    GtkScrolledWindow,
    GtkTextBuffer,
    GtkTextChildAnchor,
    GtkTextMark,
    GtkTextTag,
    GtkTextTagTable,
    GtkTextView,
} from "@gtkx/jsx/gtk";
import { GtkSourceBuffer, GtkSourceView } from "@gtkx/jsx/gtksource";
import { flushSync, GtkTextViewOverlayChild } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import {
    closeDisplayPointer,
    getAim,
    openDisplayPointer,
    reach,
    renderChildren,
    setButton,
} from "@gtkx/testing/internal";
import { Component, createRef, Fragment, useImperativeHandle, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { getBufferText, getTextBuffer } from "../helpers/buffer-text.js";
import { countPaintables, lookupIconPaintable } from "../helpers/icon-paintable.js";
import { expectNoBufferChangedOnReconcile } from "../helpers/text-buffer-view-render.js";

type RenderedTextBuffer<P> = {
    buffer: Gtk.TextBuffer;
    rerender: (props: P) => Promise<void>;
};

type AnchorFixture = {
    icon: Gtk.IconPaintable;
    buffer: Gtk.TextBuffer;
    rerender: (content: ReactNode) => Promise<void>;
};

type TextProps = (text: string) => { text: string } | { buffer: ReactElement };
type ControlledEntryProps = { entryRef: RefObject<Gtk.Entry | null>; initial: string; textProps: TextProps };
type SharedAnchorViewsProps = { hasAnchor: boolean; hasSecondaryView: boolean };
type ChangingAnchorViewProps = { useSecondAnchor: boolean };
type OwnOrder = { buffer: Gtk.TextBuffer; reorder: (items: string[]) => Promise<void>; unmount: () => Promise<void> };
type SetItems = (items: string[]) => void;
type SetRevealed = (isRevealed: boolean) => void;
type Token = { key?: string; name?: string; text: string; weight?: number; underline?: Pango.Underline };
type Note = { lines: string[]; leftMargin?: number };

const CARRIERS: [string, TextProps][] = [
    ["text prop", directText],
    ["entry buffer", bufferedText],
];

const FILES: Record<string, string[]> = {
    "a.ts": ["const a = 1;\n", "export default a;\n"],
    "b.ts": ["const b = 2;\n", "export default b;\n"],
};

const TAGGED_LENGTH = 4;

const renderTextBuffer = async <P,>(
    initialProps: NoInfer<P>,
    buildBufferContent: (props: P) => ReactNode,
): Promise<RenderedTextBuffer<P>> => {
    const ref = createRef<Gtk.TextView>();

    const buildView = (props: P) => (
        <GtkTextView ref={ref} buffer={<GtkTextBuffer>{buildBufferContent(props)}</GtkTextBuffer>} />
    );

    const { rerender } = await render(buildView(initialProps));

    return {
        buffer: getTextBuffer(ref),
        rerender: (props: P) => rerender(buildView(props)),
    };
};

const hasTagAtOffset = (buffer: Gtk.TextBuffer, tagName: string, offset: number): boolean => {
    const tagTable = buffer.getTagTable();
    const tag = tagTable.lookup(tagName);

    if (!tag) {
        return false;
    }

    const iter = buffer.getIterAtOffset(offset);

    return iter.hasTag(tag);
};

const buildNestedTagContent = (outerText: string, innerText: string): ReactNode => (
    <GtkTextTag name="outer" foreground="blue">
        {outerText}
        <GtkTextTag name="inner" weight={Pango.Weight.BOLD}>
            {innerText}
        </GtkTextTag>
    </GtkTextTag>
);

const buildMarkOrTag = (item: string, markRef: RefObject<Gtk.TextMark | null>): ReactNode =>
    item === "M" ? (
        <GtkTextMark key="M" ref={markRef} />
    ) : (
        <GtkTextTag key={item} name={item}>
            {item.repeat(3)}
        </GtkTextTag>
    );

const requireMark = (markRef: RefObject<Gtk.TextMark | null>): Gtk.TextMark => {
    const mark = markRef.current;

    if (mark === null) {
        throw new Error("Expected the GtkTextMark to be assigned");
    }

    return mark;
};

const buildTaggedTextView = (ref: RefObject<Gtk.TextView | null>) => (items: string[]) => (
    <GtkTextView
        ref={ref}
        buffer={
            <GtkTextBuffer>
                {items.map((item) => (
                    <GtkTextTag key={item} name={item} foreground="blue">
                        {item}
                    </GtkTextTag>
                ))}
            </GtkTextBuffer>
        }
    />
);

const buildToggleContent =
    (name: string, tagText: string) =>
    (hasTag: boolean): ReactNode => (
        <>
            Start
            {hasTag && (
                <GtkTextTag name={name} foreground="green">
                    {tagText}
                </GtkTextTag>
            )}
            End
        </>
    );

const buildCollidingTags = (
    viewRef: RefObject<Gtk.TextView | null>,
    firstRef: RefObject<Gtk.TextTag | null>,
    secondRef: RefObject<Gtk.TextTag | null>,
    isMounted: boolean,
) => (
    <GtkTextView
        ref={viewRef}
        buffer={
            <GtkTextBuffer>
                {isMounted && (
                    <>
                        <GtkTextTag ref={firstRef} name="shared">
                            first
                        </GtkTextTag>
                        <GtkTextTag ref={secondRef} name="shared">
                            second
                        </GtkTextTag>
                    </>
                )}
            </GtkTextBuffer>
        }
    />
);

const buildAnchorView = (hasAnchor: boolean) => (
    <GtkTextView
        buffer={
            <GtkTextBuffer>
                Start
                {hasAnchor && (
                    <GtkTextChildAnchor>
                        <GtkButton label="Embedded" />
                    </GtkTextChildAnchor>
                )}
                End
            </GtkTextBuffer>
        }
    />
);

const buildMarkedView = (viewRef: RefObject<Gtk.TextView | null>, markRef: RefObject<Gtk.TextMark | null>) => (
    <GtkTextView
        ref={viewRef}
        buffer={
            <GtkTextBuffer>
                AB
                <GtkTextMark ref={markRef} />
                CD
            </GtkTextBuffer>
        }
    />
);

const buildOptionalMarkedView = (
    viewRef: RefObject<Gtk.TextView | null>,
    markRef: RefObject<Gtk.TextMark | null>,
    hasMark: boolean,
) => (
    <GtkTextView
        ref={viewRef}
        buffer={
            <GtkTextBuffer>
                AB
                {hasMark && <GtkTextMark ref={markRef} />}
                CD
            </GtkTextBuffer>
        }
    />
);

const buildReorderableMarkView =
    (viewRef: RefObject<Gtk.TextView | null>, markRef: RefObject<Gtk.TextMark | null>) => (order: string[]) => (
        <GtkTextView
            ref={viewRef}
            buffer={<GtkTextBuffer>{order.map((item) => buildMarkOrTag(item, markRef))}</GtkTextBuffer>}
        />
    );

const buildPaintableView = (viewRef: RefObject<Gtk.TextView | null>) => (content: ReactNode) => (
    <GtkTextView ref={viewRef} buffer={<GtkTextBuffer>{content}</GtkTextBuffer>} />
);

const buildInlineContent = (paintable: Gdk.Paintable | null, trailing: string): ReactNode => (
    <>
        {"before "}
        {paintable === null ? null : <GtkTextChildAnchor paintable={paintable} />}
        {trailing}
    </>
);

const buildTaggedContent = (prefix: string, paintable: Gdk.Paintable): ReactNode => (
    <>
        {prefix}
        <GtkTextTag name="logo" pixelsAboveLines={200}>
            <GtkTextChildAnchor paintable={paintable} />
        </GtkTextTag>
    </>
);

const buildAnchorContent = (label: string): ReactNode => (
    <>
        {"before "}
        <GtkTextChildAnchor>
            <GtkButton label={label} />
        </GtkTextChildAnchor>
        {" after"}
    </>
);

const buildRefAnchorContent = (anchorRef: RefObject<Gtk.TextChildAnchor | null>): ReactNode => (
    <>
        {"before "}
        <GtkTextChildAnchor ref={anchorRef}>
            <GtkButton label="Embedded" />
        </GtkTextChildAnchor>
        {" after"}
    </>
);

const buildAnchorSiblings = (
    anchorRef: RefObject<Gtk.TextChildAnchor | null>,
    before: string[],
    after: string,
): ReactNode => (
    <>
        {before.map((word) => (
            <GtkTextTag key={word} name={word}>
                {word}
            </GtkTextTag>
        ))}
        <GtkTextChildAnchor ref={anchorRef}>
            <GtkButton label="Embedded" />
        </GtkTextChildAnchor>
        {after}
    </>
);

const buildTaggedAnchor = (
    anchorRef: RefObject<Gtk.TextChildAnchor | null>,
    inner: string,
    after: string,
): ReactNode => (
    <>
        <GtkTextTag name="code">
            <GtkTextChildAnchor ref={anchorRef}>
                <GtkButton label="Embedded" />
            </GtkTextChildAnchor>
            {inner}
        </GtkTextTag>
        {after}
    </>
);

const buildKeyedAnchorChild = (anchorRef: RefObject<Gtk.TextChildAnchor | null>, label: string): ReactNode => (
    <>
        {"before "}
        <GtkTextChildAnchor ref={anchorRef}>
            <GtkButton key={label} label={label} />
        </GtkTextChildAnchor>
        {" after"}
    </>
);

const isAnchorItem = (item: string): boolean => /^[A-Z]$/.test(item);

const buildItemAnchor = (item: string): ReactNode => (
    <GtkTextChildAnchor key={item}>
        <GtkButton label={item} />
    </GtkTextChildAnchor>
);

const buildAnchorsAmongTags = (items: string[]): ReactNode =>
    items.map((item) =>
        isAnchorItem(item) ? (
            buildItemAnchor(item)
        ) : (
            <GtkTextTag key={item} name={item}>
                {item}
            </GtkTextTag>
        ),
    );

const buildAnchorsAmongText = (items: string[]): ReactNode =>
    items.map((item) => (isAnchorItem(item) ? buildItemAnchor(item) : item));

const buildTaggedAnchors = (items: string[]): ReactNode =>
    items.map((item) => (
        <GtkTextTag key={item} name={item}>
            {buildItemAnchor(item)}
        </GtkTextTag>
    ));

const describeItems = (items: string[], tail: string): string =>
    items.map((item) => (isAnchorItem(item) ? `[${item}]` : item)).join("") + tail;

const buildMixedContent = (paintable: Gdk.Paintable): ReactNode => (
    <GtkTextChildAnchor paintable={paintable}>
        <GtkButton label="Nope" />
    </GtkTextChildAnchor>
);

const SharedAnchorViews = ({ hasAnchor, hasSecondaryView }: SharedAnchorViewsProps) => {
    const [buffer, setBuffer] = useState<Gtk.TextBuffer | null>(null);
    const [anchor, setAnchor] = useState<Gtk.TextChildAnchor | null>(null);
    const [primaryClicks, setPrimaryClicks] = useState(0);
    const [secondaryClicks, setSecondaryClicks] = useState(0);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkTextView
                name="primary-view"
                buffer={
                    <GtkTextBuffer ref={setBuffer}>
                        before
                        {hasAnchor && (
                            <GtkTextChildAnchor ref={setAnchor}>
                                <GtkButton
                                    name="primary-anchor-child"
                                    label={`Primary ${String(primaryClicks)}`}
                                    onClicked={() => {
                                        setPrimaryClicks((count) => count + 1);
                                    }}
                                />
                            </GtkTextChildAnchor>
                        )}
                        after
                    </GtkTextBuffer>
                }
            />
            {hasSecondaryView && buffer && (
                <GtkTextView name="secondary-view" buffer={buffer}>
                    {anchor && (
                        <GtkButton
                            textChildAnchor={anchor}
                            name="secondary-anchor-child"
                            label={`Secondary ${String(secondaryClicks)}`}
                            onClicked={() => {
                                setSecondaryClicks((count) => count + 1);
                            }}
                        />
                    )}
                </GtkTextView>
            )}
            <GtkLabel name="primary-clicks">{String(primaryClicks)}</GtkLabel>
            <GtkLabel name="secondary-clicks">{String(secondaryClicks)}</GtkLabel>
        </GtkBox>
    );
};

const ChangingAnchorView = ({ useSecondAnchor }: ChangingAnchorViewProps) => {
    const [firstAnchor, setFirstAnchor] = useState<Gtk.TextChildAnchor | null>(null);
    const [secondAnchor, setSecondAnchor] = useState<Gtk.TextChildAnchor | null>(null);
    const anchor = useSecondAnchor ? secondAnchor : firstAnchor;

    return (
        <GtkTextView
            buffer={
                <GtkTextBuffer>
                    <GtkTextChildAnchor ref={setFirstAnchor} />
                    <GtkTextChildAnchor ref={setSecondAnchor} />
                </GtkTextBuffer>
            }
        >
            {anchor && <GtkButton name="changing-anchor-child" textChildAnchor={anchor} />}
        </GtkTextView>
    );
};

const buildReplacementAnchorView = (replacement: string) => (
    <GtkTextView
        buffer={
            <GtkTextBuffer>
                <GtkTextChildAnchor replacement={replacement} />
            </GtkTextBuffer>
        }
    />
);

const buildSharedAnchorViews = (hasSecondaryView: boolean, hasAnchor = true) => (
    <SharedAnchorViews hasSecondaryView={hasSecondaryView} hasAnchor={hasAnchor} />
);

const hasTagAtOffset2 = (buffer: Gtk.TextBuffer, tagName: string, offset: number): boolean => {
    const tag = buffer.getTagTable().lookup(tagName);

    return tag !== null && buffer.getIterAtOffset(offset).hasTag(tag);
};

const paintableAtOffset = (buffer: Gtk.TextBuffer, offset: number): Gdk.Paintable | null =>
    buffer.getIterAtOffset(offset).getPaintable();

const anchorAtOffset = (buffer: Gtk.TextBuffer, offset: number): Gtk.TextChildAnchor | null =>
    buffer.getIterAtOffset(offset).getChildAnchor();

const anchorLabels = (anchor: Gtk.TextChildAnchor): string =>
    anchor
        .getWidgets()
        .map((widget) => (widget instanceof Gtk.Button ? widget.getLabel() : null))
        .join();

const describeAnchoredText = (buffer: Gtk.TextBuffer): string =>
    [...buffer.getSlice(buffer.getStartIter(), buffer.getEndIter(), true)]
        .map((char, offset) => {
            const anchor = anchorAtOffset(buffer, offset);

            return anchor === null ? char : `[${anchorLabels(anchor)}]`;
        })
        .join("");

const renderAnchorContent = async (build: (icon: Gtk.IconPaintable) => ReactNode): Promise<AnchorFixture> => {
    const icon = lookupIconPaintable("image-x-generic-symbolic");
    const viewRef = createRef<Gtk.TextView>();
    const buildView = buildPaintableView(viewRef);
    const { rerender } = await render(buildView(build(icon)));

    return {
        icon,
        buffer: getTextBuffer(viewRef),
        rerender: async (content) => {
            await rerender(buildView(content));
        },
    };
};

const buildInlineIcon = (icon: Gtk.IconPaintable): ReactNode => buildInlineContent(icon, " after");

function directText(text: string): { text: string } {
    return { text };
}

function bufferedText(text: string): { buffer: ReactElement } {
    return { buffer: <GtkEntryBuffer text={text} /> };
}

const readInto = (setText: (value: string) => void) => (entry: Gtk.Entry) => {
    setText(entry.getText());
};

const requireEntry = (entryRef: RefObject<Gtk.Entry | null>): Gtk.Entry => {
    const entry = entryRef.current;

    if (entry === null) {
        throw new Error("Expected the GtkEntry to be assigned");
    }

    return entry;
};

const ControlledEntry = ({ entryRef, initial, textProps }: ControlledEntryProps) => {
    const [text, setText] = useState(initial);

    return <GtkEntry ref={entryRef} {...textProps(text)} onChanged={readInto(setText)} />;
};

const typeIntoControlled = async (textProps: TextProps): Promise<Gtk.Entry> => {
    const entryRef = createRef<Gtk.Entry>();
    await render(<ControlledEntry entryRef={entryRef} initial="ab" textProps={textProps} />);
    const entry = requireEntry(entryRef);
    await userEvent.type(entry, "c");

    return entry;
};

const rerenderUncontrolled = async (textProps: TextProps): Promise<Gtk.Entry> => {
    const entryRef = createRef<Gtk.Entry>();
    const { rerender } = await render(<GtkEntry ref={entryRef} {...textProps("one")} />);
    await rerender(<GtkEntry ref={entryRef} {...textProps("two")} />);

    return requireEntry(entryRef);
};

const recordEdits = (buffer: Gtk.TextBuffer): string[] => {
    const edits: string[] = [];

    buffer.connect("insert-text", (location, text) => {
        edits.push(`insert ${JSON.stringify(text)} at ${location.getOffset()}`);
    });

    buffer.connect("delete-range", (start, end) => {
        edits.push(`delete ${start.getOffset()}-${end.getOffset()}`);
    });

    return edits;
};

const readBufferInto = (setText: (value: string) => void) => (buffer: Gtk.TextBuffer) => {
    setText(getBufferText(buffer));
};

const TypedLine = ({ hasTag }: { hasTag: boolean }) => {
    const [text, setText] = useState("const label = 1;");
    const start = text.indexOf("label");
    const label = text.slice(start, start + 5);

    return (
        <GtkTextView
            accessibleLabel="Editor"
            buffer={
                <GtkTextBuffer enableUndo onChanged={readBufferInto(setText)}>
                    {text.slice(0, start)}
                    {hasTag ? (
                        <GtkTextTag name="diagnostic" underline={Pango.Underline.ERROR}>
                            {label}
                        </GtkTextTag>
                    ) : (
                        label
                    )}
                    {text.slice(start + 5)}
                </GtkTextBuffer>
            }
        />
    );
};

const UpperCaseLine = () => {
    const [text, setText] = useState("one two three");

    return (
        <GtkTextView
            accessibleLabel="Editor"
            buffer={
                <GtkTextBuffer onChanged={(buffer) => setText(getBufferText(buffer).toUpperCase())}>
                    <GtkTextTag weight={Pango.Weight.BOLD}>{text}</GtkTextTag>
                </GtkTextBuffer>
            }
        />
    );
};

const FileView = ({ name }: { name: string }) => {
    const [first, ...rest] = FILES[name] ?? [];

    return (
        <GtkTextView
            accessibleLabel="Editor"
            buffer={
                <GtkTextBuffer enableUndo>
                    <GtkTextTag weight={Pango.Weight.BOLD}>{first}</GtkTextTag>
                    {rest}
                </GtkTextBuffer>
            }
        />
    );
};

const pressUndo = async (view: Gtk.TextView): Promise<void> => {
    await userEvent.click(view);
    await userEvent.keyboard("{Control>}z{/Control}");
};

const LabelledLine = ({ suffix }: { suffix: string }) => (
    <GtkTextView
        accessibleLabel="Editor"
        buffer={
            <GtkTextBuffer enableUndo>
                const{" "}
                <GtkTextTag name="diagnostic" underline={Pango.Underline.ERROR}>
                    label
                </GtkTextTag>{" "}
                = 1;{suffix}
            </GtkTextBuffer>
        }
    />
);

const OwnOrderItems = ({ initial, ref }: { initial: string[]; ref: RefObject<SetItems | null> }): ReactNode => {
    const [items, setItems] = useState(initial);
    useImperativeHandle(ref, () => setItems);

    return buildAnchorsAmongTags(items);
};

const Reveal = ({ children, ref }: { children: ReactNode; ref: RefObject<SetRevealed | null> }): ReactNode => {
    const [isRevealed, setIsRevealed] = useState(false);
    useImperativeHandle(ref, () => setIsRevealed);

    return <GtkBox name="reveal">{isRevealed && children}</GtkBox>;
};

const renderOwnOrder = async (initial: string[]): Promise<OwnOrder> => {
    const setItemsRef = createRef<SetItems>();
    const viewRef = createRef<Gtk.TextView>();

    const { unmount } = await render(
        buildPaintableView(viewRef)(<OwnOrderItems initial={initial} ref={setItemsRef} />),
    );

    return {
        buffer: getTextBuffer(viewRef),
        reorder: async (items) => {
            await act(() => {
                setItemsRef.current?.(items);
            });
        },
        unmount,
    };
};

const buildLevels = (keyFor: (level: string, index: number) => string) => (levels: string[]) =>
    levels.map((level, index) => (
        <Fragment key={keyFor(level, index)}>
            <GtkTextTag weight={Pango.Weight.BOLD}>{level}</GtkTextTag>
            {" text\n"}
        </Fragment>
    ));

const buildTaggedLines = (lines: string[]) =>
    lines.map((line) => (
        <GtkTextTag key={line} weight={Pango.Weight.BOLD}>
            {line}
        </GtkTextTag>
    ));

const buildSizedTags = (hasInner: boolean) => (
    <GtkTextTag sizePoints={40}>{hasInner ? <GtkTextTag sizePoints={8}>small</GtkTextTag> : "small"}</GtkTextTag>
);

const TaggedLinesEditor = ({ initial }: { initial: string }) => {
    const [text, setText] = useState(initial);

    return (
        <GtkTextView
            accessibleLabel="Editor"
            buffer={
                <GtkTextBuffer onChanged={readBufferInto(setText)}>
                    {text.split("\n").map((line, index) => (
                        <Fragment key={String(index)}>
                            {index > 0 && "\n"}
                            <GtkTextTag weight={Pango.Weight.BOLD}>{line.slice(0, TAGGED_LENGTH)}</GtkTextTag>
                            {line.slice(TAGGED_LENGTH)}
                        </Fragment>
                    ))}
                </GtkTextBuffer>
            }
        />
    );
};

const renderTaggedLinesEditor = async (initial: string): Promise<Gtk.TextView> => {
    await render(<TaggedLinesEditor initial={initial} />);

    return screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Editor", as: Gtk.TextView });
};

const numberedLines = (first: number, last: number): string[] =>
    Array.from({ length: last - first }, (_line, index) => `${String(first + index).padStart(4, "0")} text\n`);

const taggedText = (buffer: Gtk.TextBuffer): string =>
    [...getBufferText(buffer)]
        .map((char, offset) => (buffer.getIterAtOffset(offset).getTags().length === 1 ? char : "."))
        .join("");

const taggedLineStarts = (text: string): string =>
    text
        .split("\n")
        .map((line) => Array.from(line, (char, index) => (index < TAGGED_LENGTH ? char : ".")).join(""))
        .join(".");

const firstLineHeight = (buffer: Gtk.TextBuffer): number =>
    screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { as: Gtk.TextView }).getIterLocation(buffer.getStartIter()).height;

const buildTokens = (tokens: Token[]) =>
    tokens.map(({ key, text, ...props }, index) => (
        <GtkTextTag key={key ?? String(index)} {...props}>
            {text}
        </GtkTextTag>
    ));

const lookupTag = (buffer: Gtk.TextBuffer, name: string): Gtk.TextTag => {
    const tag = buffer.getTagTable().lookup(name);

    if (tag === null) {
        throw new Error(`Expected the buffer to have a tag named ${name}`);
    }

    return tag;
};

const textTagged = (buffer: Gtk.TextBuffer, name: string): string =>
    [...getBufferText(buffer)].map((char, offset) => (hasTagAtOffset(buffer, name, offset) ? char : ".")).join("");

const tagNamesByPriority = (buffer: Gtk.TextBuffer): (string | null)[] => {
    const tags: Gtk.TextTag[] = [];

    buffer.getTagTable().foreach((tag) => {
        tags.push(tag);
    });

    return tags.sort((a, b) => a.getPriority() - b.getPriority()).map((tag) => tag.name);
};

const locateText = (view: Gtk.TextView, text: string): Gdk.Rectangle => {
    const buffer = view.getBuffer();
    const [, start] = buffer.getStartIter().forwardSearch(text, Gtk.TextSearchFlags.TEXT_ONLY, null);

    return view.getIterLocation(start);
};

const buildNote =
    (marks: string[]) =>
    ({ lines, leftMargin = 0 }: Note): ReactElement => (
        <GtkScrolledWindow heightRequest={200}>
            <GtkTextView
                leftMargin={leftMargin}
                overlay={marks.map((mark) => (
                    <GtkTextViewOverlayChild key={mark} position={(view) => locateText(view, mark)}>
                        <GtkButton label={mark} />
                    </GtkTextViewOverlayChild>
                ))}
                buffer={<GtkTextBuffer>{lines.join("\n")}</GtkTextBuffer>}
            />
        </GtkScrolledWindow>
    );

const getNoteView = (): Gtk.TextView => screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { as: Gtk.TextView });
const getMarks = (): Gtk.Widget[] => screen.queryAllByRole(Gtk.AccessibleRole.BUTTON);

const originIn = (view: Gtk.TextView, widget: Gtk.Widget): [number, number] => {
    const [, bounds] = widget.computeBounds(view);

    return [bounds.getX(), bounds.getY()];
};

const expectOverText = (marks: string[]): Promise<void> =>
    waitFor(() => {
        const view = getNoteView();

        const places = marks.map((mark) => {
            const { x, y } = locateText(view, mark);

            return view.bufferToWindowCoords(Gtk.TextWindowType.WIDGET, x, y);
        });

        expect(getMarks().map((button) => originIn(view, button))).toEqual(places);
    });

const pressPointer = async (widget: Gtk.Widget, at: { x: number; y: number }, presses = 1): Promise<void> => {
    const display = widget.getDisplay();
    const pointer = await openDisplayPointer();

    try {
        await reach(pointer, getAim(widget, at));

        for (let press = 0; press < presses; press++) {
            await setButton(pointer, display, true);
            await setButton(pointer, display, false);
        }
    } finally {
        await closeDisplayPointer(pointer, display);
    }
};

class Boundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
    static getDerivedStateFromError(): { hasFailed: boolean } {
        return { hasFailed: true };
    }

    override state = { hasFailed: false };

    override render(): ReactNode {
        return this.state.hasFailed ? <GtkLabel label="Recovered" /> : this.props.children;
    }
}

describe("render - TextView", () => {
    describe("basic text content", () => {
        it("renders plain text inside the buffer", async () => {
            await renderTextBuffer(undefined, () => "Hello World");
            expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX)).toHaveDisplayValue("Hello World");
        });

        it("renders multiple text segments", async () => {
            await renderTextBuffer(undefined, () => <>Hello World</>);
            expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX)).toHaveDisplayValue("Hello World");
        });

        it("handles empty TextView", async () => {
            await render(<GtkTextView />);
            expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX)).toHaveDisplayValue("");
        });

        it("handles special characters", async () => {
            await renderTextBuffer(undefined, () => 'Special: & < > "');
            expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX)).toHaveDisplayValue('Special: & < > "');
        });
    });

    describe("TextTag styling", () => {
        it("applies TextTag to wrapped text", async () => {
            const { buffer } = await renderTextBuffer(undefined, () => (
                <>
                    Hello <GtkTextTag name="bold">World</GtkTextTag>
                </>
            ));

            expect(getBufferText(buffer)).toBe("Hello World");
            expect(hasTagAtOffset(buffer, "bold", 0)).toBe(false);
            expect(hasTagAtOffset(buffer, "bold", 6)).toBe(true);
        });

        it("renders text with foreground color", async () => {
            const { buffer } = await renderTextBuffer(undefined, () => (
                <GtkTextTag name="red" foreground="red">
                    Red Text
                </GtkTextTag>
            ));

            expect(getBufferText(buffer)).toBe("Red Text");
            expect(hasTagAtOffset(buffer, "red", 0)).toBe(true);
        });

        it("renders text with bold weight", async () => {
            const { buffer } = await renderTextBuffer(undefined, () => (
                <GtkTextTag name="bold" weight={Pango.Weight.BOLD}>
                    Bold Text
                </GtkTextTag>
            ));

            expect(getBufferText(buffer)).toBe("Bold Text");
            const tagTable = buffer.getTagTable();
            const boldTag = tagTable.lookup("bold");
            expect(boldTag).toHaveObjectProperty("weight", Pango.Weight.BOLD);
            expect(boldTag).toHaveObjectProperty("weightSet", true);
            expect(hasTagAtOffset(buffer, "bold", 0)).toBe(true);
            expect(hasTagAtOffset(buffer, "bold", 8)).toBe(true);
            expect(hasTagAtOffset(buffer, "bold", 9)).toBe(false);
        });

        it("renders text with underline", async () => {
            const { buffer } = await renderTextBuffer(undefined, () => (
                <GtkTextTag name="underlined" underline={Pango.Underline.SINGLE}>
                    Underlined
                </GtkTextTag>
            ));

            expect(getBufferText(buffer)).toBe("Underlined");
            const tagTable = buffer.getTagTable();
            const tag = tagTable.lookup("underlined");
            expect(tag).toHaveObjectProperty("underline", Pango.Underline.SINGLE);
            expect(tag).toHaveObjectProperty("underlineSet", true);
            expect(hasTagAtOffset(buffer, "underlined", 0)).toBe(true);
            expect(hasTagAtOffset(buffer, "underlined", 9)).toBe(true);
            expect(hasTagAtOffset(buffer, "underlined", 10)).toBe(false);
        });

        it.runIf(future.v3UseGlitter)("starts a paragraph on the side of its tag's direction", async () => {
            const ref = createRef<Gtk.TextView>();

            const draw = (direction: Gtk.TextDirection): ReactElement => (
                <GtkTextView
                    ref={ref}
                    buffer={
                        <GtkTextBuffer>
                            <GtkTextTag direction={direction}>{"GTK \u05E2\u05D1\u05E8\u05D9\u05EA."}</GtkTextTag>
                        </GtkTextBuffer>
                    }
                />
            );

            const isAtRight = (): boolean => {
                const view = ref.current;

                return (
                    view !== null &&
                    view.getIterLocation(view.getBuffer().getStartIter()).x > view.getVisibleRect().width / 2
                );
            };

            const { rerender } = await render(draw(Gtk.TextDirection.LTR));
            expect(isAtRight()).toBe(false);
            await rerender(draw(Gtk.TextDirection.RTL));
            expect(isAtRight()).toBe(true);
        });
    });

    describe("dynamic updates", () => {
        it("updates text inside a tag and maintains subsequent tag offsets", async () => {
            const { buffer, rerender } = await renderTextBuffer("Short", (innerText: string) => (
                <>
                    <GtkTextTag name="first" foreground="red">
                        {innerText}
                    </GtkTextTag>
                    <GtkTextTag name="second" foreground="blue">
                        Second
                    </GtkTextTag>
                </>
            ));

            expect(getBufferText(buffer)).toBe("ShortSecond");
            expect(hasTagAtOffset(buffer, "first", 0)).toBe(true);
            expect(hasTagAtOffset(buffer, "second", 5)).toBe(true);
            await rerender("MuchLongerText");
            expect(getBufferText(buffer)).toBe("MuchLongerTextSecond");
            expect(hasTagAtOffset(buffer, "first", 0)).toBe(true);
            expect(hasTagAtOffset(buffer, "second", 14)).toBe(true);
        });

        it("adds new tag dynamically", async () => {
            const { buffer, rerender } = await renderTextBuffer(false, buildToggleContent("dynamic", "New"));
            expect(getBufferText(buffer)).toBe("StartEnd");
            await rerender(true);
            expect(getBufferText(buffer)).toBe("StartNewEnd");
            expect(hasTagAtOffset(buffer, "dynamic", 5)).toBe(true);
        });

        it("removes tag dynamically", async () => {
            const { buffer, rerender } = await renderTextBuffer(true, buildToggleContent("removable", "Remove"));
            expect(getBufferText(buffer)).toBe("StartRemoveEnd");
            expect(hasTagAtOffset(buffer, "removable", 5)).toBe(true);
            await rerender(false);
            expect(getBufferText(buffer)).toBe("StartEnd");
            expect(buffer.getTagTable().lookup("removable")).toBeNull();
        });

        it("unmounts declarative tags that shared a native name", async () => {
            const viewRef = createRef<Gtk.TextView>();
            const firstRef = createRef<Gtk.TextTag>();
            const secondRef = createRef<Gtk.TextTag>();
            const { rerender } = await render(buildCollidingTags(viewRef, firstRef, secondRef, true));
            const buffer = getTextBuffer(viewRef);
            expect(buffer.getTagTable().lookup("shared")).toBe(secondRef.current);
            await rerender(buildCollidingTags(viewRef, firstRef, secondRef, false));
            expect(buffer.getTagTable().lookup("shared")).toBeNull();
        });

        it("reorders tags correctly", async () => {
            const ref = createRef<Gtk.TextView>();
            const { rerender } = await renderChildren(["A", "B", "C"], buildTaggedTextView(ref));
            const buffer = getTextBuffer(ref);
            expect(getBufferText(buffer)).toBe("ABC");
            await rerender(["C", "A", "B"]);
            expect(getBufferText(buffer)).toBe("CAB");
            expect(hasTagAtOffset(buffer, "C", 0)).toBe(true);
            expect(hasTagAtOffset(buffer, "A", 1)).toBe(true);
            expect(hasTagAtOffset(buffer, "B", 2)).toBe(true);
        });

        it("handles text change inside nested tag", async () => {
            const { buffer, rerender } = await renderTextBuffer("Inner", (innerText: string) => (
                <>{buildNestedTagContent("Outer ", innerText)} After</>
            ));

            expect(getBufferText(buffer)).toBe("Outer Inner After");
            expect(hasTagAtOffset(buffer, "outer", 0)).toBe(true);
            expect(hasTagAtOffset(buffer, "inner", 6)).toBe(true);
            await rerender("NestedText");
            expect(getBufferText(buffer)).toBe("Outer NestedText After");
            expect(hasTagAtOffset(buffer, "outer", 0)).toBe(true);
            expect(hasTagAtOffset(buffer, "inner", 6)).toBe(true);
        });
    });

    describe("content model", () => {
        it("throws when a buffer mixes a text prop with content children", async () => {
            await expect(
                render(<GtkTextView buffer={<GtkTextBuffer text="prop">children</GtkTextBuffer>} />),
            ).rejects.toThrow();
        });

        it("rejects an element child a buffer cannot hold", async () => {
            await expect(
                render(
                    <GtkTextView
                        buffer={
                            <GtkTextBuffer>
                                Hello
                                <GtkButton label="Run" />
                            </GtkTextBuffer>
                        }
                    />,
                ),
            ).rejects.toThrow();
        });

        it("places a GtkTextMark at its position in the content", async () => {
            const markRef = createRef<Gtk.TextMark>();
            const viewRef = createRef<Gtk.TextView>();
            await render(buildMarkedView(viewRef, markRef));
            const buffer = getTextBuffer(viewRef);
            expect(getBufferText(buffer)).toBe("ABCD");
            const mark = requireMark(markRef);
            expect(mark.getBuffer()).toBe(buffer);
            expect(buffer.getIterAtMark(mark).getOffset()).toBe(2);
        });

        it("keeps a GtkTextMark in place when keyed siblings reorder", async () => {
            const markRef = createRef<Gtk.TextMark>();
            const viewRef = createRef<Gtk.TextView>();
            const buildView = buildReorderableMarkView(viewRef, markRef);
            const { rerender } = await render(buildView(["A", "M", "B"]));
            const buffer = getTextBuffer(viewRef);
            expect(getBufferText(buffer)).toBe("AAABBB");
            await rerender(buildView(["B", "M", "A"]));
            expect(getBufferText(buffer)).toBe("BBBAAA");
            const mark = requireMark(markRef);
            expect(buffer.getIterAtMark(mark).getOffset()).toBe(3);
        });

        it("puts a GtkTextMark the app moved back when the content changes", async () => {
            const markRef = createRef<Gtk.TextMark>();

            const { buffer, rerender } = await renderTextBuffer("CD", (text: string) => (
                <>
                    AB
                    <GtkTextMark ref={markRef} />
                    {text}
                </>
            ));

            const mark = requireMark(markRef);

            await act(() => {
                buffer.moveMark(mark, buffer.getStartIter());
            });

            await rerender("CDE");
            expect(buffer.getIterAtMark(mark).getOffset()).toBe(2);
        });

        it("keeps a GtkTextMark in place while the user and the app change the text around it", async () => {
            const markRef = createRef<Gtk.TextMark>();

            const { buffer, rerender } = await renderTextBuffer(["AB", "CD"], ([before, after]: string[]) => (
                <>
                    {before}
                    <GtkTextMark ref={markRef} />
                    {after}
                </>
            ));

            const mark = requireMark(markRef);

            await act(() => {
                buffer.insert(buffer.getIterAtOffset(2), "xy", -1);
                buffer.insert(buffer.getStartIter(), "🙂", -1);
            });

            await rerender(["AB", "CDE"]);
            expect(getBufferText(buffer)).toBe("ABCDE");
            expect(buffer.getIterAtMark(mark).getOffset()).toBe(2);
            await rerender(["🙂 AB", "CDE"]);
            expect(buffer.getIterAtMark(mark).getOffset()).toBe(4);
        });

        it("deletes a GtkTextMark when it unmounts", async () => {
            const markRef = createRef<Gtk.TextMark>();
            const viewRef = createRef<Gtk.TextView>();
            const { rerender } = await render(buildOptionalMarkedView(viewRef, markRef, true));
            const mark = requireMark(markRef);
            expect(mark.getBuffer()).toBe(getTextBuffer(viewRef));
            await rerender(buildOptionalMarkedView(viewRef, markRef, false));
            expect(mark.getBuffer()).toBeNull();
        });

        it("removes the embedded widget when its anchor unmounts", async () => {
            const { rerender } = await render(buildAnchorView(true));
            expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON)).toBeRooted();
            await rerender(buildAnchorView(false));
            expect(screen.queryByRole(Gtk.AccessibleRole.BUTTON)).toBeNull();
            expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX)).toHaveDisplayValue("StartEnd");
        });
    });
});

describe("render - TextView - deprecated buffer child", () => {
    it("does not warn about a buffer prop beside an anchored child", async () => {
        const stderr = vi.spyOn(process.stderr, "write");

        onTestFinished(() => {
            stderr.mockRestore();
        });

        await render(<ChangingAnchorView useSecondAnchor={false} />);
        expect(stderr).not.toHaveBeenCalled();
    });

    it("shows the text of the child and warns once", async () => {
        const stderr = vi.spyOn(process.stderr, "write");

        onTestFinished(() => {
            stderr.mockRestore();
        });

        const viewRef = createRef<Gtk.TextView>();

        const view = (text: string) => (
            <GtkTextView ref={viewRef}>
                <GtkTextBuffer key={text}>{text}</GtkTextBuffer>
            </GtkTextView>
        );

        const { rerender } = await render(view("First"));
        await rerender(view("Second"));
        expect(getBufferText(getTextBuffer(viewRef))).toBe("Second");
        expect(stderr).toHaveBeenCalledOnce();
    });
});

describe("render - TextView - tag colors", () => {
    it("applies foreground and background colors to the tag", async () => {
        const { buffer } = await renderTextBuffer(undefined, () => (
            <GtkTextTag name="colored" foreground="red" background="rgb(0,0,255)" paragraphBackground="green">
                Colored
            </GtkTextTag>
        ));

        const tag = buffer.getTagTable().lookup("colored") ?? null;
        expect(tag).not.toBeNull();
        expect(tag).toHaveObjectProperty("foregroundSet", true);
        expect(tag).toHaveObjectProperty("backgroundSet", true);
        expect(tag).toHaveObjectProperty("paragraphBackgroundSet", true);
        const fg = tag?.foregroundRgba ?? null;
        expect(fg).not.toBeNull();
        expect(fg?.red).toBeCloseTo(1, 2);
        expect(fg?.green).toBeCloseTo(0, 2);
        expect(fg?.blue).toBeCloseTo(0, 2);
        const bg = tag?.backgroundRgba ?? null;
        expect(bg).not.toBeNull();
        expect(bg?.red).toBeCloseTo(0, 2);
        expect(bg?.blue).toBeCloseTo(1, 2);
    });

    describe("nested TextTags", () => {
        it("supports nested tags", async () => {
            const { buffer } = await renderTextBuffer(undefined, () => buildNestedTagContent("Hello ", "World"));
            expect(getBufferText(buffer)).toBe("Hello World");
            expect(hasTagAtOffset(buffer, "outer", 0)).toBe(true);
            expect(hasTagAtOffset(buffer, "inner", 0)).toBe(false);
            expect(hasTagAtOffset(buffer, "outer", 6)).toBe(true);
            expect(hasTagAtOffset(buffer, "inner", 6)).toBe(true);
        });

        it("handles multiple sequential tags", async () => {
            const { buffer } = await renderTextBuffer(undefined, () => (
                <>
                    <GtkTextTag name="a">A</GtkTextTag>
                    <GtkTextTag name="b">B</GtkTextTag>
                    <GtkTextTag name="c">C</GtkTextTag>
                </>
            ));

            expect(getBufferText(buffer)).toBe("ABC");
            expect(hasTagAtOffset(buffer, "a", 0)).toBe(true);
            expect(hasTagAtOffset(buffer, "b", 1)).toBe(true);
            expect(hasTagAtOffset(buffer, "c", 2)).toBe(true);
        });
    });

    describe("TextAnchor embedded widgets", () => {
        it("embeds widget at anchor position", async () => {
            const { buffer } = await renderTextBuffer(undefined, () => (
                <>
                    Click here:{" "}
                    <GtkTextChildAnchor>
                        <GtkButton label="Button" />
                    </GtkTextChildAnchor>{" "}
                    to continue.
                </>
            ));

            const text = getBufferText(buffer);
            expect(text).toContain("Click here: ");
            expect(text).toContain(" to continue.");
            const button = await screen.findByRole(Gtk.AccessibleRole.BUTTON);
            expect(button).toBeRooted();
        });
    });

    describe("dynamic updates", () => {
        it("updates text content on rerender", async () => {
            const { rerender } = await renderTextBuffer("Initial", (text: string) => text);
            expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX)).toHaveDisplayValue("Initial");
            await rerender("Updated");
            expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX)).toHaveDisplayValue("Updated");
        });

        it("creates tagged text correctly", async () => {
            const { buffer } = await renderTextBuffer("World", (boldText: string) => (
                <>
                    Hello{" "}
                    <GtkTextTag name="bold" weight={Pango.Weight.BOLD}>
                        {boldText}
                    </GtkTextTag>
                </>
            ));

            expect(getBufferText(buffer)).toBe("Hello World");
            expect(hasTagAtOffset(buffer, "bold", 6)).toBe(true);
        });

        it("renders conditional text segments", async () => {
            await renderTextBuffer(true, (hasMiddle: boolean) => (
                <>
                    Start
                    {hasMiddle && " Middle"} End
                </>
            ));

            expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX)).toHaveDisplayValue("Start Middle End");
        });

        it("renders with conditional TextTag", async () => {
            const { buffer } = await renderTextBuffer(true, (isBold: boolean) =>
                isBold ? (
                    <GtkTextTag name="bold" weight={Pango.Weight.BOLD}>
                        Bold
                    </GtkTextTag>
                ) : (
                    "Normal"
                ),
            );

            expect(getBufferText(buffer)).toBe("Bold");
            expect(hasTagAtOffset(buffer, "bold", 0)).toBe(true);
        });
    });

    describe("callbacks", () => {
        it("does not call onChanged during React reconciliation", async () => {
            await expectNoBufferChangedOnReconcile((onChanged, text) => (
                <GtkTextView buffer={<GtkTextBuffer onChanged={onChanged}>{text}</GtkTextBuffer>} />
            ));
        });
    });

    describe("enableUndo", () => {
        it.each([
            ["sets enableUndo on buffer", true],
            ["disables undo when enableUndo is false", false],
        ])("%s", async (_title, enableUndo) => {
            const ref = createRef<Gtk.TextView>();

            await render(
                <GtkTextView ref={ref} buffer={<GtkTextBuffer enableUndo={enableUndo}>Content</GtkTextBuffer>} />,
            );

            const buffer = getTextBuffer(ref);
            expect(buffer).toHaveObjectProperty("enableUndo", enableUndo);
        });
    });

    describe("mixed content order", () => {
        it("maintains correct text order with mixed content", async () => {
            const { buffer } = await renderTextBuffer(undefined, () => (
                <>
                    Start{" "}
                    <GtkTextTag name="tag1" foreground="red">
                        Red
                    </GtkTextTag>{" "}
                    Middle{" "}
                    <GtkTextTag name="tag2" foreground="blue">
                        Blue
                    </GtkTextTag>{" "}
                    End
                </>
            ));

            expect(getBufferText(buffer)).toBe("Start Red Middle Blue End");
            expect(hasTagAtOffset(buffer, "tag1", 6)).toBe(true);
            expect(hasTagAtOffset(buffer, "tag2", 18)).toBe(true);
        });

        it("handles mapped items with keys", async () => {
            const ref = createRef<Gtk.TextView>();
            await renderChildren(["A", "B", "C"], buildTaggedTextView(ref));
            const buffer = getTextBuffer(ref);
            expect(getBufferText(buffer)).toBe("ABC");
            expect(hasTagAtOffset(buffer, "A", 0)).toBe(true);
            expect(hasTagAtOffset(buffer, "B", 1)).toBe(true);
            expect(hasTagAtOffset(buffer, "C", 2)).toBe(true);
        });
    });
});

describe("render - TextChildAnchor paintables", () => {
    it("inserts a paintable at its position in the content", async () => {
        const { icon, buffer } = await renderAnchorContent(buildInlineIcon);
        expect(countPaintables(buffer)).toBe(1);
        expect(paintableAtOffset(buffer, 7)).toBe(icon);
        expect(getBufferText(buffer)).toBe("before  after");
    });

    it("replaces the paintable when the prop changes", async () => {
        const { buffer, rerender } = await renderAnchorContent(buildInlineIcon);
        const other = lookupIconPaintable("folder-symbolic");
        await rerender(buildInlineContent(other, " after"));
        expect(countPaintables(buffer)).toBe(1);
        expect(paintableAtOffset(buffer, 7)).toBe(other);
    });

    it("removes the paintable on unmount, preserving surrounding text", async () => {
        const { buffer, rerender } = await renderAnchorContent(buildInlineIcon);
        await rerender(buildInlineContent(null, " after"));
        expect(countPaintables(buffer)).toBe(0);
        expect(getBufferText(buffer)).toBe("before  after");
    });
});

describe("render - TextChildAnchor paintable offsets", () => {
    it("keeps offsets of following text correct when it updates", async () => {
        const { icon, buffer, rerender } = await renderAnchorContent(buildInlineIcon);
        await rerender(buildInlineContent(icon, " a much longer trailing run"));
        expect(countPaintables(buffer)).toBe(1);
        expect(paintableAtOffset(buffer, 7)).toBe(icon);
        expect(getBufferText(buffer)).toBe("before  a much longer trailing run");
    });

    it("applies an enclosing tag to the paintable", async () => {
        const { icon, buffer, rerender } = await renderAnchorContent((item) => buildTaggedContent("short", item));
        expect(hasTagAtOffset2(buffer, "logo", 5)).toBe(true);
        await rerender(buildTaggedContent("a much longer prefix", icon));
        expect(countPaintables(buffer)).toBe(1);
        expect(hasTagAtOffset2(buffer, "logo", 20)).toBe(true);
    });
});

describe("render - TextChildAnchor identity", () => {
    it("inserts the element's own anchor into the buffer", async () => {
        const anchorRef = createRef<Gtk.TextChildAnchor>();
        const { buffer } = await renderAnchorContent(() => buildRefAnchorContent(anchorRef));
        expect(anchorAtOffset(buffer, 7)).toBe(anchorRef.current);
        expect(anchorRef.current?.getDeleted()).toBe(false);
    });

    it("keeps the anchor usable across a buffer rebuild", async () => {
        const { buffer, rerender } = await renderAnchorContent(() => buildAnchorContent("First"));
        await rerender(buildAnchorContent("Second"));
        expect(anchorAtOffset(buffer, 7)).not.toBeNull();
        expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Second" })).toBeRooted();
        expect(getBufferText(buffer)).toBe("before  after");
    });

    it("inserts the replacement character from the owning anchor constructor", async () => {
        const anchorRef = createRef<Gtk.TextChildAnchor>();
        const viewRef = createRef<Gtk.TextView>();

        await render(
            <GtkTextView
                ref={viewRef}
                buffer={
                    <GtkTextBuffer>
                        before
                        <GtkTextChildAnchor ref={anchorRef} replacement="👻" />
                        after
                    </GtkTextBuffer>
                }
            />,
        );

        const buffer = getTextBuffer(viewRef);
        expect(getBufferText(buffer)).toBe("before👻after");
        expect(anchorAtOffset(buffer, 6)).toBe(anchorRef.current);
    });

    it("rejects changing the replacement of an existing anchor", async () => {
        const { rerender } = await render(buildReplacementAnchorView("👻"));
        await expect(rerender(buildReplacementAnchorView("🙂"))).rejects.toThrow();
    });

    it("rejects a replacement longer than one character", async () => {
        await expect(render(buildReplacementAnchorView(":shipit:"))).rejects.toThrow(RangeError);
    });

    it("keeps its widget while the content around it is added, reordered and removed", async () => {
        const anchorRef = createRef<Gtk.TextChildAnchor>();
        const { buffer, rerender } = await renderAnchorContent(() => buildAnchorSiblings(anchorRef, [], ""));
        const button = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Embedded" });

        const steps: [string[], string, string][] = [
            [[], "xy", "xy"],
            [["ab", "cd"], "xy", "abcdxy"],
            [["cd", "ab"], "xyz", "cdabxyz"],
            [["ab"], "", "ab"],
        ];

        for (const [before, after, text] of steps) {
            await rerender(buildAnchorSiblings(anchorRef, before, after));
            expect(getBufferText(buffer)).toBe(text);
            expect(anchorAtOffset(buffer, before.join("").length)).toBe(anchorRef.current);
            expect(anchorRef.current?.getWidgets()).toEqual([button]);
            expect(button).toBeRooted();
        }
    });

    it("keeps an enclosing tag off the content after an anchor that stays", async () => {
        const anchorRef = createRef<Gtk.TextChildAnchor>();
        const { buffer, rerender } = await renderAnchorContent(() => buildTaggedAnchor(anchorRef, "old", ""));
        await rerender(buildTaggedAnchor(anchorRef, "", "tail"));
        expect(getBufferText(buffer)).toBe("tail");
        expect(anchorAtOffset(buffer, 0)).toBe(anchorRef.current);
        expect(hasTagAtOffset(buffer, "code", 0)).toBe(true);
        expect(hasTagAtOffset(buffer, "code", 1)).toBe(false);
    });

    it("replaces the widget of an anchor that stays in the buffer", async () => {
        const anchorRef = createRef<Gtk.TextChildAnchor>();
        const { buffer, rerender } = await renderAnchorContent(() => buildKeyedAnchorChild(anchorRef, "First"));
        const anchor = anchorRef.current;
        await rerender(buildKeyedAnchorChild(anchorRef, "Second"));
        const second = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Second" });
        expect(screen.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "First" })).toBeNull();
        expect(anchorAtOffset(buffer, 7)).toBe(anchor);
        expect(anchor?.getWidgets()).toEqual([second]);
        expect(getBufferText(buffer)).toBe("before  after");
    });
});

describe("render - TextChildAnchor order", () => {
    it.each([
        ["keyed anchors swap places", buildAnchorsAmongTags, ["A", "B"], ["B", "A"]],
        ["tags holding anchors swap places", buildTaggedAnchors, ["A", "B"], ["B", "A"]],
        ["a tag moves before an anchor that passes another", buildAnchorsAmongTags, ["A", "B", "x"], ["B", "x", "A"]],
        ["an anchor moves past one that stays", buildAnchorsAmongTags, ["A", "B", "x", "y"], ["B", "x", "A", "y"]],
    ])("throws to an error boundary when %s, leaving the buffer as it was", async (_, build, from, to) => {
        const viewRef = createRef<Gtk.TextView>();

        const buildView = (items: string[]) => (
            <Boundary>
                <GtkTextView ref={viewRef} buffer={<GtkTextBuffer>{build(items)}tail</GtkTextBuffer>} />
            </Boundary>
        );

        const { rerender } = await render(buildView(from));
        const buffer = getTextBuffer(viewRef);
        const text = describeAnchoredText(buffer);
        const anchors = [...text].map((_char, offset) => anchorAtOffset(buffer, offset));
        await rerender(buildView(to));
        expect(screen.getByText("Recovered")).toBeDefined();
        expect(describeAnchoredText(buffer)).toBe(text);
        expect([...text].map((_char, offset) => anchorAtOffset(buffer, offset))).toEqual(anchors);
    });

    it("keeps the anchors when a component in the buffer moves a tag before them on its own", async () => {
        const { buffer, reorder } = await renderOwnOrder(["A", "B", "x"]);
        await reorder(["x", "A", "B"]);
        expect(describeAnchoredText(buffer)).toBe("x[A][B]");
    });

    it("throws when a component in the buffer moves an anchor past another on its own, leaving the buffer as it was", async () => {
        const { buffer, reorder, unmount } = await renderOwnOrder(["A", "B", "x"]);
        await reorder(["B", "A", "x"]);
        expect(describeAnchoredText(buffer)).toBe("[A][B]x");
        await expect(unmount()).rejects.toThrow();
    });

    it.each([
        ["an anchor added between others", buildAnchorsAmongTags, ["A", "C"], ["A", "B", "C"]],
        ["an anchor removed from the middle", buildAnchorsAmongTags, ["A", "B", "C"], ["A", "C"]],
        ["the same anchors in the same order", buildAnchorsAmongTags, ["A", "B"], ["A", "B"]],
        ["a tag moved before an anchor", buildAnchorsAmongTags, ["A", "x"], ["x", "A"]],
        ["a tag moved before two anchors", buildAnchorsAmongTags, ["A", "B", "x"], ["x", "A", "B"]],
        [
            "tags moved before several anchors",
            buildAnchorsAmongTags,
            ["A", "x", "B", "C", "y"],
            ["y", "A", "x", "B", "C"],
        ],
        [
            "an anchor and a tag moved past anchors in order",
            buildAnchorsAmongTags,
            ["A", "B", "x", "y"],
            ["x", "A", "B", "y"],
        ],
        ["tags moved between anchors", buildAnchorsAmongTags, ["x", "A", "y", "B"], ["y", "x", "A", "B"]],
        ["text moved before an anchor", buildAnchorsAmongText, ["A", "t"], ["x", "t", "A"]],
        ["text around anchors changing length", buildAnchorsAmongText, ["ab", "A", "cd", "B"], ["abcd", "A", "c", "B"]],
    ])("keeps the anchors and later edits in place for %s", async (_, build, from, to) => {
        const { buffer, rerender } = await renderAnchorContent(() => <>{build(from)}tail</>);
        expect(describeAnchoredText(buffer)).toBe(describeItems(from, "tail"));
        await rerender(<>{build(to)}tail</>);
        expect(describeAnchoredText(buffer)).toBe(describeItems(to, "tail"));
        await rerender(<>{build(to)}tail!</>);
        expect(describeAnchoredText(buffer)).toBe(describeItems(to, "tail!"));
    });
});

describe("render - TextChildAnchor in text that changes", () => {
    it("keeps the widgets in place after the app edits the text around them", async () => {
        const items = ["A", "one 🙂 ", "B", "two ", "C", "three "];
        const { buffer, icon, rerender } = await renderAnchorContent(() => <>{buildAnchorsAmongText(items)}tail</>);

        await act(() => {
            buffer.insertPaintable(buffer.getIterAtOffset(3), icon);
            buffer.insert(buffer.getStartIter(), "🙂 first ", -1);
            buffer.delete(buffer.getIterAtOffset(17), buffer.getIterAtOffset(20));
        });

        await rerender(<>{buildAnchorsAmongText(items)}tail!</>);
        expect(describeAnchoredText(buffer)).toBe(describeItems(items, "tail!"));
        expect(countPaintables(buffer)).toBe(0);
    });

    it("leaves out a widget the user deleted with the text around it", async () => {
        const items = ["one ", "A", "two ", "B", "three "];
        const { buffer, rerender } = await renderAnchorContent(() => <>{buildAnchorsAmongText(items)}tail</>);

        await act(() => {
            buffer.delete(buffer.getIterAtOffset(2), buffer.getIterAtOffset(7));
        });

        await rerender(<>{buildAnchorsAmongText(items)}tail!</>);
        expect(describeAnchoredText(buffer)).toBe("one two [B]three tail!");
    });

    it("keeps a widget with its own replacement character while the text around it changes", async () => {
        const anchorRef = createRef<Gtk.TextChildAnchor>();

        const { buffer, rerender } = await renderTextBuffer(["a", "b"], ([before, after]: string[]) => (
            <>
                {before}
                <GtkTextChildAnchor ref={anchorRef} replacement="👻">
                    <GtkButton label="Ghost" />
                </GtkTextChildAnchor>
                {after}
            </>
        ));

        await rerender(["ab", "bc"]);
        await rerender(["abc", "cd"]);
        expect(getBufferText(buffer)).toBe("abc👻cd");
        expect(anchorAtOffset(buffer, 3)).toBe(anchorRef.current);
        expect(anchorRef.current?.getWidgets()).toHaveLength(1);
    });

    it("writes later text in place when a handler the app connects rewrites what a render inserts", async () => {
        const { buffer, rerender } = await renderAnchorContent(() => (
            <>{buildAnchorsAmongText(["A", "one", "B"])}tail</>
        ));

        buffer.connect("insert-text", (iter, text) => {
            if (text.includes("--")) {
                GObject.signalStopEmissionByName(buffer, "insert-text");
                buffer.insert(iter, text.replaceAll("--", "–"), -1);
            }
        });

        await rerender(<>{buildAnchorsAmongText(["A", "one--", "B"])}tail</>);
        expect(describeAnchoredText(buffer)).toBe("[A]one–[B]tail");
        await rerender(<>{buildAnchorsAmongText(["A", "one", "B"])}tail!</>);
        expect(describeAnchoredText(buffer)).toBe("[A]one[B]tail!");
    });

    it.each([
        ["widgets", (item: number) => <GtkTextChildAnchor key={item} children={<GtkButton label="Embedded" />} />],
        ["marks", (item: number) => <GtkTextMark key={item} />],
    ])("asks for few places when a key is typed before many %s", async (_, buildItem) => {
        const { buffer, rerender } = await renderTextBuffer("Title\n", (title: string) => (
            <>
                {title}
                {Array.from({ length: 100 }, (_item, index) => [buildItem(index), `Task ${String(index)}\n`])}
            </>
        ));

        using places = vi.spyOn(Gtk.TextIter.prototype, "getOffset");
        using anchors = vi.spyOn(Gtk.TextBuffer.prototype, "getIterAtChildAnchor");
        using offsets = vi.spyOn(Gtk.TextBuffer.prototype, "getIterAtOffset");
        using moves = vi.spyOn(Gtk.TextBuffer.prototype, "moveMark");
        await rerender("Titles\n");

        for (const spy of [places, anchors, offsets, moves]) {
            expect(spy.mock.calls.length).toBeLessThan(20);
        }

        expect(getBufferText(buffer).startsWith("Titles\n")).toBe(true);
    });
});

describe("render - TextChildAnchor view ownership", () => {
    it("attaches distinct interactive widgets to two views of one buffer", async () => {
        await render(<SharedAnchorViews hasSecondaryView hasAnchor />, { isReactStrictMode: true });
        const primaryView = await screen.findByName("primary-view", { as: Gtk.TextView });
        const secondaryView = await screen.findByName("secondary-view", { as: Gtk.TextView });
        const primary = await screen.findByName("primary-anchor-child", { as: Gtk.Button });
        const secondary = await screen.findByName("secondary-anchor-child", { as: Gtk.Button });
        expect(primary.getParent()).toBe(primaryView);
        expect(secondary.getParent()).toBe(secondaryView);
        expect(primary).not.toBe(secondary);
        await userEvent.click(primary);
        await userEvent.click(secondary);
        expect(screen.getByName("primary-clicks")).toHaveTextContent("1");
        expect(screen.getByName("secondary-clicks")).toHaveTextContent("1");
    });

    it("removes one view's widget without disturbing the other view", async () => {
        const { rerender } = await render(buildSharedAnchorViews(true));
        const primary = await screen.findByName("primary-anchor-child", { as: Gtk.Button });
        await screen.findByName("secondary-anchor-child", { as: Gtk.Button });
        await rerender(buildSharedAnchorViews(false));
        expect(screen.queryByName("secondary-anchor-child")).toBeNull();
        expect(primary).toBeRooted();
        await userEvent.click(primary);
        expect(screen.getByName("primary-clicks")).toHaveTextContent("1");
        await rerender(buildSharedAnchorViews(true));
        const secondary = await screen.findByName("secondary-anchor-child", { as: Gtk.Button });
        expect(secondary.getParent()).toBe(screen.getByName("secondary-view"));
    });

    it("removes a shared anchor while its secondary view remains", async () => {
        const { rerender } = await render(buildSharedAnchorViews(true));
        const secondaryView = await screen.findByName("secondary-view", { as: Gtk.TextView });
        await screen.findByName("secondary-anchor-child", { as: Gtk.Button });
        await rerender(buildSharedAnchorViews(true, false));
        expect(secondaryView).toBeRooted();
        expect(screen.queryByName("primary-anchor-child")).toBeNull();
        expect(screen.queryByName("secondary-anchor-child")).toBeNull();
        await rerender(buildSharedAnchorViews(true));
        const secondary = await screen.findByName("secondary-anchor-child", { as: Gtk.Button });
        expect(secondary.getParent()).toBe(secondaryView);
    });

    it("rejects changing a widget's text anchor", async () => {
        const { rerender } = await render(<ChangingAnchorView useSecondAnchor={false} />);
        await screen.findByName("changing-anchor-child", { as: Gtk.Button });
        await expect(rerender(<ChangingAnchorView useSecondAnchor />)).rejects.toThrow();
    });
});

describe("render - TextChildAnchor content model", () => {
    it("throws when an anchor mixes a paintable prop with a child widget", async () => {
        const icon = lookupIconPaintable("image-x-generic-symbolic");
        const viewRef = createRef<Gtk.TextView>();
        const view = buildPaintableView(viewRef)(buildMixedContent(icon));
        await expect(render(view)).rejects.toThrow();
    });
});

describe("render - controlled editable text", () => {
    it.each(CARRIERS)("leaves the caret after text typed through the %s", async (_carrier, textProps) => {
        const entry = await typeIntoControlled(textProps);
        expect(entry).toHaveDisplayValue("abc");
        expect(entry.getPosition()).toBe(3);
    });

    it.each(CARRIERS)("writes %s text the widget does not already hold", async (_carrier, textProps) => {
        const entry = await rerenderUncontrolled(textProps);
        expect(entry).toHaveDisplayValue("two");
    });

    it("appends successive characters typed without refocusing", async () => {
        const entry = await typeIntoControlled(directText);
        await userEvent.type(entry, "d", { shouldFocus: false });
        expect(entry).toHaveDisplayValue("abcd");
    });
});

describe("render - TextBuffer content writes", () => {
    it.each([
        ["text", false],
        ["text around a tag", true],
    ])("keeps what the user types into %s that children render, with its undo history", async (_, hasTag) => {
        await render(<TypedLine hasTag={hasTag} />);
        const view = await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Editor", as: Gtk.TextView });
        const buffer = view.getBuffer();

        await act(() => {
            buffer.placeCursor(buffer.getIterAtOffset(2));
        });

        await userEvent.type(view, "XY", { shouldFocus: false });
        expect(getBufferText(buffer)).toBe("coXYnst label = 1;");
        expect(buffer.cursorPosition).toBe(4);
        expect(hasTagAtOffset(buffer, "diagnostic", 8)).toBe(hasTag);
        expect(hasTagAtOffset(buffer, "diagnostic", 7)).toBe(false);
        expect(hasTagAtOffset(buffer, "diagnostic", 13)).toBe(false);
        await userEvent.keyboard("{Control>}z{/Control}");
        expect(getBufferText(buffer)).toBe("const label = 1;");
    });

    it("keeps the cursor after the typed text while a handler renders it in upper case", async () => {
        await render(<UpperCaseLine />);
        const view = await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Editor", as: Gtk.TextView });
        const buffer = view.getBuffer();

        await act(() => {
            buffer.placeCursor(buffer.getIterAtOffset(3));
        });

        await userEvent.type(view, "xy", { shouldFocus: false });
        expect(getBufferText(buffer)).toBe("ONEXY TWO THREE");
        expect(buffer.cursorPosition).toBe(5);
    });

    it("keeps a selection and its direction when children rewrite the text at both of its ends", async () => {
        const { buffer, rerender } = await renderTextBuffer("one\nkept\ntwo three", (text: string) => (
            <GtkTextTag weight={Pango.Weight.BOLD}>{text}</GtkTextTag>
        ));

        buffer.selectRange(buffer.getIterAtOffset(13), buffer.getIterAtOffset(2));
        await rerender("first\nkept\nTWO THREE");
        expect(buffer.cursorPosition).toBe(15);
        expect(buffer.getIterAtMark(buffer.getSelectionBound()).getOffset()).toBe(2);
    });

    it("leaves the cursor after the text that children give an empty buffer", async () => {
        const { buffer, rerender } = await renderTextBuffer("draft", (text: string) => text);
        expect(buffer.cursorPosition).toBe(5);
        await rerender("");
        await rerender("another");
        expect(buffer.cursorPosition).toBe(7);
    });

    it("tells cursor handlers where children leave the cursor, once their tags are in place", async () => {
        const reports: [number, boolean][] = [];

        const Editor = ({ text }: { text: string }) => (
            <GtkTextView
                accessibleLabel="Editor"
                buffer={
                    <GtkTextBuffer
                        onNotifyCursorPosition={(offset, buffer) => {
                            reports.push([offset, hasTagAtOffset(buffer, "bold", offset - 1)]);
                        }}
                    >
                        <GtkTextTag name="bold" weight={Pango.Weight.BOLD}>
                            {text}
                        </GtkTextTag>
                    </GtkTextBuffer>
                }
            />
        );

        const { rerender } = await render(<Editor text="one two" />);
        const buffer = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Editor", as: Gtk.TextView }).getBuffer();

        await act(() => {
            buffer.placeCursor(buffer.getIterAtOffset(3));
        });

        reports.length = 0;
        await rerender(<Editor text="one three" />);
        await rerender(<Editor text="number one three" />);
        expect(reports).toEqual([[10, true]]);
    });

    it("tells an undo handler that the text its children render cleared the history", async () => {
        const reports: boolean[] = [];

        const Editor = ({ text }: { text: string }) => (
            <GtkTextView
                accessibleLabel="Editor"
                buffer={
                    <GtkTextBuffer
                        onNotifyCanUndo={(canUndo) => {
                            reports.push(canUndo);
                        }}
                    >
                        {text}
                    </GtkTextBuffer>
                }
            />
        );

        const { rerender } = await render(<Editor text="one" />);
        await userEvent.type(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Editor" }), "x");
        await rerender(<Editor text="two" />);
        expect(reports).toEqual([true, false]);
    });

    it("keeps the text its children render out of the undo history", async () => {
        const { rerender } = await render(<FileView name="a.ts" />);
        const view = await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Editor", as: Gtk.TextView });
        const buffer = view.getBuffer();
        await pressUndo(view);
        expect(getBufferText(buffer)).toBe("const a = 1;\nexport default a;\n");
        await rerender(<FileView name="b.ts" />);
        await pressUndo(view);
        expect(getBufferText(buffer)).toBe("const b = 2;\nexport default b;\n");
    });

    it("writes only the text that children add, wrap in a tag or remove", async () => {
        const { buffer, rerender } = await renderTextBuffer(
            ["alpha ", "beta ", "gamma"],
            (items: ReactNode[]) => items,
        );

        const edits = recordEdits(buffer);

        await rerender([
            "alpha ",
            <GtkTextTag key="beta" name="marked">
                beta{" "}
            </GtkTextTag>,
            "gamma",
        ]);

        expect(edits).toEqual([]);
        expect(hasTagAtOffset(buffer, "marked", 6)).toBe(true);
        await rerender(["alpha ", "gamma"]);
        await rerender(["alpha ", "gamma", "!"]);
        expect(edits).toEqual(["delete 6-11", 'insert "!" at 11']);
        expect(getBufferText(buffer)).toBe("alpha gamma!");
    });

    it("puts a tag back on text an undo restored without it once the children change", async () => {
        const { rerender } = await render(<LabelledLine suffix="" />);
        const view = await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Editor", as: Gtk.TextView });
        const buffer = view.getBuffer();

        await act(() => {
            buffer.selectRange(buffer.getIterAtOffset(6), buffer.getIterAtOffset(11));
        });

        await userEvent.type(view, "{Delete}", { shouldFocus: false });
        await userEvent.keyboard("{Control>}z{/Control}");
        expect(getBufferText(buffer)).toBe("const label = 1;");
        expect(hasTagAtOffset(buffer, "diagnostic", 6)).toBe(false);
        await rerender(<LabelledLine suffix="!" />);
        expect(getBufferText(buffer)).toBe("const label = 1;!");
        expect(hasTagAtOffset(buffer, "diagnostic", 6)).toBe(true);
        expect(hasTagAtOffset(buffer, "diagnostic", 10)).toBe(true);
        expect(hasTagAtOffset(buffer, "diagnostic", 11)).toBe(false);
    });

    it("leaves a tag the app applied itself on the text it does not rewrite", async () => {
        const { buffer, rerender } = await renderTextBuffer(
            ["alpha ", "beta ", "gamma"],
            (items: ReactNode[]) => items,
        );

        const search = new Gtk.TextTag({ name: "search" });
        buffer.getTagTable().add(search);
        buffer.applyTag(search, buffer.getIterAtOffset(0), buffer.getIterAtOffset(5));

        await rerender([
            "alpha ",
            <GtkTextTag key="beta" name="marked">
                beta{" "}
            </GtkTextTag>,
            "gamma!",
        ]);

        expect(hasTagAtOffset(buffer, "search", 0)).toBe(true);
        expect(hasTagAtOffset(buffer, "search", 4)).toBe(true);
        expect(hasTagAtOffset(buffer, "search", 5)).toBe(false);
        expect(hasTagAtOffset(buffer, "marked", 6)).toBe(true);
    });

    it.each([
        ["a text child", (text: string) => <GtkTextBuffer>{text}</GtkTextBuffer>],
        ["the text prop", (text: string) => <GtkTextBuffer text={text} />],
    ])("appends to %s by inserting only the new text", async (_, buildBuffer) => {
        const ref = createRef<Gtk.TextView>();
        const { rerender } = await render(<GtkTextView ref={ref} buffer={buildBuffer("Hello")} />);
        const buffer = getTextBuffer(ref);
        const edits = recordEdits(buffer);
        await rerender(<GtkTextView ref={ref} buffer={buildBuffer("Hello, world")} />);
        expect(edits).toEqual(['insert ", world" at 5']);
        expect(getBufferText(buffer)).toBe("Hello, world");
    });

    it.each([
        ["children", (lines: string[]) => <GtkTextBuffer>{lines}</GtkTextBuffer>],
        ["the text prop", (lines: string[]) => <GtkTextBuffer text={lines.join("")} />],
    ])("writes only what changes in places far apart through %s", async (_, buildBuffer) => {
        const ref = createRef<Gtk.TextView>();

        const log = (first: number) =>
            Array.from({ length: 100 }, (_line, index) => `${String(first + index).padStart(4, "0")} served 🙂\n`);

        const { rerender } = await render(<GtkTextView ref={ref} buffer={buildBuffer(log(0))} />);
        const buffer = getTextBuffer(ref);
        const search = new Gtk.TextTag({ name: "search" });
        buffer.getTagTable().add(search);
        buffer.applyTag(search, buffer.getIterAtOffset(420), buffer.getIterAtOffset(433));

        await act(() => {
            buffer.selectRange(buffer.getIterAtOffset(700), buffer.getIterAtOffset(713));
        });

        const edits = recordEdits(buffer);
        await rerender(<GtkTextView ref={ref} buffer={buildBuffer(log(1))} />);
        expect(edits).toEqual(['insert " served 🙂\\n0100" at 1390', "delete 3-17"]);
        expect(getBufferText(buffer)).toBe(log(1).join(""));
        const [, start, end] = buffer.getSelectionBounds();
        expect(buffer.getText(start, end, false)).toBe("0050 served 🙂");
        expect(hasTagAtOffset(buffer, "search", 406)).toBe(true);
        expect(hasTagAtOffset(buffer, "search", 418)).toBe(true);
        expect(hasTagAtOffset(buffer, "search", 419)).toBe(false);
    });
});

describe("render - TextBuffer tag ranges", () => {
    it.each([
        ["index", (_level: string, index: number) => String(index)],
        ["index and text", (level: string, index: number) => `${String(index)} ${level}`],
    ])("keeps each tag on its own text when lines keyed by %s come and go", async (_, keyFor) => {
        const { buffer, rerender } = await renderTextBuffer([], buildLevels(keyFor));

        for (const levels of [
            ["WARN", "INFO", "NOTE"],
            ["DONE", "WARN", "INFO", "NOTE"],
            ["WARN", "INFO", "NOTE"],
            ["WARN", "WARN", "WARN", "WARN"],
            ["INFO", "WARN"],
            ["WARN", "INFO", "INFO"],
            ["INFO", "WARN", "INFO", "INFO"],
        ]) {
            await rerender(levels);
            expect(getBufferText(buffer)).toBe(levels.map((level) => `${level} text\n`).join(""));
            expect(taggedText(buffer)).toBe(levels.map((level) => `${level}......`).join(""));
        }
    });

    it("looks for few tags when the first of many tagged lines is dropped", async () => {
        const { buffer, rerender } = await renderTextBuffer(numberedLines(0, 100), buildTaggedLines);
        using search = vi.spyOn(Gtk.TextIter.prototype, "forwardToTagToggle");
        await rerender(numberedLines(1, 100));
        expect(search.mock.calls.length).toBeLessThan(10);
        expect(taggedText(buffer)).toBe(numberedLines(1, 100).join(""));
    });

    it.each([
        ["before", 0],
        ["among", 505],
        ["after", 1000],
    ])("looks for few tags when a key is typed %s many tagged lines", async (_, offset) => {
        const view = await renderTaggedLinesEditor(numberedLines(0, 100).join(""));
        const buffer = view.getBuffer();

        await act(() => {
            buffer.placeCursor(buffer.getIterAtOffset(offset));
        });

        using search = vi.spyOn(Gtk.TextIter.prototype, "forwardToTagToggle");
        await userEvent.type(view, "x", { shouldFocus: false });
        expect(search.mock.calls.length).toBeLessThan(10);
        expect(getBufferText(buffer).charAt(offset)).toBe("x");
        expect(taggedText(buffer)).toBe(taggedLineStarts(getBufferText(buffer)));
    });

    it("places the tags after the app edits the buffer in several places at once", async () => {
        const view = await renderTaggedLinesEditor(numberedLines(0, 6).join(""));
        const buffer = view.getBuffer();

        await act(() => {
            buffer.insert(buffer.getEndIter(), "last line", -1);
            buffer.delete(buffer.getIterAtOffset(12), buffer.getIterAtOffset(25));
            buffer.insertPaintable(buffer.getIterAtOffset(22), lookupIconPaintable("folder-symbolic"));
            buffer.insert(buffer.getStartIter(), "first 🙂 line\n", -1);
        });

        expect(getBufferText(buffer)).toContain("last line");
        expect(taggedText(buffer)).toBe(taggedLineStarts(getBufferText(buffer)));
    });

    it("takes a tag off the text that a paste brings it to", async () => {
        const view = await renderTaggedLinesEditor("bold text\nother text");
        const buffer = view.getBuffer();

        await act(() => {
            buffer.selectRange(buffer.getStartIter(), buffer.getIterAtOffset(TAGGED_LENGTH));
        });

        await userEvent.copy(view);

        await act(() => {
            buffer.placeCursor(buffer.getEndIter());
        });

        await userEvent.paste(view);
        expect(getBufferText(buffer)).toBe("bold text\nother textbold");
        expect(taggedText(buffer)).toBe("bold......othe..........");
    });

    it.each([
        { split: "two texts", before: ["a\ud83d", "\ude42b"], tagged: "cd", text: "a🙂bcde", expected: "...cd." },
        {
            split: "the text before the tag and the text in it",
            before: ["a\ud83d"],
            tagged: "\ude42cd",
            text: "a🙂cde",
            expected: "..cd.",
        },
        {
            split: "two texts with an empty one between them",
            before: ["a\ud83d", "", "\ude42b"],
            tagged: "cd",
            text: "a🙂bcde",
            expected: "...cd.",
        },
    ])("keeps a tag on its text when an emoji is split between $split", async ({ before, tagged, text, expected }) => {
        const { buffer, rerender } = await renderTextBuffer(before, (texts: string[]) => (
            <>
                {...texts}
                <GtkTextTag weight={Pango.Weight.BOLD}>{tagged}</GtkTextTag>e
            </>
        ));

        expect(getBufferText(buffer)).toBe(text);
        expect(taggedText(buffer)).toBe(expected);
        await rerender(["x", ...before]);
        expect(getBufferText(buffer)).toBe(`x${text}`);
        expect(taggedText(buffer)).toBe(`.${expected}`);
    });

    it("holds half an emoji on its own as a replacement character, and writes it once", async () => {
        const { buffer, rerender } = await renderTextBuffer("\ude42ab", (text: string) => (
            <>
                {text}
                <GtkTextTag weight={Pango.Weight.BOLD}>{"\ude42cd"}</GtkTextTag>
            </>
        ));

        const onChanged = vi.fn();
        buffer.connect("changed", onChanged);
        await rerender("\ud83dab");
        expect(onChanged).not.toHaveBeenCalled();
        expect(getBufferText(buffer)).toBe("\ufffdab\ufffdcd");
        expect(taggedText(buffer)).toBe("...\ufffdcd");
    });

    it("lets a nested tag win over the one around it, whether they mount together or not", async () => {
        const { buffer, rerender } = await renderTextBuffer(true, buildSizedTags);
        const mountedTogether = firstLineHeight(buffer);
        await rerender(false);
        expect(mountedTogether).toBeLessThan(firstLineHeight(buffer));
        await rerender(true);
        expect(firstLineHeight(buffer)).toBe(mountedTogether);
    });
});

describe("render - TextBuffer tags with the same name", () => {
    it("covers the text of each element with one tag", async () => {
        const refs = [createRef<Gtk.TextTag>(), createRef<Gtk.TextTag>()];

        const { buffer } = await renderTextBuffer(undefined, () => (
            <>
                <GtkTextTag ref={refs[0]} name="keyword">
                    const
                </GtkTextTag>
                {" a; "}
                <GtkTextTag ref={refs[1]} name="keyword">
                    let
                </GtkTextTag>
                {" b;"}
            </>
        ));

        expect(textTagged(buffer, "keyword")).toBe("const....let...");
        expect(buffer.getTagTable().getSize()).toBe(1);
        expect(refs.map((ref) => ref.current)).toEqual(Array(2).fill(lookupTag(buffer, "keyword")));
    });

    it("keeps each tag on the text of its elements as they come, go and change", async () => {
        const { buffer, rerender } = await renderTextBuffer([], buildTokens);
        const names = ["a", "b"];

        for (const words of [
            ["a:one", "b:two", "a:three", "b:four"],
            ["b:two", "a:three", "b:four"],
            ["b:two", "a:three", "a:five", "b:four"],
            ["a:three", "b:two", "a:longer five"],
            ["a:one", "a:e", "b:two"],
            ["b:one", "b:e", "a:two"],
            ["b:one"],
            [],
            ["a:one", "b:one"],
        ]) {
            const tokens = words.map((word) => ({ key: word, name: word.slice(0, 1), text: word.slice(2) }));
            await rerender(tokens);
            expect(getBufferText(buffer)).toBe(tokens.map(({ text }) => text).join(""));

            for (const name of names) {
                expect(textTagged(buffer, name)).toBe(
                    tokens.map((token) => (token.name === name ? token.text : ".".repeat(token.text.length))).join(""),
                );
            }

            expect(buffer.getTagTable().getSize()).toBe(new Set(tokens.map(({ name }) => name)).size);
        }
    });

    it("keeps the tag on the outer element when a nested one with the same name goes", async () => {
        const { buffer, rerender } = await renderTextBuffer(true, (hasInner: boolean) => (
            <>
                <GtkTextTag name="a">one{hasInner ? <GtkTextTag name="a">two</GtkTextTag> : "two"}</GtkTextTag>three
            </>
        ));

        expect(textTagged(buffer, "a")).toBe("onetwo.....");
        await rerender(false);
        expect(textTagged(buffer, "a")).toBe("onetwo.....");
    });

    it("gives the tag the props of the last element", async () => {
        const { buffer, rerender } = await renderTextBuffer(
            [
                { name: "a", text: "one", weight: Pango.Weight.BOLD, underline: Pango.Underline.SINGLE },
                { name: "a", text: "two", weight: Pango.Weight.LIGHT },
            ],
            buildTokens,
        );

        const tag = lookupTag(buffer, "a");
        const style = () => [tag.weight, tag.underline];
        expect(style()).toEqual([Pango.Weight.LIGHT, Pango.Underline.NONE]);

        await rerender([
            { name: "a", text: "one", weight: Pango.Weight.HEAVY, underline: Pango.Underline.DOUBLE },
            { name: "a", text: "two", weight: Pango.Weight.LIGHT },
        ]);

        expect(style()).toEqual([Pango.Weight.LIGHT, Pango.Underline.NONE]);

        await rerender([
            { name: "a", text: "one", weight: Pango.Weight.HEAVY, underline: Pango.Underline.DOUBLE },
            { name: "a", text: "two", weight: Pango.Weight.THIN },
        ]);

        expect(style()).toEqual([Pango.Weight.THIN, Pango.Underline.NONE]);
        await rerender([{ name: "a", text: "one", weight: Pango.Weight.HEAVY, underline: Pango.Underline.DOUBLE }]);
        expect(style()).toEqual([Pango.Weight.HEAVY, Pango.Underline.DOUBLE]);
        await rerender([{ name: "a", text: "one" }]);
        expect(style()).toEqual([Pango.Weight.NORMAL, Pango.Underline.NONE]);
        expect(lookupTag(buffer, "a")).toBe(tag);
    });

    it("ranks each tag above the ones around it", async () => {
        const { buffer, rerender } = await renderTextBuffer(false, (hasStrong: boolean) => (
            <>
                <GtkTextTag name="em">
                    one<GtkTextTag name="code">two</GtkTextTag>
                </GtkTextTag>
                {hasStrong && (
                    <GtkTextTag name="strong">
                        three<GtkTextTag name="em">four</GtkTextTag>
                    </GtkTextTag>
                )}
            </>
        ));

        expect(tagNamesByPriority(buffer)).toEqual(["em", "code"]);
        await rerender(true);
        expect(tagNamesByPriority(buffer)).toEqual(["strong", "em", "code"]);
    });

    it("calls the handlers of every element that shares the tag", async () => {
        const onFirst = vi.fn();
        const onLast = vi.fn();

        const { buffer } = await renderTextBuffer(undefined, () => (
            <>
                <GtkTextTag name="a" onNotifyWeight={onFirst}>
                    one
                </GtkTextTag>
                <GtkTextTag name="a" onNotifyWeight={onLast}>
                    two
                </GtkTextTag>
            </>
        ));

        await act(() => {
            lookupTag(buffer, "a").weight = Pango.Weight.BOLD;
        });

        expect(onFirst).toHaveBeenCalledTimes(1);
        expect(onLast).toHaveBeenCalledTimes(1);
    });

    it("shares the tag between buffers with the same tag table", async () => {
        const table = new Gtk.TextTagTable();
        const refs = [createRef<Gtk.TextBuffer>(), createRef<Gtk.TextBuffer>()] as const;

        const buildViews = (isTagged: boolean[]) => (
            <GtkBox>
                {refs.map((ref, index) => (
                    <GtkTextView
                        key={String(index)}
                        buffer={
                            <GtkTextBuffer ref={ref} tagTable={table}>
                                {isTagged[index] === true ? <GtkTextTag name="a">text</GtkTextTag> : "text"}
                            </GtkTextBuffer>
                        }
                    />
                ))}
            </GtkBox>
        );

        const tagged = () => refs.map((ref) => ref.current && textTagged(ref.current, "a"));
        const { rerender } = await render(buildViews([true, true]));
        expect(tagged()).toEqual(["text", "text"]);
        await rerender(buildViews([false, true]));
        expect(tagged()).toEqual(["....", "text"]);
        await rerender(buildViews([false, false]));
        expect(tagged()).toEqual(["....", "...."]);
        expect(table.getSize()).toBe(0);
    });
});

describe("render - TextTagTable", () => {
    const buildTaggedBuffer = (tags: Omit<Token, "text">[]) => (
        <GtkTextView
            buffer={
                <GtkTextBuffer
                    defaultText="one two"
                    tagTable={
                        <GtkTextTagTable>
                            {tags.map((props) => (
                                <GtkTextTag key={props.name} {...props} />
                            ))}
                        </GtkTextTagTable>
                    }
                />
            }
        />
    );

    const applyToFirstWord = (buffer: Gtk.TextBuffer, name: string): void => {
        buffer.applyTagByName(name, buffer.getStartIter(), buffer.getIterAtOffset(3));
    };

    it("keeps tags on the text while their props change and others come and go", async () => {
        const { rerender } = await render(
            buildTaggedBuffer([{ name: "strong", weight: Pango.Weight.BOLD }, { name: "link" }]),
        );

        const buffer = getNoteView().getBuffer();
        applyToFirstWord(buffer, "strong");
        applyToFirstWord(buffer, "link");
        await rerender(buildTaggedBuffer([{ name: "code" }, { name: "strong", weight: Pango.Weight.HEAVY }]));
        expect(getNoteView().getBuffer()).toBe(buffer);
        expect(tagNamesByPriority(buffer)).toEqual(["code", "strong"]);
        expect(lookupTag(buffer, "strong").weight).toBe(Pango.Weight.HEAVY);
        expect(textTagged(buffer, "strong")).toBe("one....");
    });

    it("ranks tags in the order of their elements, below the ones the app adds", async () => {
        const { rerender } = await render(buildTaggedBuffer([{ name: "a" }, { name: "b" }, { name: "c" }]));
        const buffer = getNoteView().getBuffer();
        applyToFirstWord(buffer, "a");
        buffer.getTagTable().add(new Gtk.TextTag({ name: "search" }));
        await rerender(buildTaggedBuffer([{ name: "c" }, { name: "d" }, { name: "a" }, { name: "b" }]));
        expect(tagNamesByPriority(buffer)).toEqual(["c", "d", "a", "b", "search"]);
        await rerender(buildTaggedBuffer([{ name: "b" }, { name: "c" }, { name: "a" }]));
        expect(tagNamesByPriority(buffer)).toEqual(["b", "c", "a", "search"]);
        expect(textTagged(buffer, "a")).toBe("one....");
    });

    it("takes the name of a tag that a component after it removes", async () => {
        const Match = ({ weight }: { weight: Pango.Weight | null }) =>
            weight === null ? null : <GtkTextTag name="match" weight={weight} />;

        const view = (isStrong: boolean) => (
            <GtkTextView
                buffer={
                    <GtkTextBuffer
                        tagTable={
                            <GtkTextTagTable>
                                <Match weight={isStrong ? Pango.Weight.BOLD : null} />
                                <Match weight={isStrong ? null : Pango.Weight.LIGHT} />
                                <GtkTextTag name="link" />
                            </GtkTextTagTable>
                        }
                    />
                }
            />
        );

        const { rerender } = await render(view(false));
        await rerender(view(true));
        const buffer = getNoteView().getBuffer();
        expect(tagNamesByPriority(buffer)).toEqual(["match", "link"]);
        expect(lookupTag(buffer, "match").weight).toBe(Pango.Weight.BOLD);
    });

    it("ranks a tag added before the others below them, and above the syntax highlighting", async () => {
        const ref = createRef<GtkSource.Buffer>();
        const language = GtkSource.LanguageManager.getDefault().getLanguage("js");
        const styleScheme = GtkSource.StyleSchemeManager.getDefault().getScheme("Adwaita");

        const editor = (names: string[]) => (
            <GtkSourceView
                buffer={
                    <GtkSourceBuffer
                        ref={ref}
                        language={language}
                        styleScheme={styleScheme}
                        defaultText="// a"
                        tagTable={
                            <GtkTextTagTable>
                                {names.map((name) => (
                                    <GtkTextTag key={name} name={name} foreground="red" />
                                ))}
                            </GtkTextTagTable>
                        }
                    />
                }
            />
        );

        const getTagsAtStart = (names: string[]) => {
            const buffer = ref.current as GtkSource.Buffer;

            for (const name of names) {
                buffer.applyTagByName(name, buffer.getStartIter(), buffer.getEndIter());
            }

            buffer.ensureHighlight(...buffer.getBounds());

            return buffer.getStartIter().getTags();
        };

        const topNames = (names: string[]) =>
            getTagsAtStart(names)
                .slice(-names.length)
                .map((tag) => tag.name);

        const { rerender } = await render(editor([]));
        expect(getTagsAtStart([])).not.toEqual([]);
        await rerender(editor(["match"]));
        expect(topNames(["match"])).toEqual(["match"]);
        await rerender(editor(["line", "match"]));
        expect(topNames(["line", "match"])).toEqual(["line", "match"]);
        await rerender(editor(["match", "line"]));
        expect(topNames(["match", "line"])).toEqual(["match", "line"]);
    });

    it.each<[string, ReactElement]>([
        [
            "two tags of the table",
            <GtkTextBuffer
                key="table"
                tagTable={
                    <GtkTextTagTable>
                        <GtkTextTag name="a" />
                        <GtkTextTag name="a" />
                    </GtkTextTagTable>
                }
            />,
        ],
        [
            "a tag of the table and one around text",
            <GtkTextBuffer
                key="text"
                tagTable={
                    <GtkTextTagTable>
                        <GtkTextTag name="a" />
                    </GtkTextTagTable>
                }
            >
                <GtkTextTag name="a">one</GtkTextTag>
            </GtkTextBuffer>,
        ],
    ])("rejects %s with the same name", async (_case, buffer) => {
        await expect(render(<GtkTextView buffer={buffer} />)).rejects.toThrow();
    });
});

const NOTE_LINES = Array.from({ length: 60 }, (_line, index) => `line ${String(index)}`);

describe("render - TextView overlay", () => {
    it("shows each widget at its place over the text, which scrolls with it", async () => {
        await render(buildNote(["line 2", "line 40"])({ lines: NOTE_LINES }));
        await expectOverText(["line 2", "line 40"]);
        const view = getNoteView();
        const [, top] = originIn(view, screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "line 2" }));

        await act(() => {
            view.getVadjustment()?.setValue(100);
        });

        await expectOverText(["line 2", "line 40"]);
        expect(originIn(view, screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "line 2" }))[1]).toBe(top - 100);
    });

    it.each<[string, Note]>([
        ["lines are added above", { lines: ["first", "second", ...NOTE_LINES] }],
        ["text is added before it on its line", { lines: NOTE_LINES.map((line) => `- ${line}`) }],
        ["the margin of the view changes", { lines: NOTE_LINES, leftMargin: 30 }],
    ])("moves a widget with its text when %s", async (_, note) => {
        const { rerender } = await render(buildNote(["line 2"])({ lines: NOTE_LINES }));
        await expectOverText(["line 2"]);
        const before = getMarks().map((button) => originIn(getNoteView(), button));
        await rerender(buildNote(["line 2"])(note));
        await expectOverText(["line 2"]);
        expect(getMarks().map((button) => originIn(getNoteView(), button))).not.toEqual(before);
    });

    it("moves a widget with its text when the user types and when the text wraps at another width", async () => {
        const wrapped = `${"word ".repeat(30)}end`;

        const buildEditor = (width: number) => (
            <GtkBox>
                <GtkTextView
                    accessibleLabel="Editor"
                    wrapMode={Gtk.WrapMode.WORD}
                    widthRequest={width}
                    overlay={
                        <GtkTextViewOverlayChild position={(view) => locateText(view, "end")}>
                            <GtkButton label="end" />
                        </GtkTextViewOverlayChild>
                    }
                    buffer={<GtkTextBuffer defaultText={wrapped} />}
                />
            </GtkBox>
        );

        const { rerender } = await render(buildEditor(200));
        await expectOverText(["end"]);
        const view = getNoteView();
        const [narrow] = getMarks().map((button) => originIn(view, button));
        await rerender(buildEditor(500));
        await expectOverText(["end"]);
        expect(getMarks().map((button) => originIn(view, button))).not.toEqual([narrow]);

        await act(() => {
            view.getBuffer().placeCursor(view.getBuffer().getStartIter());
        });

        await userEvent.type(view, "a", { shouldFocus: false });
        await expectOverText(["end"]);
    });

    it("moves a widget when it is given another position", async () => {
        const buildAt = (x: number, y: number) => (
            <GtkTextView
                overlay={
                    <GtkTextViewOverlayChild position={() => ({ x, y })}>
                        <GtkButton label="over" />
                    </GtkTextViewOverlayChild>
                }
            />
        );

        const { rerender } = await render(buildAt(10, 20));
        const origin = () => originIn(getNoteView(), screen.getByRole(Gtk.AccessibleRole.BUTTON));

        await waitFor(() => {
            expect(origin()).toEqual([10, 20]);
        });

        await rerender(buildAt(35.5, 5));

        await waitFor(() => {
            expect(origin()).toEqual([35.5, 5]);
        });
    });

    it("shows a widget at its place in the first frame that draws it", async () => {
        const setRevealedRef = createRef<SetRevealed>();

        await render(
            <Reveal ref={setRevealedRef}>
                <GtkTextView
                    overlay={
                        <GtkTextViewOverlayChild position={() => ({ x: 30, y: 40 })}>
                            <GtkButton label="over" />
                        </GtkTextViewOverlayChild>
                    }
                />
            </Reveal>,
        );

        const box = screen.getByName("reveal");

        const origin = await new Promise((resolve) => {
            box.addTickCallback(() => {
                flushSync(() => setRevealedRef.current?.(true));

                box.getFrameClock()?.once("paint", () => {
                    resolve(getMarks().map((button) => originIn(getNoteView(), button)));
                });

                return false;
            });
        });

        expect(origin).toEqual([[30, 40]]);
    });

    it("adds, reorders and removes widgets", async () => {
        const labels = () => getMarks().map((button) => (button as Gtk.Button).getLabel());
        const { rerender } = await render(buildNote(["line 1", "line 3"])({ lines: NOTE_LINES }));
        expect(labels()).toEqual(["line 1", "line 3"]);

        for (const marks of [["line 3", "line 2", "line 1"], ["line 2"], [], ["line 4", "line 2"]]) {
            await rerender(buildNote(marks)({ lines: NOTE_LINES }));
            expect(labels()).toEqual(marks);
            await expectOverText(marks);
        }
    });

    it("shows a widget without a position at the start of the text", async () => {
        await render(<GtkTextView overlay={<GtkButton label="over" />} buffer={<GtkTextBuffer>text</GtkTextBuffer>} />);

        await waitFor(() => {
            expect(getMarks().map((button) => originIn(getNoteView(), button))).toEqual([[0, 0]]);
        });
    });

    it("needs no more room for a widget far from the start of the text", async () => {
        await render(
            <GtkTextView
                overlay={
                    <GtkTextViewOverlayChild position={() => ({ x: 5000, y: 5000 })}>
                        <GtkButton label="over" />
                    </GtkTextViewOverlayChild>
                }
            />,
        );

        const view = getNoteView();

        await waitFor(() => {
            expect(getMarks().map((button) => originIn(view, button))).toEqual([[5000, 5000]]);
        });

        expect(view.measure(Gtk.Orientation.HORIZONTAL, -1)[0]).toBeLessThan(5000);
        expect(view.measure(Gtk.Orientation.VERTICAL, -1)[0]).toBeLessThan(5000);
    });

    it("clicks a widget over the text", async () => {
        const onClicked = vi.fn();

        await render(
            <GtkTextView
                overlay={<GtkButton label="over" onClicked={onClicked} />}
                buffer={<GtkTextBuffer>text</GtkTextBuffer>}
            />,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "over" }));
        expect(onClicked).toHaveBeenCalledTimes(1);
    });

    it.each<[string, (view: Gtk.TextView) => void]>([
        [
            "scrolls",
            (view) => {
                const adjustment = view.getVadjustment();
                adjustment?.setValue(adjustment.getValue() + 20);
            },
        ],
        [
            "changes",
            (view) => {
                view.getBuffer().insert(view.getBuffer().getStartIter(), "line\n", -1);
            },
        ],
    ])("asks each widget for its place once in a frame while the text %s", async (_, change) => {
        const places = { a: vi.fn(() => ({ x: 0, y: 40 })), b: vi.fn(() => ({ x: 0, y: 400 })) };

        await render(
            <GtkScrolledWindow heightRequest={200}>
                <GtkTextView
                    overlay={Object.entries(places).map(([name, position]) => (
                        <GtkTextViewOverlayChild key={name} position={position}>
                            <GtkButton label={name} />
                        </GtkTextViewOverlayChild>
                    ))}
                    buffer={<GtkTextBuffer defaultText={NOTE_LINES.join("\n")} />}
                />
            </GtkScrolledWindow>,
        );

        const view = getNoteView();
        const calls: number[][] = [];

        const countCalls = () => {
            calls.push(Object.values(places).map((position) => position.mock.calls.length));
            vi.clearAllMocks();
        };

        const clock = view.getFrameClock();

        clock?.once("before-paint", () => {
            vi.clearAllMocks();
            clock.on("after-paint", countCalls);
        });

        await new Promise<void>((resolve) => {
            view.addTickCallback(() => {
                change(view);

                if (calls.length < 5) {
                    return true;
                }

                resolve();

                return false;
            });
        });

        clock?.off("after-paint", countCalls);
        expect(calls).toEqual(calls.map(() => [1, 1]));
    });

    it.runIf(future.v3UseGlitter)("leaves clicks and drops beside its widgets to the widgets in the text", async () => {
        const onClicked = vi.fn();
        const onDrop = vi.fn(() => true);

        const buildPlayer = (isPlaying: boolean) => (
            <GtkTextView
                heightRequest={200}
                overlay={
                    isPlaying && (
                        <GtkTextViewOverlayChild position={() => ({ x: 200, y: 100 })}>
                            <GtkLabel label="Playing" widthRequest={90} heightRequest={40} />
                        </GtkTextViewOverlayChild>
                    )
                }
                buffer={
                    <GtkTextBuffer>
                        <GtkTextChildAnchor>
                            <GtkButton
                                label="Play"
                                onClicked={onClicked}
                                controllers={
                                    <GtkDropTarget
                                        actions={Gdk.DragAction.COPY}
                                        types={[GObject.TYPE_STRING]}
                                        onDrop={onDrop}
                                    />
                                }
                            />
                        </GtkTextChildAnchor>
                    </GtkTextBuffer>
                }
            />
        );

        const { rerender } = await render(buildPlayer(false));
        await rerender(buildPlayer(true));
        const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Play" });

        await waitFor(() => {
            expect(originIn(getNoteView(), screen.getByText("Playing"))).toEqual([200, 100]);
        });

        await pressPointer(button, { x: 10, y: 10 });

        await waitFor(() => {
            expect(onClicked).toHaveBeenCalledTimes(1);
        });

        await userEvent.drop(button, "song");
        expect(onDrop).toHaveBeenCalledTimes(1);
    });
});

describe("text lengths", () => {
    const bufferText = (buffer: Gtk.TextBuffer): string =>
        buffer.getText(buffer.getStartIter(), buffer.getEndIter(), true);

    it("inserts as many bytes as the length gives and refuses a length longer than the text", () => {
        const buffer = new Gtk.TextBuffer();
        buffer.setText("héllo", 3);
        expect(bufferText(buffer)).toBe("hé");
        buffer.setText("héllo", -1);
        expect(bufferText(buffer)).toBe("héllo");
        expect(() => buffer.setText("ab", 3)).toThrow(RangeError);
        expect(() => buffer.insertAtCursor("ab", 64)).toThrow(RangeError);
        expect(bufferText(buffer)).toBe("héllo");
    });

    it("refuses an emitted insertion whose length is longer than its text", () => {
        const buffer = new Gtk.TextBuffer();
        expect(() => buffer.emit("insert-text", buffer.getEndIter(), "ab", 64)).toThrow(RangeError);
        buffer.emit("insert-text", buffer.getEndIter(), "ab", -1);
        buffer.emit("insert-text", buffer.getEndIter(), "cd", 1);
        expect(bufferText(buffer)).toBe("abc");
    });

    it("counts an entry buffer's initial text in characters", () => {
        expect(Gtk.EntryBuffer.new("héllo", 2).getText()).toBe("hé");
        expect(Gtk.EntryBuffer.new("hé", -1).getText()).toBe("hé");
        expect(() => Gtk.EntryBuffer.new("hé", 3)).toThrow(RangeError);
    });

    it("passes insert-text handlers only the text GTK inserts", () => {
        const buffer = new Gtk.TextBuffer();
        const editable = new Gtk.Text();
        const inserted: string[] = [];

        buffer.connect("insert-text", (_location, text) => {
            inserted.push(text);
        });

        editable.connect("insert-text", (text) => {
            inserted.push(text);
        });

        buffer.insert(buffer.getEndIter(), "abcdef", 3);
        buffer.insertAtCursor("héllo", 3);
        editable.insertText("ghijkl", 2, 0);
        expect(inserted).toEqual(["abc", "hé", "gh"]);
        expect(bufferText(buffer)).toBe("abché");
        expect(editable.getText()).toBe("gh");
    });

    it("passes an overridden insert_text of an entry buffer only the characters GTK inserts", () => {
        const inserted: string[] = [];

        const RecordingBuffer = registerClass(
            class extends Gtk.EntryBuffer {
                protected override vfuncInsertText(position: number, chars: string, nChars: number): number {
                    inserted.push(chars);

                    return super.vfuncInsertText(position, chars, nChars);
                }
            },
            { typeName: "GtkxRecordingEntryBuffer" },
        );

        const buffer = new RecordingBuffer();
        buffer.insertText(0, "héllo", 2);
        expect(inserted).toEqual(["hé"]);
        expect(buffer.getText()).toBe("hé");
    });
});

describe("render - TextView - pointer selection", () => {
    it("selects the line an extend-selection handler sets on a double click of a real pointer", async () => {
        await render(
            <GtkTextView
                accessibleLabel="Notes"
                vexpand
                buffer={<GtkTextBuffer>{"first line\nalpha bravo charlie\nthird line"}</GtkTextBuffer>}
                onExtendSelection={(_granularity, location, start, end) => {
                    start.assign(location);
                    start.setLineOffset(0);
                    end.assign(location);
                    end.forwardToLineEnd();

                    return true;
                }}
            />,
        );

        const view = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Notes", as: Gtk.TextView });
        const buffer = view.getBuffer();
        const word = view.getIterLocation(buffer.getIterAtOffset(17));

        const [x, y] = view.bufferToWindowCoords(
            Gtk.TextWindowType.WIDGET,
            word.x + 4,
            word.y + Math.trunc(word.height / 2),
        );

        await pressPointer(view, { x, y }, 2);

        await waitFor(() => {
            const [hasSelection, start, end] = buffer.getSelectionBounds();
            expect([hasSelection, start.getOffset(), end.getOffset()]).toEqual([true, 11, 30]);
        });
    });
});

describe.runIf(future.v3UseGlitter)("the accessible text of a TextView", () => {
    it("has one character for each widget in the text and leaves hidden text out", async () => {
        const ref = createRef<Gtk.TextView>();

        await render(
            <GtkTextView
                ref={ref}
                buffer={
                    <GtkTextBuffer>
                        Read the{" "}
                        <GtkTextChildAnchor>
                            <GtkButton label="Book" />
                        </GtkTextChildAnchor>
                        <GtkTextTag invisible>hidden </GtkTextTag>
                        now
                    </GtkTextBuffer>
                }
            />,
        );

        const buffer = getTextBuffer(ref);
        await act(() => buffer.placeCursor(buffer.getEndIter()));
        expect(ref.current).toHaveTextContent("Read the \uFFFCnow");
        expect(ref.current?.vfuncGetCaretPosition()).toBe("Read the \uFFFCnow".length);
    });
});
