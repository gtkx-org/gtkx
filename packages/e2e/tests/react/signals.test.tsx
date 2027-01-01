import type { ComponentProps, ReactNode, Ref } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import { ParamFlags, paramSpecInt } from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import * as GtkSource from "@gtkx/gi/gtksource";
import { AdwSpinRow, AdwTabPage, AdwTabView, AdwToggle, AdwToggleGroup } from "@gtkx/jsx/adw";
import {
    GtkAdjustment,
    GtkBox,
    GtkButton,
    GtkCheckButton,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkEntry,
    GtkEntryBuffer,
    GtkEventControllerFocus,
    GtkGestureDrag,
    GtkGLArea,
    GtkLabel,
    GtkListView,
    GtkNoSelection,
    GtkNotebook,
    GtkNotebookPage,
    GtkOverlay,
    GtkShortcut,
    GtkShortcutController,
    GtkSignalListItemFactory,
    GtkSpinButton,
    GtkStack,
    GtkStackPage,
    GtkStringList,
    GtkSwitch,
    GtkText,
    GtkTextBuffer,
    GtkTextView,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { GtkSourceView } from "@gtkx/jsx/gtksource";
import { createElementComponent, createPortal, rootElement } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { t } from "@gtkx/runtime/internal";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, useLayoutEffect, useRef, useState } from "react";
import { describe, expect, it } from "vitest";
import { recordCalls } from "../helpers/record-calls.js";

type SnippetView = {
    view: GtkSource.View;
    buffer: GtkSource.Buffer;
    snippet: GtkSource.Snippet;
    location: Gtk.TextIter;
};

type DewPointProps = {
    "dew-point"?: number;
    onNotify?: (pspec: GObject.ParamSpec, self: GObject.Object) => void;
    onNotifyDewPoint?: (value: number | null, self: GObject.Object) => void;
};

type BeaconProps = {
    ref?: Ref<InstanceType<typeof BeaconLabel>>;
    label?: string;
    onFlipped?: () => void;
    onDataChanged?: (payload: string, self: InstanceType<typeof BeaconLabel>) => void;
    onActivateLink?: (uri: string) => boolean;
};

type Level2Props = {
    ref?: Ref<Level2Label | null>;
    level2Depth?: number;
    onNotifyLevel2Depth?: () => void;
};

type EntryProbeProps = {
    text: string;
    onNotifyText?: ComponentProps<typeof GtkEntry>["onNotifyText"];
    onNotifyBufferText?: ComponentProps<typeof GtkEntryBuffer>["onNotifyText"];
    onNotifyLength?: ComponentProps<typeof GtkEntryBuffer>["onNotifyLength"];
};

type SpinProbeProps = {
    value: number;
    hasAdjustment?: boolean;
    onNotifyValue?: ComponentProps<typeof GtkSpinButton>["onNotifyValue"];
    onNotifyText?: ComponentProps<typeof GtkSpinButton>["onNotifyText"];
};

type ToggleProbeProps = {
    activeName: string;
    onNotifyActive?: ComponentProps<typeof AdwToggleGroup>["onNotifyActive"];
    onNotifyActiveName?: ComponentProps<typeof AdwToggleGroup>["onNotifyActiveName"];
};

type BufferProbeProps = {
    text: string;
    onNotify?: ComponentProps<typeof GtkTextBuffer>["onNotify"];
    onNotifyText?: ComponentProps<typeof GtkTextBuffer>["onNotifyText"];
    onNotifyCursorPosition?: ComponentProps<typeof GtkTextBuffer>["onNotifyCursorPosition"];
};

type TabsProbeProps = {
    titles: string[];
    viewRef?: Ref<Adw.TabView>;
    onNotifySelectedPage?: ComponentProps<typeof AdwTabView>["onNotifySelectedPage"];
};

type StackProbeProps = {
    names: string[];
    visibleChildName?: string;
    onNotifyVisibleChildName?: ComponentProps<typeof GtkStack>["onNotifyVisibleChildName"];
};

type ProbeProps = {
    tree: Gtk.TreeListModel;
    log: string[];
    isArmed: boolean;
};

const FALSE = 0;
const INPUT_ERROR = -1;
const ROOT_NAMES = ["first", "second"];
const DewPointProbe = createElementComponent<DewPointProps>("GtkxDewPointLabel");

const BeaconLabel = registerClass(class Beacon extends Gtk.Label {}, {
    typeName: "GtkxBeaconLabel",
    signals: {
        flipped: {},
        "data-changed": { paramTypes: [GObject.TYPE_STRING] },
        "level-2-changed": { paramTypes: [GObject.TYPE_STRING] },
    },
});

const BeaconProbe = createElementComponent<BeaconProps>("GtkxBeaconLabel");
const Level2Probe = createElementComponent<Level2Props>("GtkxLevel2Label");

const renderSpinButton = async (onInput?: ComponentProps<typeof GtkSpinButton>["onInput"]): Promise<Gtk.SpinButton> => {
    const spinRef = createRef<Gtk.SpinButton>();

    await render(
        <GtkSpinButton
            ref={spinRef}
            adjustment={<GtkAdjustment value={0} lower={0} upper={1000} stepIncrement={1} pageIncrement={10} />}
            onInput={onInput}
        />,
    );

    return spinRef.current as Gtk.SpinButton;
};

const setTextAndUpdate = async (spin: Gtk.SpinButton, text: string): Promise<void> => {
    await userEvent.clear(spin);
    await userEvent.type(spin, text);

    await act(() => {
        spin.update();
    });
};

const renderText = async (): Promise<Gtk.Text> => {
    const textRef = createRef<Gtk.Text>();
    await render(<GtkText ref={textRef} accessibleRole={Gtk.AccessibleRole.TEXT_BOX} />);

    return textRef.current as Gtk.Text;
};

const renderOverlayWithChild = async (mainLabel: string): Promise<Gtk.Overlay> => {
    const overlayRef = createRef<Gtk.Overlay>();

    await render(
        <GtkOverlay
            ref={overlayRef}
            widthRequest={200}
            heightRequest={200}
            overlay={<GtkBox name="overlay-child" widthRequest={40} heightRequest={20} />}
        >
            <GtkLabel>{mainLabel}</GtkLabel>
        </GtkOverlay>,
    );

    return overlayRef.current as Gtk.Overlay;
};

