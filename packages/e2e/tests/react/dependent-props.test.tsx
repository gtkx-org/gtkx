/// <reference types="@gtkx/react/env" />
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import * as GtkSource from "@gtkx/gi/gtksource";
import { AdwComboRow, AdwPreferencesGroup, AdwSpinRow } from "@gtkx/jsx/adw";
import {
    GtkAdjustment,
    GtkBox,
    GtkButton,
    GtkEditableLabel,
    GtkEntry,
    GtkEventControllerFocus,
    GtkFrame,
    GtkLabel,
    type GtkLabelProps,
    GtkListView,
    GtkNotebook,
    GtkNotebookPage,
    GtkPaned,
    GtkScrolledWindow,
    GtkSingleSelection,
    GtkSpinButton,
    GtkStack,
    GtkStackPage,
    GtkStringList,
    GtkTextBuffer,
    GtkTextView,
    type GtkTextViewProps,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { GtkSourceBuffer, GtkSourceFileSaver, GtkSourceMap, GtkSourceView } from "@gtkx/jsx/gtksource";
import { createElementComponent, createPortal, rootElement } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { Activity, createRef, Suspense, use, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished, vi } from "vitest";

const options = ["one", "two", "three"];
const pending = new Promise<never>(() => undefined);
const constructedLabels: Gtk.Label[] = [];
const realizedTexts: (string | null)[] = [];
const realizedCursorTops: number[] = [];
const transcript = "A sentence about the route, the tower and the river. ".repeat(20);

const Suspended = (): ReactNode => use(pending);

class RecordedLabelBase extends Gtk.Label {
    override vfuncConstructed(): void {
        super.vfuncConstructed();
        constructedLabels.push(this);
    }
}

const RecordedLabel = registerClass(RecordedLabelBase, { typeName: "GtkxRecordedLabel" });
const RecordedLabelElement = createElementComponent<GtkLabelProps>("GtkxRecordedLabel", RecordedLabel);

class RecordedTextViewBase extends Gtk.TextView {
    override vfuncRealize(): void {
        realizedTexts.push(this.getBuffer().text);
        super.vfuncRealize();
        realizedCursorTops.push(this.getCursorLocations(null)[0].y);
    }
}

const RecordedTextView = registerClass(RecordedTextViewBase, { typeName: "GtkxRecordedTextView" });
const RecordedTextViewElement = createElementComponent<GtkTextViewProps>("GtkxRecordedTextView", RecordedTextView);

const hasFocusWithin = (flags: Gtk.StateFlags | undefined): boolean =>
    ((flags ?? 0) & Gtk.StateFlags.FOCUS_WITHIN) !== 0;

const RenameOnClick = (): ReactNode => {
    const [isRenaming, setIsRenaming] = useState(false);

    return (
        <GtkBox>
            <GtkButton label="Rename" onClicked={() => setIsRenaming(true)} />
            {isRenaming && <GtkEditableLabel name="title" defaultText="Sign-in screen" editing />}
        </GtkBox>
    );
};

const TranscriptView = ({
    onNotifyWrapMode,
    buffer,
}: Pick<GtkTextViewProps, "onNotifyWrapMode" | "buffer">): ReactNode => (
    <GtkScrolledWindow>
        <RecordedTextViewElement
            name="transcript"
            wrapMode={Gtk.WrapMode.WORD}
            onNotifyWrapMode={onNotifyWrapMode}
            {...(buffer === undefined ? { children: <GtkTextBuffer>{transcript}</GtkTextBuffer> } : { buffer })}
        />
    </GtkScrolledWindow>
);

const SharedText = (): ReactNode => {
    const [buffer, setBuffer] = useState<Gtk.TextBuffer | null>(null);

    return (
        <GtkBox>
            <GtkTextView>
                <GtkTextBuffer ref={setBuffer} defaultText="Shared" />
            </GtkTextView>
            <GtkTextView name="second" buffer={buffer} />
        </GtkBox>
    );
};

const MappedSource = (): ReactNode => {
    const [view, setView] = useState<GtkSource.View | null>(null);

    return (
        <GtkBox>
            <GtkSourceView ref={setView}>
                <GtkSourceBuffer defaultText="Mapped" />
            </GtkSourceView>
            <GtkSourceMap name="map" view={view} buffer={null} />
        </GtkBox>
    );
};

const discarded = (element: ReactNode): ReactNode => (
    <Suspense fallback={<GtkLabel label="Loading" />}>
        {element}
        <Suspended />
    </Suspense>
);

describe("dependent native properties", () => {
    it("assigns a native layout manager once while constructing a widget", async () => {
        const box = createRef<Gtk.Box>();
        const manager = Gtk.BoxLayout.new(Gtk.Orientation.VERTICAL);
        const app = <GtkBox ref={box} layoutManager={manager} />;
        const { rerender } = await render(app);
        expect(box.current?.getLayoutManager()).toBe(manager);
        expect(manager.getWidget()).toBe(box.current);
        await rerender(<GtkBox ref={box} layoutManager={manager} />);
        expect(box.current?.getLayoutManager()).toBe(manager);
    });

    it("applies nonzero selection after mounting a JSX model", async () => {
        const row = createRef<Adw.ComboRow>();
        const notifications: (number | null)[] = [];
        await render(
            <AdwPreferencesGroup>
                <AdwComboRow
                    ref={row}
                    selected={2}
                    onNotifySelected={(value) => notifications.push(value)}
                    model={<GtkStringList strings={options} />}
                />
            </AdwPreferencesGroup>,
        );
        expect(row.current?.getSelected()).toBe(2);
        expect(notifications).toEqual([]);
        await act(() => row.current?.setSelected(1));
        expect(notifications).toEqual([1]);
    });

    it("does not report the first item a JSX model selects when the app asked for it", async () => {
        const row = createRef<Adw.ComboRow>();
        const notifications: (number | null)[] = [];
        await render(
            <AdwPreferencesGroup>
                <AdwComboRow
                    ref={row}
                    selected={0}
                    onNotifySelected={(value) => notifications.push(value)}
                    model={<GtkStringList strings={options} />}
                />
            </AdwPreferencesGroup>,
        );
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
        expect(row.current?.getSelected()).toBe(0);
        expect(notifications).toEqual([]);
    });

    it.skipIf(future.v3ControlledRestore)("keeps a value the user changed when a slot child is replaced", async () => {
        const paned = createRef<Gtk.Paned>();
        const app = (detail: string | null) => (
            <GtkPaned
                ref={paned}
                position={200}
                startChild={<GtkLabel label="Recipes" />}
                endChild={
                    detail === null ? (
                        <GtkLabel label="No recipe" />
                    ) : (
                        <GtkBox>
                            <GtkLabel label={detail} />
                        </GtkBox>
                    )
                }
            />
        );
        const { rerender } = await render(app(null));
        await act(() => paned.current?.setPosition(320));
        await rerender(app("Gyoza"));
        expect(paned.current?.getPosition()).toBe(320);
    });

    it("restores unchanged selection after replacing a JSX model without reporting user input", async () => {
        const row = createRef<Adw.ComboRow>();
        const notifications: (number | null)[] = [];
        const app = (version: number) => (
            <AdwPreferencesGroup>
                <AdwComboRow
                    ref={row}
                    selected={2}
                    onNotifySelected={(value) => notifications.push(value)}
                    model={<GtkStringList key={version} strings={options} />}
                />
            </AdwPreferencesGroup>
        );
        const { rerender } = await render(app(0));
        const original = row.current?.getModel();
        await rerender(app(1));
        expect(row.current?.getModel()).not.toBe(original);
        expect(row.current?.getSelected()).toBe(2);
        await rerender(app(1));
        expect(row.current?.getSelected()).toBe(2);
        expect(notifications).toEqual([]);
    });

    it("applies the controlled value after mounting and replacing a JSX adjustment", async () => {
        const row = createRef<Adw.SpinRow>();
        const notifications: (number | null)[] = [];
        const app = (version: number) => (
            <AdwPreferencesGroup>
                <AdwSpinRow
                    ref={row}
                    value={750}
                    onNotifyValue={(value) => notifications.push(value)}
                    adjustment={<GtkAdjustment key={version} lower={100} upper={1000} value={200} stepIncrement={50} />}
                />
            </AdwPreferencesGroup>
        );
        const { rerender } = await render(app(0));
        expect(row.current?.getValue()).toBe(750);
        const original = row.current?.getAdjustment();
        await rerender(app(1));
        expect(row.current?.getAdjustment()).not.toBe(original);
        expect(row.current?.getValue()).toBe(750);
        await rerender(app(1));
        expect(notifications).toEqual([]);
        await act(() => row.current?.setValue(800));
        expect(notifications).toEqual([800]);
    });

    it("restores the controlled value after replacing a native adjustment without reporting user input", async () => {
        const row = createRef<Adw.SpinRow>();
        const notifications: (number | null)[] = [];
        const app = () => (
            <AdwPreferencesGroup>
                <AdwSpinRow
                    ref={row}
                    value={750}
                    onNotifyValue={(value) => notifications.push(value)}
                    adjustment={new Gtk.Adjustment({ lower: 100, upper: 1000, value: 200, stepIncrement: 50 })}
                />
            </AdwPreferencesGroup>
        );
        const { rerender } = await render(app());
        expect(row.current?.getValue()).toBe(750);
        const original = row.current?.getAdjustment();
        await rerender(app());
        expect(row.current?.getAdjustment()).not.toBe(original);
        expect(row.current?.getValue()).toBe(750);
        expect(notifications).toEqual([]);
    });
});

describe("props that construction overwrites", () => {
    it("restores the encoding and the newline type of a file saver", async () => {
        const saver = createRef<GtkSource.FileSaver>();
        await render(
            createPortal(
                <GtkSourceFileSaver
                    ref={saver}
                    buffer={new GtkSource.Buffer()}
                    file={new GtkSource.File()}
                    location={Gio.File.newForPath("/nonexistent/note.txt")}
                    encoding={GtkSource.Encoding.getFromCharset("ISO-8859-1") ?? undefined}
                    newlineType={GtkSource.NewlineType.CR_LF}
                />,
                rootElement,
            ),
        );
        expect(saver.current?.getEncoding().getCharset()).toBe("ISO-8859-1");
        expect(saver.current?.getNewlineType()).toBe(GtkSource.NewlineType.CR_LF);
    });
});

describe("an editable label that mounts with editing", () => {
    it("takes the keys the user types next, in place of its text", async () => {
        await render(<RenameOnClick />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Rename" }));
        await userEvent.keyboard("Login");
        expect(screen.getByName("title", { as: Gtk.EditableLabel }).getText()).toBe("Login");
    });

    it("takes the focus in the first render of its window", async () => {
        const label = createRef<Gtk.EditableLabel>();
        await render(
            <GtkWindow title="Rename">
                <GtkBox>
                    <GtkButton label="Save" />
                    <GtkEditableLabel ref={label} defaultText="Sign-in screen" editing />
                </GtkBox>
            </GtkWindow>,
        );
        await waitFor(() => {
            expect(label.current?.getStateFlags()).toSatisfy(hasFocusWithin);
        });
    });

    it("leaves the focus where it is until it is shown", async () => {
        const entry = createRef<Gtk.Entry>();
        const label = createRef<Gtk.EditableLabel>();
        const app = (visible: boolean | null) => (
            <GtkBox>
                <GtkEntry ref={entry} />
                {visible !== null && (
                    <GtkEditableLabel ref={label} defaultText="Sign-in screen" visible={visible} editing />
                )}
            </GtkBox>
        );
        const { rerender } = await render(app(null));
        await act(() => entry.current?.grabFocus());
        await rerender(app(false));
        expect(entry.current?.getStateFlags()).toSatisfy(hasFocusWithin);
        await rerender(app(true));
        expect(label.current?.getStateFlags()).toSatisfy(hasFocusWithin);
    });

    it("leaves the focus where it is in a hidden Activity, also once that is shown", async () => {
        const entry = createRef<Gtk.Entry>();
        const app = (hasLabel: boolean, mode: "hidden" | "visible") => (
            <GtkBox>
                <GtkEntry ref={entry} />
                {hasLabel && (
                    <Activity mode={mode}>
                        <GtkEditableLabel defaultText="Sign-in screen" editing />
                    </Activity>
                )}
            </GtkBox>
        );
        const { rerender } = await render(app(false, "hidden"));
        await act(() => entry.current?.grabFocus());
        await rerender(app(true, "hidden"));
        expect(entry.current?.getStateFlags()).toSatisfy(hasFocusWithin);
        await rerender(app(true, "visible"));
        expect(entry.current?.getNextSibling()?.getMapped()).toBe(true);
        expect(entry.current?.getStateFlags()).toSatisfy(hasFocusWithin);
    });
});

describe("an editable label that starts editing in an update", () => {
    const renderBesideEntry = async (build: (isEditing: boolean, isShown: boolean) => ReactNode) => {
        const entry = createRef<Gtk.Entry>();
        const onLeave = vi.fn();
        const app = (isEditing: boolean, isShown: boolean) => (
            <GtkBox>
                <GtkEntry ref={entry} controllers={<GtkEventControllerFocus onLeave={onLeave} />} />
                {build(isEditing, isShown)}
            </GtkBox>
        );
        const { rerender } = await render(app(false, false));
        await act(() => entry.current?.grabFocus());

        return {
            onLeave,
            label: entry.current?.getNextSibling() as Gtk.EditableLabel,
            update: (isEditing: boolean, isShown: boolean) => rerender(app(isEditing, isShown)),
        };
    };

    const buildInActivity = (isEditing: boolean, isShown: boolean) => (
        <Activity mode={isShown ? "visible" : "hidden"}>
            <GtkEditableLabel defaultText="Sign-in screen" editing={isEditing} />
        </Activity>
    );

    const buildWithVisible = (isEditing: boolean, isShown: boolean) => (
        <GtkEditableLabel defaultText="Sign-in screen" visible={isShown} editing={isEditing} />
    );

    it("leaves the focus where it is in a hidden Activity, also once that is shown", async () => {
        const { onLeave, label, update } = await renderBesideEntry(buildInActivity);
        await update(true, false);
        await waitFor(() => {
            expect(label.editing).toBe(true);
        });
        await update(true, true);
        expect(label.getMapped()).toBe(true);
        expect(label.editing).toBe(true);
        expect(onLeave).not.toHaveBeenCalled();
    });

    it("leaves the focus where it is until its visible prop shows it", async () => {
        const { onLeave, label, update } = await renderBesideEntry(buildWithVisible);
        await update(true, false);
        expect(label.editing).toBe(true);
        expect(onLeave).not.toHaveBeenCalled();
        await update(true, true);
        expect(label.getStateFlags()).toSatisfy(hasFocusWithin);
    });

    it.each([
        ["Activity", buildInActivity],
        ["visible prop", buildWithVisible],
    ])("takes the focus when the same update shows it through its %s", async (_name, build) => {
        const { label, update } = await renderBesideEntry(build);
        await update(true, true);
        expect(label.getStateFlags()).toSatisfy(hasFocusWithin);
    });
});

describe("the text a text view mounts with", () => {
    it("reaches it once it is realized", async () => {
        realizedTexts.length = 0;
        const view = createRef<Gtk.TextView>();
        const { rerender } = await render(<GtkBox />);
        await rerender(
            <GtkBox>
                <RecordedTextViewElement ref={view}>
                    <GtkTextBuffer text="Transcript" />
                </RecordedTextViewElement>
            </GtkBox>,
        );
        expect(realizedTexts).toEqual([""]);
        expect(view.current?.getBuffer().text).toBe("Transcript");
    });

    it("leaves the cursor after it and reports no change", async () => {
        const buffer = createRef<Gtk.TextBuffer>();
        const onNotify = vi.fn();
        await render(
            <GtkTextView>
                <GtkTextBuffer ref={buffer} text="Transcript" onNotify={onNotify} />
            </GtkTextView>,
        );
        expect(buffer.current?.cursorPosition).toBe("Transcript".length);
        expect(onNotify).not.toHaveBeenCalled();
    });
});

describe("a wrapped text view that GTK realizes with its text", () => {
    const shownIn: [string, (view: ReactNode, isShown: boolean) => ReactNode][] = [
        ["a window", (view) => <GtkWindow title="Transcript">{view}</GtkWindow>],
        [
            "a window with visible",
            (view) => (
                <GtkWindow title="Transcript" visible>
                    {view}
                </GtkWindow>
            ),
        ],
        [
            "a window shown later",
            (view, isShown) => (
                <GtkWindow title="Transcript" visible={isShown}>
                    {view}
                </GtkWindow>
            ),
        ],
        [
            "a page shown later",
            (view, isShown) => (
                <GtkStack visibleChildName={isShown ? "second" : "first"}>
                    <GtkStackPage name="first">
                        <GtkLabel label="First" />
                    </GtkStackPage>
                    <GtkStackPage name="second">{view}</GtkStackPage>
                </GtkStack>
            ),
        ],
    ];

    it.each(shownIn)("lays it out on one line until it has a width in %s", async (_name, build) => {
        realizedCursorTops.length = 0;
        const onNotifyWrapMode = vi.fn();
        const { rerender } = await render(build(<TranscriptView onNotifyWrapMode={onNotifyWrapMode} />, false));
        await rerender(build(<TranscriptView onNotifyWrapMode={onNotifyWrapMode} />, true));
        const view = screen.getByName("transcript", { as: Gtk.TextView });
        expect(realizedCursorTops).toEqual([0]);
        expect(view.wrapMode).toBe(Gtk.WrapMode.WORD);
        await waitFor(() => {
            expect(view.getCursorLocations(null)[0].y).toBeGreaterThan(0);
        });
        expect(onNotifyWrapMode).not.toHaveBeenCalled();
    });

    it("lays out the text of a buffer it is given on one line until it has a width", async () => {
        realizedCursorTops.length = 0;
        const buffer = new Gtk.TextBuffer();
        buffer.setText(transcript, -1);
        await render(
            <GtkWindow title="Transcript" visible>
                <TranscriptView buffer={buffer} />
            </GtkWindow>,
        );
        expect(realizedCursorTops).toEqual([0]);
    });
});

describe("a text view that mounts with a null buffer", () => {
    it.each([
        ["GtkTextView", <GtkTextView key="view" name="view" buffer={null} />],
        ["GtkSourceView", <GtkSourceView key="view" name="view" buffer={null} />],
        ["GtkSourceMap", <GtkSourceMap key="view" name="view" buffer={null} />],
    ])("gets an empty buffer of its own as a %s", async (_name, element) => {
        await render(element);
        expect(screen.getByName("view", { as: Gtk.TextView }).getBuffer().text).toBe("");
    });

    it("shows a buffer it is given later", async () => {
        await render(<SharedText />);
        expect(screen.getByName("second")).toHaveTextContent("Shared");
    });

    it("shows the text of the view a source map takes", async () => {
        await render(<MappedSource />);
        expect(screen.getByName("map", { as: Gtk.TextView }).getBuffer().text).toBe("Mapped");
    });
});

describe("an element React discards", () => {
    it("leaves an adjustment it shares alone", async () => {
        const adjustment = new Gtk.Adjustment({ lower: 0, upper: 10, stepIncrement: 1 });
        await render(discarded(<GtkSpinButton value={5} adjustment={adjustment} />));
        expect(adjustment.getValue()).toBe(0);
    });

    it("leaves later changes of an adjustment it shares alone", async () => {
        const adjustment = new Gtk.Adjustment({ lower: 0, upper: 10, stepIncrement: 1 });
        await render(discarded(<GtkSpinButton value={5} adjustment={adjustment} />));
        await act(() => adjustment.setValue(3));
        expect(adjustment.getValue()).toBe(3);
    });

    it("applies no accessibility props to its widget", async () => {
        constructedLabels.length = 0;
        await render(discarded(<RecordedLabelElement label="Name" accessibleDescription="Discarded" />));
        expect(constructedLabels).not.toHaveLength(0);
        expect(
            constructedLabels.some((label) => Gtk.testAccessibleHasProperty(label, Gtk.AccessibleProperty.DESCRIPTION)),
        ).toBe(false);
    });

    it("calls none of its handlers when an object it shares changes later", async () => {
        const buffer = new Gtk.EntryBuffer();
        const onNotifyText = vi.fn();
        await render(discarded(<GtkEntry buffer={buffer} onNotifyText={onNotifyText} />));
        await act(() => {
            buffer.setText("Later", -1);
        });
        expect(onNotifyText).not.toHaveBeenCalled();
    });

    it("reports no change that placing its children causes", async () => {
        const onNotifyVisibleChildName = vi.fn();
        await render(
            discarded(
                <GtkStack onNotifyVisibleChildName={onNotifyVisibleChildName}>
                    <GtkStackPage name="first">
                        <GtkLabel label="First" />
                    </GtkStackPage>
                </GtkStack>,
            ),
        );
        await act(() => Promise.resolve());
        expect(onNotifyVisibleChildName).not.toHaveBeenCalled();
    });

    it("sets no text from its text children", async () => {
        constructedLabels.length = 0;
        await render(discarded(<RecordedLabelElement>Discarded</RecordedLabelElement>));
        expect(constructedLabels).not.toHaveLength(0);
        expect(constructedLabels.map((label) => label.getLabel())).not.toContain("Discarded");
    });

    it("checks none of the slots of the routed props of its pages in development", async () => {
        const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
        onTestFinished(() => {
            stderr.mockRestore();
        });
        await render(
            discarded(
                <GtkNotebook>
                    <GtkNotebookPage
                        tab={
                            <>
                                <GtkLabel label="One" />
                                <GtkLabel label="Two" />
                            </>
                        }
                    >
                        <GtkBox />
                    </GtkNotebookPage>
                </GtkNotebook>,
            ),
        );
        expect(stderr).not.toHaveBeenCalled();
    });

    it("calls none of its handlers when a later render changes an object it shares", async () => {
        const buffer = new Gtk.EntryBuffer();
        const onChanged = vi.fn();
        await render(discarded(<GtkEntry buffer={buffer} onChanged={onChanged} />));
        await render(<GtkEntry buffer={buffer} text="Later" />);
        expect(onChanged).not.toHaveBeenCalled();
    });

    it("checks none of its slots in development", async () => {
        const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
        onTestFinished(() => {
            stderr.mockRestore();
        });
        await render(
            discarded(
                <GtkFrame>
                    <GtkButton label="One" />
                    <GtkButton label="Two" />
                </GtkFrame>,
            ),
        );
        expect(stderr).not.toHaveBeenCalled();
    });
});

describe("an element React commits", () => {
    it("reports the signals that placing its children emits while React renders it", async () => {
        const onItemsChanged = vi.fn();
        await render(
            <GtkListView
                model={
                    <GtkSingleSelection onItemsChanged={onItemsChanged} model={<GtkStringList strings={["First"]} />} />
                }
            />,
        );
        expect(onItemsChanged).toHaveBeenCalled();
    });
});