const renderSnippetView = async (spec: string, initialText?: string): Promise<SnippetView> => {
    const viewRef = createRef<GtkSource.View>();
    await render(<GtkSourceView ref={viewRef} />);
    const view = viewRef.current as GtkSource.View;
    const buffer = view.getBuffer() as GtkSource.Buffer;

    if (initialText !== undefined) {
        buffer.setText(initialText, -1);
    }

    const snippet = GtkSource.Snippet.new(null, null);
    const chunk = GtkSource.SnippetChunk.new();
    chunk.setSpec(spec);
    snippet.addChunk(chunk);
    const location = buffer.getStartIter();
    expect(location.getOffset()).toBe(0);

    return { view, buffer, snippet, location };
};

const childModelFor = (item: GObject.Object): Gtk.StringList | null => {
    const name = item instanceof Gtk.StringObject ? item.getString() : null;

    return name !== null && ROOT_NAMES.includes(name) ? Gtk.StringList.new([`${name}-child`]) : null;
};

const newSiblingTree = (): Gtk.TreeListModel =>
    Gtk.TreeListModel.new(Gtk.StringList.new(ROOT_NAMES), false, false, childModelFor);

const expandLastRoot = (tree: Gtk.TreeListModel): void => {
    for (let position = tree.getNItems() - 1; position >= 0; position -= 1) {
        const row = tree.getRow(position);

        if (row !== null && row.getDepth() === 0) {
            row.setExpanded(true);

            return;
        }
    }
};

const Probe = ({ tree, log, isArmed }: ProbeProps) => {
    const [report, setReport] = useState<object | null>(null);

    useLayoutEffect(() => {
        if (report === null) {
            return;
        }

        log.push("commit");
        expandLastRoot(tree);
    }, [tree, log, report]);

    const handleItemsChanged = (position: number): void => {
        log.push(`items-changed(${String(position)})`);
        setReport({});
    };

    const selection = <GtkNoSelection model={tree} onItemsChanged={isArmed ? handleItemsChanged : undefined} />;

    return <GtkListView model={selection} />;
};

const BufferProbe = (props: BufferProbeProps) => <GtkTextView buffer={<GtkTextBuffer {...props} />} />;

const EntryProbe = ({ text, onNotifyText, onNotifyBufferText, onNotifyLength }: EntryProbeProps) => (
    <GtkEntry
        text={text}
        onNotifyText={onNotifyText}
        buffer={<GtkEntryBuffer onNotifyText={onNotifyBufferText} onNotifyLength={onNotifyLength} />}
    />
);

const SpinProbe = ({ value, hasAdjustment = true, onNotifyValue, onNotifyText }: SpinProbeProps) => (
    <GtkSpinButton
        onNotifyValue={onNotifyValue}
        onNotifyText={onNotifyText}
        adjustment={hasAdjustment ? <GtkAdjustment value={value} lower={0} upper={100} /> : undefined}
    />
);

const TabsProbe = ({ titles, viewRef, onNotifySelectedPage }: TabsProbeProps) => (
    <AdwTabView ref={viewRef} onNotifySelectedPage={onNotifySelectedPage}>
        {titles.map((title) => (
            <AdwTabPage key={title} title={title}>
                <GtkLabel>{title}</GtkLabel>
            </AdwTabPage>
        ))}
    </AdwTabView>
);

const StackProbe = ({ names, visibleChildName, onNotifyVisibleChildName }: StackProbeProps) => (
    <GtkStack visibleChildName={visibleChildName} onNotifyVisibleChildName={onNotifyVisibleChildName}>
        {names.map((name) => (
            <GtkStackPage key={name} name={name}>
                <GtkLabel>{name}</GtkLabel>
            </GtkStackPage>
        ))}
    </GtkStack>
);

const pageTitles = (calls: [Adw.TabPage | null, Adw.TabView][]): (string | null)[] =>
    calls.map(([page]) => page?.getTitle() ?? null);

const ToggleProbe = ({ activeName, onNotifyActive, onNotifyActiveName }: ToggleProbeProps) => (
    <AdwToggleGroup activeName={activeName} onNotifyActive={onNotifyActive} onNotifyActiveName={onNotifyActiveName}>
        <AdwToggle name="one" label="one" />
        <AdwToggle name="two" label="two" />
    </AdwToggleGroup>
);

const TabbedPages = ({ children }: { children: ReactNode }) => (
    <AdwTabView>
        <AdwTabPage title="First">
            <GtkButton label="First" />
        </AdwTabPage>
        {children !== null && (
            <AdwTabPage title="Second" selected>
                {children}
            </AdwTabPage>
        )}
    </AdwTabView>
);

const NotebookPages = ({ children }: { children: ReactNode }) => (
    <GtkNotebook page={children === null ? 0 : 1}>
        <GtkNotebookPage tabLabel="First">
            <GtkLabel label="First" />
        </GtkNotebookPage>
        {children !== null && <GtkNotebookPage tabLabel="Second">{children}</GtkNotebookPage>}
    </GtkNotebook>
);

const getRowText = (row: GObject.Object): string | null => {
    const item = row instanceof Gtk.ColumnViewRow ? row.getItem() : null;

    return item instanceof Gtk.StringObject ? item.getString() : null;
};

const PortalHost = ({ isActive, onToggled }: { isActive: boolean; onToggled: () => void }) => {
    const [target, setTarget] = useState<Gtk.Box | null>(null);

    return (
        <>
            <GtkBox ref={setTarget} />
            {target && createPortal(<GtkCheckButton active={isActive} onToggled={onToggled} />, target)}
        </>
    );
};

class DewPointLabel extends Gtk.Label {
    declare dewPoint: number;
}

class Level2Label extends Gtk.Label {
    declare level2Depth: number;
}

registerClass(DewPointLabel, {
    typeName: "GtkxDewPointLabel",
    properties: { "dew-point": paramSpecInt("dew-point", null, null, 0, 100, 0, ParamFlags.READWRITE) },
});

registerClass(Level2Label, {
    typeName: "GtkxLevel2Label",
    properties: { level2Depth: paramSpecInt("level-2-depth", null, null, 0, 100, 0, ParamFlags.READWRITE) },
});

describe("signal out-parameters - GtkSpinButton::input (pure out)", () => {
    it("writes the handler's tuple out-value back through the new_value pointer", async () => {
        const spin = await renderSpinButton((spinButton) => {
            const digits = spinButton.getText().replaceAll(/\D/g, "");

            return digits === "" ? [INPUT_ERROR, 0] : [1, Number(digits)];
        });

        await setTextAndUpdate(spin, "value: 042");
        await screen.findByRole(Gtk.AccessibleRole.SPIN_BUTTON, { value: { now: 42 } });
        expect(spin).toHaveObjectProperty("value", 42);
    });

    it("falls back to GTK's default parsing when the handler returns the not-handled primary", async () => {
        const spin = await renderSpinButton(() => [FALSE, 0]);
        await setTextAndUpdate(spin, "55");
        await screen.findByRole(Gtk.AccessibleRole.SPIN_BUTTON, { value: { now: 55 } });
        expect(spin).toHaveObjectProperty("value", 55);
    });

    it("round-trips the tuple out-value through a direct FFI connect", async () => {
        const spin = await renderSpinButton();
        spin.connect("input", () => [1, 256]);
        await setTextAndUpdate(spin, "anything");
        await screen.findByRole(Gtk.AccessibleRole.SPIN_BUTTON, { value: { now: 256 } });
        expect(spin).toHaveObjectProperty("value", 256);
    });
});

describe("signal inout-parameters - GtkEditable::insert-text", () => {
    it("allows JSX observers to leave the insertion position unchanged", async () => {
        const entryRef = createRef<Gtk.Entry>();
        const received: unknown[][] = [];

        await render(
            <GtkEntry
                ref={entryRef}
                onInsertText={(...args) => {
                    received.push(args);
                }}
            />,
        );

        const entry = entryRef.current;

        if (entry === null) {
            throw new Error("Entry was not mounted");
        }

        await act(() => entry.setText("hello"));
        expect(entry).toHaveDisplayValue("hello");
        await act(() => entry.insertText("!", 1, 2));
        expect(received.at(-1)).toEqual(["!", 1, 2, entry]);
        expect(entry).toHaveDisplayValue("he!llo");
    });

    it("seeds the handler with the incoming position read from the inout pointer", async () => {
        const text = await renderText();
        const seenPositions: number[] = [];

        text.connect("insert-text", (_text: string, _length: number, position: number) => {
            seenPositions.push(position);

            return position;
        });

        await act(() => text.insertText("abc", 3, 0));
        expect(seenPositions[0]).toBe(0);
        expect(text).toHaveDisplayValue("abc");
    });

    it("writes the handler's returned position back so the default insertion honors it", async () => {
        const text = await renderText();
        await act(() => text.insertText("XXXX", 4, 0));
        text.connect("insert-text", () => 1);
        await act(() => text.insertText("Y", 1, 4));
        expect(text).toHaveDisplayValue("XYXXX");
    });
});

describe("signal arguments - GtkEditable::delete-text", () => {
    it("passes deletion positions before the JSX emitter instance", async () => {
        const entryRef = createRef<Gtk.Entry>();
        const received: unknown[][] = [];

        await render(
            <GtkEntry
                ref={entryRef}
                text="hello"
                onDeleteText={(...args) => {
                    received.push(args);
                }}
            />,
        );

        const entry = entryRef.current;

        if (entry === null) {
            throw new Error("Entry was not mounted");
        }

        await act(() => entry.deleteText(1, 4));
        expect(received).toEqual([[1, 4, entry]]);
        expect(entry).toHaveDisplayValue("ho");
    });
});

describe("signal out-parameters - GtkOverlay::get-child-position (caller-allocated out)", () => {
    it("writes a handler's returned GdkRectangle tuple back through the caller-allocated boxed", async () => {
        const overlay = await renderOverlayWithChild("Main Content");
        const child = screen.getByName("overlay-child");
        const childPositions = recordCalls<[Gtk.Widget, Gdk.Rectangle]>();

        const hasChildPosition = (widget: Gtk.Widget, allocation: Gdk.Rectangle): boolean => {
            childPositions(widget, allocation);
            expect(allocation).toBeInstanceOf(Gdk.Rectangle);
            allocation.x = 11;
            allocation.y = 22;
            allocation.width = 33;
            allocation.height = 44;

            return true;
        };

        overlay.connect("get-child-position", hasChildPosition);
        const [handled, allocation] = overlay.emit("get-child-position", child);
        expect(childPositions.calls.length).toBeGreaterThan(0);
        expect(handled).toBe(true);
        expect([allocation.x, allocation.y, allocation.width, allocation.height]).toEqual([11, 22, 33, 44]);
    });
});

describe("handler props - results computed on demand", () => {
    const formatSize = (spin: Gtk.SpinButton | Adw.SpinRow, unit: string): boolean => {
        spin.setText(`${spin.getValue()} ${unit}`);

        return true;
    };

    const sizeAdjustment = () => <GtkAdjustment lower={0} upper={100} stepIncrement={1} value={5} />;

    const formattedSpins = [
        [
            "GtkSpinButton",
            (unit: string) => (
                <GtkSpinButton name="size" adjustment={sizeAdjustment()} onOutput={(spin) => formatSize(spin, unit)} />
            ),
        ],
        [
            "AdwSpinRow",
            (unit: string) => (
                <AdwSpinRow name="size" adjustment={sizeAdjustment()} onOutput={(row) => formatSize(row, unit)} />
            ),
        ],
    ] as const;

    it("places overlay children with a replaced onGetChildPosition", async () => {
        const overlay = (x: number) => (
            <GtkOverlay
                widthRequest={400}
                heightRequest={300}
                overlay={<GtkBox name="marker" />}
                onGetChildPosition={(_, allocation) => {
                    allocation.x = x;
                    allocation.y = 50;
                    allocation.width = 80;
                    allocation.height = 20;

                    return true;
                }}
            >
                <GtkLabel label="Map" />
            </GtkOverlay>
        );

        const { rerender } = await render(overlay(100));
        const marker = screen.getByName("marker");
        const left = () => marker.getBounds()[1];

        await waitFor(() => {
            expect(left()).toBe(100);
        });

        await rerender(overlay(200));

        await waitFor(() => {
            expect(left()).toBe(200);
        });
    });

    it.each(formattedSpins)("formats a %s's value with a replaced onOutput", async (_, spinFor) => {
        const Size = () => {
            const [unit, setUnit] = useState("px");

            return (
                <GtkBox>
                    <GtkButton label="Points" onClicked={() => setUnit("pt")} />
                    {spinFor(unit)}
                </GtkBox>
            );
        };

        await render(<Size />);
        const spin = screen.getByName("size");
        expect(spin).toHaveObjectProperty("text", "5 px");
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Points" }));
        expect(spin).toHaveObjectProperty("text", "5 pt");
    });

    it("keeps the text the user is typing into a spin button when onOutput is replaced", async () => {
        const [, spinFor] = formattedSpins[0];
        const { rerender } = await render(spinFor("px"));
        const spin = screen.getByName("size");
        await userEvent.clear(spin);
        await userEvent.type(spin, "7");
        await rerender(spinFor("pt"));
        expect(spin).toHaveObjectProperty("text", "7");
    });
});

describe("handler props - signals a commit's writes emit", () => {
    it.each([
        ["the render's new handler", "first", "second", ["second"]],
        ["a handler the render adds", null, "second", ["second"]],
        ["no handler the render removes", "first", null, []],
    ])("runs %s for the hide that writing visible emits", async (_, before, after, expected) => {
        const calls: string[] = [];

        const label = (visible: boolean, handler: string | null) => (
            <GtkLabel
                label="Status"
                visible={visible}
                onHide={
                    handler === null
                        ? undefined
                        : () => {
                              calls.push(handler);
                          }
                }
            />
        );

        const { rerender } = await render(label(true, before));
        await rerender(label(false, after));
        expect(calls).toEqual(expected);
    });
});

describe("signal arguments - a touch's event sequence", () => {
    const sequenceAt = t.fn("libgobject-2.0.so.0", "g_boxed_copy", () => ({
        args: [{ type: t.gtype }, { type: t.biguint64 }],
        returns: t.boxed("GdkEventSequence", {
            ownership: "full",
            sharedLibrary: "libgtk-4.so.1",
            getTypeFnName: "gdk_event_sequence_get_type",
            fallbackClass: () => Gdk.EventSequence,
        }),
    }));

    const renderDrag = async () => {
        const gesture = createRef<Gtk.GestureDrag>();
        const sequences: (Gdk.EventSequence | null)[] = [];

        await render(
            <GtkLabel
                label="Canvas"
                controllers={<GtkGestureDrag ref={gesture} onBegin={(sequence) => sequences.push(sequence)} />}
            />,
        );

        const emit = (address: bigint) => {
            gesture.current?.emit("begin", sequenceAt(Gdk.EventSequence, address) as Gdk.EventSequence);

            return sequences.at(-1);
        };

        return { gesture, emit };
    };

    it("can be used after the handler returns", async () => {
        const { gesture, emit } = await renderDrag();
        const sequence = emit(0x122n);

        expect(gesture.current?.getSequenceState(sequence as Gdk.EventSequence)).toBe(Gtk.EventSequenceState.NONE);
        expect(gesture.current?.setSequenceState(sequence as Gdk.EventSequence, Gtk.EventSequenceState.CLAIMED)).toBe(
            false,
        );
    });

    it("is the same object for every event of the touch", async () => {
        const { emit } = await renderDrag();
        const first = emit(0x122n);
        const strokes = new Map([[first, "first"]]);

        expect(strokes.get(emit(0x122n))).toBe("first");
        expect(strokes.get(emit(0x123n))).toBeUndefined();
        expect(emit(0x122n)).toBe(first);
    });
});

describe("signal emit() - reads out-values and return back", () => {
    it("returns the [return, out] tuple when emitting a pure-out signal", async () => {
        const spin = await renderSpinButton();
        spin.connect("input", () => [1, 256]);
        expect(spin.emit("input")).toEqual([1, 256]);
    });

    it("returns the non-void return value when emitting a signal with no out-parameters", async () => {
        const spin = await renderSpinButton();
        spin.connect("output", () => true);
        expect(spin.emit("output")).toBe(true);
    });
});

describe("signal emit() - caller-allocated out-parameter", () => {
    it("allocates the out-parameter so the default handler fills it through the returned wrapper", async () => {
        const overlay = await renderOverlayWithChild("Main");

        await waitFor(() => {
            expect(overlay.getWidth()).toBeGreaterThan(0);
        });

        const child = screen.getByName("overlay-child");
        const [handled, allocation] = overlay.emit("get-child-position", child);
        expect(handled).toBe(true);
        expect(allocation.width).toBe(overlay.getWidth());
        expect(allocation.height).toBe(overlay.getHeight());
    });
});

describe("signal emit() - boxed inout-parameter (GtkSource.View::push-snippet)", () => {
    it("advances the caller's TextIter in place through the shared boxed inout", async () => {
        const { view, buffer, snippet, location } = await renderSnippetView("abc");
        view.emit("push-snippet", snippet, location);
        globalThis.gc?.();
        expect(buffer.getText(buffer.getStartIter(), buffer.getEndIter(), false)).toBe("abc");
        expect(location.getOffset()).toBe(3);
    });

    it("honors a connected handler's in-place advance of the inout TextIter", async () => {
        const { view, buffer, snippet, location } = await renderSnippetView("X", "hello");

        view.connect("push-snippet", (_snippet: GtkSource.Snippet, iter: Gtk.TextIter) => {
            iter.forwardChars(5);
        });

        view.emit("push-snippet", snippet, location);
        globalThis.gc?.();
        expect(buffer.getText(buffer.getStartIter(), buffer.getEndIter(), false)).toBe("helloX");
    });

    it("writes a handler's returned GtkTextIter back through the caller-allocated boxed (opaque payload)", async () => {
        const { view, buffer, snippet, location } = await renderSnippetView("X", "hello");

        view.connect("push-snippet", () => {
            const advanced = buffer.getStartIter();
            advanced.forwardChars(5);

            return advanced;
        });

        view.emit("push-snippet", snippet, location);
        globalThis.gc?.();
        expect(buffer.getText(buffer.getStartIter(), buffer.getEndIter(), false)).toBe("helloX");
    });
});

describe("signal emit() - boxed arguments the signal passes by reference", () => {
    it("moves the caller's iterators through the default handler and through a connected handler", async () => {
        await render(<GtkTextView accessibleLabel="Notes" />);
        const view = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Notes", as: Gtk.TextView });
        const buffer = view.getBuffer();
        buffer.setText("alpha bravo charlie", -1);
        const at = (offset: number) => buffer.getIterAtOffset(offset);
        const offsets = (start: Gtk.TextIter, end: Gtk.TextIter) => [start.getOffset(), end.getOffset()];
        const [start, end] = [at(8), at(8)];
        view.emit("extend-selection", Gtk.TextExtendSelection.WORD, at(8), start, end);
        expect(offsets(start, end)).toEqual([6, 11]);

        view.connect("extend-selection", (_granularity, _location, handlerStart, handlerEnd) => {
            handlerStart.setOffset(0);
            handlerEnd.setOffset(5);

            return true;
        });

        const [start2, end2] = [at(8), at(8)];
        view.emit("extend-selection", Gtk.TextExtendSelection.WORD, at(8), start2, end2);
        expect(offsets(start2, end2)).toEqual([0, 5]);
    });

    it("passes a handler's iterators on to an emission the handler starts", async () => {
        await render(<GtkTextView accessibleLabel="Notes" />);
        const view = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Notes", as: Gtk.TextView });
        const buffer = view.getBuffer();
        buffer.setText("alpha bravo charlie\ndelta", -1);

        view.connect(
            "extend-selection",
            (granularity, location, start, end) =>
                granularity === Gtk.TextExtendSelection.WORD &&
                view.emit("extend-selection", Gtk.TextExtendSelection.LINE, location, start, end),
        );

        const [start, end] = [buffer.getIterAtOffset(8), buffer.getIterAtOffset(8)];

        expect(view.emit("extend-selection", Gtk.TextExtendSelection.WORD, buffer.getIterAtOffset(8), start, end)).toBe(
            true,
        );

        expect([start.getOffset(), end.getOffset()]).toEqual([0, 19]);
    });

    it("leaves the caller's location after the text the default insert-text handler inserts", () => {
        const buffer = new Gtk.TextBuffer();
        buffer.setText("alpha", -1);
        const location = buffer.getEndIter();
        buffer.emit("insert-text", location, " bravo", 6);
        expect(buffer.getText(buffer.getStartIter(), buffer.getEndIter(), false)).toBe("alpha bravo");
        expect(location.getOffset()).toBe(11);
    });
});

describe("signal connect()/emit() - notify::<property> detailed signal", () => {
    it("fires a notify::<property> handler only when that property changes", async () => {
        const labelRef = createRef<Gtk.Label>();

        await render(
            <GtkLabel ref={labelRef} xalign={0}>
                initial
            </GtkLabel>,
        );

        const label = labelRef.current as Gtk.Label;
        const onLabelNotify = recordCalls();
        label.connect("notify::label", onLabelNotify);
        label.setLabel("changed");

        await waitFor(() => {
            expect(onLabelNotify.calls).toHaveLength(1);
        });

        onLabelNotify.calls.length = 0;
        label.setXalign(1);
        expect(onLabelNotify.calls).toEqual([]);
    });

    it("routes a typed emit('notify::<property>', pspec) to the detailed handler", async () => {
        const labelRef = createRef<Gtk.Label>();
        await render(<GtkLabel ref={labelRef}>initial</GtkLabel>);
        const label = labelRef.current as Gtk.Label;
        let capturedPspec: GObject.ParamSpec | undefined;

        label.connect("notify::label", (pspec) => {
            capturedPspec = pspec;
        });

        label.setLabel("changed");

        await waitFor(() => {
            expect(capturedPspec?.getName()).toBe("label");
        });

        const pspec = capturedPspec;

        if (pspec === undefined) {
            throw new Error("expected the notify handler to capture a ParamSpec");
        }

        const onLabelEmit = recordCalls();
        const onOtherEmit = recordCalls();
        label.connect("notify::label", onLabelEmit);
        label.connect("notify::xalign", onOtherEmit);
        label.emit("notify::label", pspec);
        expect(onLabelEmit.calls).toHaveLength(1);
        expect(onOtherEmit.calls).toEqual([]);
    });
});

describe("reentrant signal commits", () => {
    it("commits a handler's update only after the emitting model's items-changed unwinds", async () => {
        const tree = newSiblingTree();
        const log: string[] = [];
        const { rerender } = await render(<Probe tree={tree} log={log} isArmed={false} />);
        await rerender(<Probe tree={tree} log={log} isArmed />);

        await act(() => {
            tree.getRow(0)?.setExpanded(true);
            log.push("unwound");
        });

        await waitFor(() => {
            expect(tree.getNItems()).toBe(4);
        });

        expect(log).toEqual(["items-changed(1)", "unwound", "commit", "items-changed(3)", "commit"]);
        expect(tree.getRow(0)?.getExpanded()).toBe(true);
        expect(tree.getRow(2)?.getExpanded()).toBe(true);
    });
});

describe("user event signals", () => {
    it("suppresses onChanged while a commit writes text, then delivers user edits", async () => {
        const handleChanged = recordCalls();
        const { rerender } = await render(<GtkEntry text="first" onChanged={handleChanged} />);
        await rerender(<GtkEntry text="second" onChanged={handleChanged} />);
        expect(handleChanged.calls).toEqual([]);
        const entry = await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX);
        await userEvent.type(entry, "!");

        await waitFor(() => {
            expect(handleChanged.calls.length).toBeGreaterThan(0);
        });
    });

    it("suppresses the notify of the property a commit writes, then delivers user changes", async () => {
        const handleNotifyActive = recordCalls<[boolean | null, Gtk.Switch]>();
        const { rerender } = await render(<GtkSwitch active={false} onNotifyActive={handleNotifyActive} />);
        await rerender(<GtkSwitch active onNotifyActive={handleNotifyActive} />);
        expect(handleNotifyActive.calls).toEqual([]);
        const switchWidget = await screen.findByRole(Gtk.AccessibleRole.SWITCH);
        await userEvent.click(switchWidget);

        await waitFor(() => {
            expect(handleNotifyActive.calls).toContainEqual([false, expect.any(Gtk.Switch)]);
        });
    });

    it("suppresses a blockable signal inside a portal while the owning root commits", async () => {
        const handlePortalToggled = recordCalls();
        const { rerender } = await render(<PortalHost isActive={false} onToggled={handlePortalToggled} />);
        const button = screen.getByRole(Gtk.AccessibleRole.CHECKBOX);
        expect(button).not.toBeChecked();
        await rerender(<PortalHost isActive onToggled={handlePortalToggled} />);
        expect(screen.getByRole(Gtk.AccessibleRole.CHECKBOX)).toBe(button);
        expect(button).toBeChecked();
        expect(handlePortalToggled.calls).toEqual([]);
        await userEvent.click(button);
        expect(button).not.toBeChecked();
        expect(handlePortalToggled.calls).toHaveLength(1);
    });

    it("delivers lifecycle signals emitted by the commit itself", async () => {
        const handleMap = recordCalls();
        const handleRealize = recordCalls();
        await render(<GtkEntry onMap={handleMap} onRealize={handleRealize} />);

        await waitFor(() => {
            expect(handleMap.calls.length).toBeGreaterThan(0);
            expect(handleRealize.calls.length).toBeGreaterThan(0);
        });
    });

    it.each([
        ["removed itself", (area: ReactNode) => <GtkBox>{area}</GtkBox>],
        [
            "removed with its parent",
            (area: ReactNode) => (
                <GtkBox>
                    <GtkBox>{area}</GtkBox>
                </GtkBox>
            ),
        ],
    ])("runs the unmap and unrealize handlers of a GL area %s while its context lives", async (_, tree) => {
        const handleRealize = recordCalls();
        const handleUnmap = recordCalls();
        const contexts: (Gdk.GLContext | null)[] = [];

        const area = (
            <GtkGLArea
                onRealize={handleRealize}
                onUnmap={handleUnmap}
                onUnrealize={(self) => {
                    contexts.push(self.getContext());
                }}
            />
        );

        const { rerender } = await render(tree(area));

        await waitFor(() => {
            expect(handleRealize.calls).toHaveLength(1);
        });

        await rerender(<GtkBox />);
        expect(handleUnmap.calls).toHaveLength(1);
        expect(contexts).toEqual([expect.any(Gdk.GLContext)]);
    });

    it.each([
        ["in the window's first render", null, (panel: ReactNode) => panel],
        ["added to a shown window", <GtkBox />, (panel: ReactNode) => panel],
        [
            "added as the page a notebook shows",
            <NotebookPages>{null}</NotebookPages>,
            (panel: ReactNode) => <NotebookPages>{panel}</NotebookPages>,
        ],
    ])("runs realize and map handlers of a panel %s after its refs and layout effects", async (_, before, tree) => {
        const log: string[] = [];

        const Panel = () => {
            const label = useRef<Gtk.Label>(null);

            useLayoutEffect(() => {
                log.push("layout effect");
            }, []);

            const record = (signal: string) => () => {
                log.push(`${signal}, ref ${label.current === null ? "null" : "set"}`);
            };

            return (
                <GtkBox onRealize={record("realize")} onMap={record("map")}>
                    <GtkLabel ref={label} label="Panel" />
                </GtkBox>
            );
        };

        const { rerender } = await render(before ?? tree(<Panel />));

        if (before !== null) {
            await rerender(tree(<Panel />));
        }

        await waitFor(() => {
            expect(log).toEqual(["layout effect", "realize, ref set", "map, ref set"]);
        });
    });

    it.each([
        [
            "a tab page that opens",
            async (page: ReactNode) => {
                const { rerender } = await render(<TabbedPages>{null}</TabbedPages>);
                await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "First" }));
                await rerender(<TabbedPages>{page}</TabbedPages>);
            },
        ],
        [
            "a window that opens",
            async (page: ReactNode) => {
                await render(
                    <GtkWindow visible onCloseRequest={() => true}>
                        {page}
                    </GtkWindow>,
                    { container: rootElement },
                );
            },
        ],
    ])("runs the focus handlers of %s after its refs and layout effects", async (_, open) => {
        const log: string[] = [];

        const Page = () => {
            const button = useRef<Gtk.Button>(null);

            useLayoutEffect(() => {
                log.push("layout effect");
            }, []);

            const record = (signal: string) => () => {
                log.push(`${signal}, ref ${button.current === null ? "null" : "set"}`);
            };

            return (
                <GtkButton
                    ref={button}
                    label="Page"
                    controllers={
                        <GtkEventControllerFocus onEnter={record("enter")} onNotifyContainsFocus={record("focus")} />
                    }
                />
            );
        };

        await open(<Page />);

        await waitFor(() => {
            expect(log).toHaveLength(3);
        });

        expect(log[0]).toBe("layout effect");
        expect(log.toSorted()).toEqual(["enter, ref set", "focus, ref set", "layout effect"]);
    });

    it("binds the rows of a view whose model changes in the commit that adds it", async () => {
        const letters = Gtk.StringList.new(["a", "b"]);
        const numbers = Gtk.StringList.new(["1", "2"]);
        const log: string[] = [];

        const Table = ({ isShown }: { isShown: boolean }) => {
            const [selection, setSelection] = useState<Gtk.NoSelection | null>(null);

            return (
                <GtkBox>
                    {createPortal(
                        <GtkNoSelection ref={setSelection} model={isShown ? numbers : letters} />,
                        rootElement,
                    )}
                    {isShown && (
                        <GtkColumnView
                            model={selection}
                            rowFactory={
                                <GtkSignalListItemFactory
                                    onSetup={() => {
                                        log.push("setup");
                                    }}
                                    onBind={(row) => {
                                        log.push(`bind ${getRowText(row)}`);
                                    }}
                                />
                            }
                        >
                            <GtkColumnViewColumn title="Text" />
                        </GtkColumnView>
                    )}
                </GtkBox>
            );
        };

        const { rerender } = await render(<Table isShown={false} />);
        await rerender(<Table isShown />);

        await waitFor(() => {
            expect(log.toSorted()).toEqual(["bind 1", "bind 2", "setup", "setup"]);
        });
    });

    it("runs a list item factory's setup handler in the commit that adds its list view to a shown window", async () => {
        const log: string[] = [];

        const List = () => {
            useLayoutEffect(() => {
                log.push("layout effect");
            }, []);

            return (
                <GtkListView
                    model={<GtkNoSelection model={<GtkStringList strings={["One"]} />} />}
                    factory={
                        <GtkSignalListItemFactory
                            onSetup={() => {
                                log.push("setup");
                            }}
                        />
                    }
                />
            );
        };

        const { rerender } = await render(<GtkBox />);

        await rerender(
            <GtkBox>
                <List />
            </GtkBox>,
        );

        await waitFor(() => {
            expect(log).toEqual(["setup", "layout effect"]);
        });
    });

    it("calls none of a removed widget's focus handlers while the focus moves out of it", async () => {
        const log: string[] = [];
        const editorRef = createRef<Gtk.Text>();

        const panel = (isEditing: boolean) => (
            <GtkBox>
                {isEditing && (
                    <GtkText
                        ref={editorRef}
                        onNotifyHasFocus={() => {
                            log.push("notify::has-focus");
                        }}
                        onUnmap={() => {
                            log.push("unmap");
                        }}
                        controllers={
                            <GtkEventControllerFocus
                                onLeave={() => {
                                    log.push("leave");
                                }}
                            />
                        }
                    />
                )}
                <GtkButton label="Other" />
            </GtkBox>
        );

        const { rerender } = await render(panel(true));
        editorRef.current?.grabFocus();
        expect(editorRef.current).toHaveFocus();
        log.length = 0;
        await rerender(panel(false));
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Other" })).toHaveFocus();
        expect(log).toEqual(["unmap"]);
    });

    it("delivers the notify of a property the widget changes in reaction to a commit write", async () => {
        const handlers = {
            onNotifyText: recordCalls(),
            onNotifyCursorPosition: recordCalls<[number | null, Gtk.TextBuffer]>(),
        };

        const { rerender } = await render(<BufferProbe text="first" {...handlers} />);
        handlers.onNotifyText.calls.length = 0;
        handlers.onNotifyCursorPosition.calls.length = 0;
        await rerender(<BufferProbe text="a longer second line" {...handlers} />);

        await waitFor(() => {
            expect(handlers.onNotifyCursorPosition.calls).toContainEqual([20, expect.any(Gtk.TextBuffer)]);
        });

        expect(handlers.onNotifyText.calls).toEqual([]);
    });

    it("delivers the notify of a property a deferred prop write changes", async () => {
        const handlers = {
            onNotifyActive: recordCalls<[number | null, Adw.ToggleGroup]>(),
            onNotifyActiveName: recordCalls(),
        };

        const { rerender } = await render(<ToggleProbe activeName="one" {...handlers} />);
        handlers.onNotifyActive.calls.length = 0;
        handlers.onNotifyActiveName.calls.length = 0;
        await rerender(<ToggleProbe activeName="two" {...handlers} />);

        await waitFor(() => {
            expect(handlers.onNotifyActive.calls).toContainEqual([1, expect.any(Adw.ToggleGroup)]);
        });

        expect(handlers.onNotifyActiveName.calls).toEqual([]);
    });

    it("delivers a delegate's notify of a property the commit did not write", async () => {
        const handlers = {
            onNotifyText: recordCalls(),
            onNotifyBufferText: recordCalls(),
            onNotifyLength: recordCalls<[number | null, Gtk.EntryBuffer]>(),
        };

        const { rerender } = await render(<EntryProbe text="first" {...handlers} />);
        handlers.onNotifyText.calls.length = 0;
        handlers.onNotifyBufferText.calls.length = 0;
        handlers.onNotifyLength.calls.length = 0;
        await rerender(<EntryProbe text="a much longer second" {...handlers} />);

        await waitFor(() => {
            expect(handlers.onNotifyLength.calls).toContainEqual([20, expect.any(Gtk.EntryBuffer)]);
        });

        expect(handlers.onNotifyText.calls).toEqual([]);
        expect(handlers.onNotifyBufferText.calls).toEqual([]);
    });

    it("tells a bare onNotify about the reacting property and not about the written one", async () => {
        const handleNotify = recordCalls<[GObject.ParamSpec, Gtk.TextBuffer]>();
        const { rerender } = await render(<BufferProbe text="first" onNotify={handleNotify} />);
        handleNotify.calls.length = 0;
        await rerender(<BufferProbe text="second" onNotify={handleNotify} />);
        const notified = handleNotify.calls.map(([pspec]) => pspec.getName());
        expect(notified).toContain("cursor-position");
        expect(notified).not.toContain("text");
    });

    it("suppresses a delegate's notify of the property a commit writes", async () => {
        const handlers = { onNotifyValue: recordCalls(), onNotifyText: recordCalls() };
        const { rerender } = await render(<SpinProbe value={10} {...handlers} />);
        handlers.onNotifyValue.calls.length = 0;
        handlers.onNotifyText.calls.length = 0;
        await rerender(<SpinProbe value={42} {...handlers} />);

        await waitFor(() => {
            expect(handlers.onNotifyText.calls.length).toBeGreaterThan(0);
        });

        expect(handlers.onNotifyValue.calls).toEqual([]);
    });

    it("does not echo a value the commit writes through a delegate while it attaches a child", async () => {
        const handleValue = recordCalls();
        await render(<SpinProbe value={30} onNotifyValue={handleValue} />);
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
        expect(handleValue.calls).toEqual([]);
    });

    it("delivers the notify of a property a commit changes by detaching a child", async () => {
        const handleValue = recordCalls<[number | null, Gtk.SpinButton]>();
        const { rerender } = await render(<SpinProbe value={30} onNotifyValue={handleValue} />);
        await rerender(<SpinProbe value={30} hasAdjustment={false} onNotifyValue={handleValue} />);

        await waitFor(() => {
            expect(handleValue.calls).toEqual([[0, expect.any(Gtk.SpinButton)]]);
        });
    });

    it("does not report a property a child attach notifies without changing it", async () => {
        const handleValue = recordCalls();
        await render(<SpinProbe value={0} onNotifyValue={handleValue} />);
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
        expect(handleValue.calls).toEqual([]);
    });

    it("tells a tab view's selection handler about the first page it mounts with", async () => {
        const handleSelected = recordCalls<[Adw.TabPage | null, Adw.TabView]>();
        await render(<TabsProbe titles={["one"]} onNotifySelectedPage={handleSelected} />);

        await waitFor(() => {
            expect(pageTitles(handleSelected.calls)).toEqual(["one"]);
        });
    });

    it("tells a tab view's selection handler about the neighbour selected after removing the selected page", async () => {
        const handleSelected = recordCalls<[Adw.TabPage | null, Adw.TabView]>();
        const viewRef = createRef<Adw.TabView>();

        const { rerender } = await render(
            <TabsProbe titles={["one", "two", "three"]} viewRef={viewRef} onNotifySelectedPage={handleSelected} />,
        );

        await act(() => {
            viewRef.current?.setSelectedPage(viewRef.current.getNthPage(1));
        });

        await waitFor(() => {
            expect(pageTitles(handleSelected.calls).at(-1)).toBe("two");
        });

        handleSelected.calls.length = 0;
        await rerender(<TabsProbe titles={["one", "three"]} viewRef={viewRef} onNotifySelectedPage={handleSelected} />);

        await waitFor(() => {
            expect(pageTitles(handleSelected.calls)).toEqual(["three"]);
        });

        expect(viewRef.current?.getSelectedPage()?.getTitle()).toBe("three");
    });

    it("does not echo a value the same commit writes after a child attach changed it", async () => {
        const handleName = recordCalls();

        const { rerender } = await render(
            <StackProbe names={["a", "b"]} visibleChildName="b" onNotifyVisibleChildName={handleName} />,
        );

        await rerender(
            <StackProbe names={["a", "b", "c"]} visibleChildName="c" onNotifyVisibleChildName={handleName} />,
        );

        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
        expect(handleName.calls).toEqual([]);
    });

    it("does not report the first page a controlled stack mounts on when the app asked for it", async () => {
        const handleName = recordCalls();
        await render(<StackProbe names={["a", "b"]} visibleChildName="a" onNotifyVisibleChildName={handleName} />);
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
        expect(handleName.calls).toEqual([]);
    });

    it("suppresses the notify of a written property whose prop name is not already camelCase", async () => {
        const handlers = { onNotify: recordCalls(), onNotifyDewPoint: recordCalls() };
        const { rerender } = await render(<DewPointProbe dew-point={1} {...handlers} />);
        handlers.onNotify.calls.length = 0;
        handlers.onNotifyDewPoint.calls.length = 0;
        await rerender(<DewPointProbe dew-point={2} {...handlers} />);
        expect(handlers.onNotify.calls).toEqual([]);
        expect(handlers.onNotifyDewPoint.calls).toEqual([]);
    });

    it("keeps delivering notify after a commit throws while attaching a child", async () => {
        await expect(
            render(
                <GtkBox>
                    <GtkAdjustment value={0} lower={0} upper={100} />
                </GtkBox>,
            ),
        ).rejects.toThrow();

        const handleText = recordCalls();
        const { rerender } = await render(<SpinProbe value={10} onNotifyText={handleText} />);
        handleText.calls.length = 0;
        await rerender(<SpinProbe value={42} onNotifyText={handleText} />);

        await waitFor(() => {
            expect(handleText.calls.length).toBeGreaterThan(0);
        });
    });
});

describe("handler props - a property name codegen escaped", () => {
    it("connects the notify handler of an escaped property name", async () => {
        const handleNotify = recordCalls();
        const shortcutRef = createRef<Gtk.Shortcut>();

        await render(
            <GtkLabel
                controllers={
                    <GtkShortcutController>
                        <GtkShortcut
                            ref={shortcutRef}
                            arguments_={GLib.Variant.newString("one")}
                            onNotifyArguments_={handleNotify}
                        />
                    </GtkShortcutController>
                }
            >
                shortcut host
            </GtkLabel>,
        );

        await act(() => {
            shortcutRef.current?.setArguments(GLib.Variant.newString("two"));
        });

        await waitFor(() => {
            expect(handleNotify.calls.length).toBeGreaterThan(0);
        });
    });
});

describe("handler props - a signal only the registered type has", () => {
    it("connects a handler prop to a signal the class declared", async () => {
        const handleFlipped = recordCalls();
        const beaconRef = createRef<InstanceType<typeof BeaconLabel>>();
        await render(<BeaconProbe ref={beaconRef} label="beacon" onFlipped={handleFlipped} />);
        expect(beaconRef.current).toBeInstanceOf(BeaconLabel);

        await act(() => {
            beaconRef.current?.emit("flipped");
        });

        expect(handleFlipped.calls.length).toBeGreaterThan(0);
    });

    it("reads a multi-word handler prop as the dashed signal the class declared", async () => {
        const handleDataChanged = recordCalls<[string, InstanceType<typeof BeaconLabel>]>();
        const beaconRef = createRef<InstanceType<typeof BeaconLabel>>();
        await render(<BeaconProbe ref={beaconRef} label="beacon" onDataChanged={handleDataChanged} />);

        await act(() => {
            beaconRef.current?.emit("data-changed", "payload");
        });

        expect(handleDataChanged.calls).toContainEqual(["payload", beaconRef.current]);
    });

    it("connects a declared signal whose handler prop only arrives on a later render", async () => {
        const handleFlipped = recordCalls();
        const beaconRef = createRef<InstanceType<typeof BeaconLabel>>();
        const { rerender } = await render(<BeaconProbe ref={beaconRef} label="beacon" />);
        await rerender(<BeaconProbe ref={beaconRef} label="beacon" onFlipped={handleFlipped} />);

        await act(() => {
            beaconRef.current?.emit("flipped");
        });

        expect(handleFlipped.calls.length).toBeGreaterThan(0);
    });

    it("still connects a signal the registered class inherits", async () => {
        const activateLinks = recordCalls<[string]>();

        const shouldActivateLink = (uri: string): boolean => {
            activateLinks(uri);

            return true;
        };

        const beaconRef = createRef<InstanceType<typeof BeaconLabel>>();
        await render(<BeaconProbe ref={beaconRef} label="beacon" onActivateLink={shouldActivateLink} />);

        await act(() => {
            beaconRef.current?.emit("activate-link", "https://gtkx.dev");
        });

        expect(activateLinks.calls.length).toBeGreaterThan(0);
    });

    it("throws for a handler prop matching no signal of the element", async () => {
        await expect(render(<BeaconProbe {...{ onDataChangd: recordCalls() }} label="beacon" />)).rejects.toThrow();
    });

    it("throws for a handler prop whose signal name is not a valid one", async () => {
        await expect(
            render(<BeaconProbe {...{ "onFlipped.twice": recordCalls() }} label="beacon" />),
        ).rejects.toThrow();
    });
});

describe("user event signals (digit boundaries)", () => {
    it("connects a handler prop for a signal whose word starts with a digit", async () => {
        const handleLevel = recordCalls();
        const beaconRef = createRef<InstanceType<typeof BeaconLabel>>();
        await render(<BeaconProbe {...{ onLevel2Changed: handleLevel }} ref={beaconRef} label="beacon" />);

        await act(() => {
            beaconRef.current?.emit("level-2-changed", "up");
        });

        expect(handleLevel.calls).toHaveLength(1);
    });
});

describe("user event signals (registered digit properties)", () => {
    it("notifies an onNotify handler for a property the accessor cannot spell", async () => {
        const handleNotify = recordCalls();
        const labelRef = createRef<Level2Label>();
        await render(<Level2Probe ref={labelRef} level2Depth={1} onNotifyLevel2Depth={handleNotify} />);

        await act(() => {
            if (labelRef.current !== null) {
                labelRef.current.level2Depth = 7;
            }
        });

        expect(handleNotify.calls.length).toBeGreaterThan(0);
    });
});
