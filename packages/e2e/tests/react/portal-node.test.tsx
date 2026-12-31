import type * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwDialog, AdwWindow } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkEntry, GtkGLArea, GtkLabel, GtkPaned, GtkWindow } from "@gtkx/jsx/gtk";
import { InPortal, OutPortal, rootElement, useParentWindow, usePortalNode } from "@gtkx/react";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import {
    Activity,
    createContext,
    createRef,
    type ReactNode,
    StrictMode,
    use,
    useEffect,
    useRef,
    useState,
} from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { findShownDialog } from "../helpers/shown-dialog.js";

type SessionProps = { name: string; onStart?: (name: string) => void; onEnd?: (name: string) => void };
type NotesProps = { shownIn: string | null; children?: ReactNode };

const Session = ({ name, onStart, onEnd }: SessionProps) => {
    const [presses, setPresses] = useState(0);

    useEffect(() => {
        onStart?.(name);

        return () => onEnd?.(name);
    }, [name, onStart, onEnd]);

    return <GtkButton name={name} label={`${name} ${String(presses)}`} onClicked={() => setPresses(presses + 1)} />;
};

const Split = ({ isSplit, ...session }: { isSplit: boolean } & Omit<SessionProps, "name">) => {
    const first = usePortalNode();
    const second = usePortalNode();

    return (
        <>
            <InPortal node={first}>
                <Session name="first" {...session} />
            </InPortal>
            {isSplit && (
                <InPortal node={second}>
                    <Session name="second" {...session} />
                </InPortal>
            )}
            {isSplit ? (
                <GtkPaned startChild={<OutPortal node={first} />} endChild={<OutPortal node={second} />} />
            ) : (
                <GtkBox name="single">
                    <OutPortal node={first} />
                </GtkBox>
            )}
        </>
    );
};

const getPane = (widget: Gtk.Widget): "start" | "end" | null => {
    const paned = widget.getAncestor(Gtk.Paned);

    if (!(paned instanceof Gtk.Paned)) {
        return null;
    }

    const start = paned.getStartChild();

    return start !== null && widget.isAncestor(start) ? "start" : "end";
};

const windowTitle = (widget: Gtk.Widget): string | null => {
    const root = widget.getRoot();

    return root instanceof Gtk.Window ? root.getTitle() : null;
};

const Question = () => {
    const [answers, setAnswers] = useState(0);

    return (
        <AdwDialog title="Question" onClosed={() => {}}>
            <GtkButton name="answer" label={`Answered ${answers}`} onClicked={() => setAnswers(answers + 1)} />
        </AdwDialog>
    );
};

const Note = () => {
    const [isAsking, setIsAsking] = useState(false);

    return (
        <GtkBox>
            <GtkLabel name="note" label={`In ${useParentWindow()?.getTitle() ?? "no window"}`} />
            <GtkButton name="delete" onClicked={() => setIsAsking(true)} />
            {isAsking && <Question />}
        </GtkBox>
    );
};

const NotesBesideWindows = ({ shownIn, children = <Note /> }: NotesProps) => {
    const node = usePortalNode();

    return (
        <>
            <InPortal node={node}>{children}</InPortal>
            {["Main", "Detached"].map((title) => (
                <AdwWindow key={title} title={title} defaultWidth={600} defaultHeight={400}>
                    {shownIn === title && <OutPortal node={node} />}
                </AdwWindow>
            ))}
        </>
    );
};

const NotesInMain = ({ shownIn, children = <Note /> }: NotesProps) => {
    const node = usePortalNode();

    return (
        <>
            <AdwWindow title="Main" defaultWidth={600} defaultHeight={400}>
                <InPortal node={node}>{children}</InPortal>
                {shownIn === "Main" && <OutPortal node={node} />}
            </AdwWindow>
            <AdwWindow title="Detached" defaultWidth={600} defaultHeight={400}>
                {shownIn === "Detached" && <OutPortal node={node} />}
            </AdwWindow>
        </>
    );
};

const layouts = [
    { place: "beside the windows", Notes: NotesBesideWindows },
    { place: "in one of the windows", Notes: NotesInMain },
];

describe("OutPortal", () => {
    it("keeps the widgets and state of a subtree that a split view opens and closes around", async () => {
        const onStart = vi.fn<(name: string) => void>();
        const onEnd = vi.fn<(name: string) => void>();
        const { rerender } = await render(<Split isSplit={false} onStart={onStart} onEnd={onEnd} />);
        const first = await screen.findByName("first");
        await userEvent.click(first);
        await rerender(<Split isSplit onStart={onStart} onEnd={onEnd} />);
        expect(await screen.findByName("first")).toBe(first);
        expect(getPane(first)).toBe("start");
        expect(getPane(await screen.findByName("second"))).toBe("end");
        await userEvent.click(first);
        await rerender(<Split isSplit={false} onStart={onStart} onEnd={onEnd} />);
        expect(first.getAncestor(Gtk.Box)).toHaveObjectProperty("name", "single");
        expect(first).toHaveObjectProperty("label", "first 2");
        expect(onStart.mock.calls).toEqual([["first"], ["second"]]);
        expect(onEnd.mock.calls).toEqual([["second"]]);
    });

    it("moves subtrees without GTK warnings, in Strict Mode too", async () => {
        const criticals = await collectCriticals(async () => {
            const ui = (isSplit: boolean) => (
                <StrictMode>
                    <Split isSplit={isSplit} />
                </StrictMode>
            );

            const { rerender, unmount } = await render(ui(false));

            for (const isSplit of [true, false, true]) {
                await rerender(ui(isSplit));
            }

            await unmount();
        });

        expect(criticals).toEqual([]);
    });

    it("trades the subtrees of nodes that trade places", async () => {
        const Panes = ({ isSwapped }: { isSwapped: boolean }) => {
            const a = usePortalNode();
            const b = usePortalNode();

            return (
                <>
                    <InPortal node={a}>
                        <GtkLabel name="a" />
                    </InPortal>
                    <InPortal node={b}>
                        <GtkLabel name="b" />
                    </InPortal>
                    <GtkPaned
                        startChild={<OutPortal node={isSwapped ? b : a} />}
                        endChild={<OutPortal node={isSwapped ? a : b} />}
                    />
                </>
            );
        };

        const { rerender } = await render(<Panes isSwapped={false} />);
        const [a, b] = [await screen.findByName("a"), await screen.findByName("b")];
        expect([getPane(a), getPane(b)]).toEqual(["start", "end"]);
        await rerender(<Panes isSwapped />);
        expect([getPane(a), getPane(b)]).toEqual(["end", "start"]);
    });

    it("moves a subtree to another window", async () => {
        const Windows = ({ isDetached }: { isDetached: boolean }) => {
            const node = usePortalNode();

            return (
                <>
                    <InPortal node={node}>
                        <GtkEntry name="notes" />
                    </InPortal>
                    <GtkWindow title="Main">{!isDetached && <OutPortal node={node} />}</GtkWindow>
                    {isDetached && (
                        <GtkWindow title="Detached">
                            <OutPortal node={node} />
                        </GtkWindow>
                    )}
                </>
            );
        };

        const { rerender } = await render(<Windows isDetached={false} />);
        const notes = await screen.findByName("notes");
        expect(notes.getRoot()).toHaveObjectProperty("title", "Main");
        await userEvent.type(notes, "kept");
        await rerender(<Windows isDetached />);
        expect(notes.getRoot()).toHaveObjectProperty("title", "Detached");
        await rerender(<Windows isDetached={false} />);
        expect(notes.getRoot()).toHaveObjectProperty("title", "Main");
        expect(notes).toHaveObjectProperty("text", "kept");
    });

    it("shows a subtree in the Activity revealed last", async () => {
        const Pages = ({ page }: { page: string }) => {
            const node = usePortalNode();

            return (
                <>
                    <InPortal node={node}>
                        <GtkLabel name="player" />
                    </InPortal>
                    {["library", "queue"].map((name) => (
                        <Activity key={name} mode={name === page ? "visible" : "hidden"}>
                            <GtkBox name={name}>
                                <OutPortal node={node} />
                            </GtkBox>
                        </Activity>
                    ))}
                </>
            );
        };

        const { rerender } = await render(<Pages page="library" />);
        const player = await screen.findByName("player");

        for (const page of ["library", "queue", "library"]) {
            await rerender(<Pages page={page} />);
            expect(player.getAncestor(Gtk.Box)).toHaveObjectProperty("name", page);
            expect(player.getMapped()).toBe(true);
        }
    });

    it("shows a subtree in the one that mounted last", async () => {
        const Places = ({ hasSecond }: { hasSecond: boolean }) => {
            const node = usePortalNode();

            return (
                <>
                    <InPortal node={node}>
                        <GtkLabel name="shared" />
                    </InPortal>
                    <GtkPaned
                        startChild={<OutPortal node={node} />}
                        endChild={hasSecond ? <OutPortal node={node} /> : null}
                    />
                </>
            );
        };

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<Places hasSecond={false} />);
            const shared = await screen.findByName("shared");
            expect(getPane(shared)).toBe("start");
            await rerender(<Places hasSecond />);
            expect(getPane(shared)).toBe("end");
        });

        expect(criticals).toEqual([]);
    });

    it("gives a subtree back to one that is still mounted when a later one unmounts", async () => {
        const Places = ({ shown }: { shown: string[] }) => {
            const node = usePortalNode();

            return (
                <>
                    <InPortal node={node}>
                        <Session name="shared" />
                    </InPortal>
                    {["first", "second", "third"].map((name) => (
                        <GtkBox key={name} name={name}>
                            {shown.includes(name) && <OutPortal node={node} />}
                        </GtkBox>
                    ))}
                </>
            );
        };

        const ui = (...shown: string[]) => (
            <GtkBox>
                <Places shown={shown} />
            </GtkBox>
        );

        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(ui("first"));
            const shared = await screen.findByName("shared");
            await userEvent.click(shared);

            for (const [shown, place] of [
                [["first", "second"], "second"],
                [["first"], "first"],
                [["first", "second"], "second"],
                [["first", "second", "third"], "third"],
                [["first", "third"], "third"],
                [["first"], "first"],
                [["second"], "second"],
            ] as const) {
                await rerender(ui(...shown));
                expect(shared.getAncestor(Gtk.Box)).toHaveObjectProperty("name", place);
                expect(shared).toBeVisible();
            }

            expect(shared).toHaveObjectProperty("label", "shared 1");
        });

        expect(criticals).toEqual([]);
    });

    it("gives a subtree back to one that is still shown when an Activity hides a later one", async () => {
        const Preview = ({ isLarge }: { isLarge: boolean }) => {
            const node = usePortalNode();

            return (
                <GtkBox>
                    <InPortal node={node}>
                        <GtkLabel name="preview" />
                    </InPortal>
                    <GtkBox name="sidebar">
                        <OutPortal node={node} />
                    </GtkBox>
                    <Activity mode={isLarge ? "visible" : "hidden"}>
                        <GtkBox name="main">
                            <OutPortal node={node} />
                        </GtkBox>
                    </Activity>
                </GtkBox>
            );
        };

        const { rerender } = await render(<Preview isLarge />);
        const preview = await screen.findByName("preview");

        for (const isLarge of [true, false, true, false]) {
            await rerender(<Preview isLarge={isLarge} />);
            expect(preview.getAncestor(Gtk.Box)).toHaveObjectProperty("name", isLarge ? "main" : "sidebar");
            expect(preview).toBeVisible();
        }
    });

    it("realizes a widget it adds to a shown window once the refs of the InPortal are set", async () => {
        const Canvas = ({ onRealize }: { onRealize: (isReferenced: boolean) => void }) => {
            const area = useRef<Gtk.GLArea>(null);

            return <GtkGLArea ref={area} onRealize={() => onRealize(area.current !== null)} />;
        };

        const Stage = ({ isShown, onRealize }: { isShown: boolean; onRealize: (isReferenced: boolean) => void }) => {
            const node = usePortalNode();

            return (
                <GtkBox>
                    {isShown && (
                        <InPortal node={node}>
                            <Canvas onRealize={onRealize} />
                        </InPortal>
                    )}
                    {isShown && <OutPortal node={node} />}
                </GtkBox>
            );
        };

        const onRealize = vi.fn<(isReferenced: boolean) => void>();
        const { rerender } = await render(<Stage isShown={false} onRealize={onRealize} />);
        await rerender(<Stage isShown onRealize={onRealize} />);
        expect(onRealize.mock.calls).toEqual([[true]]);
    });
});

describe("InPortal", () => {
    it("keeps its children mounted while no OutPortal shows them", async () => {
        const onEnd = vi.fn<(name: string) => void>();

        const Hideable = ({ isShown }: { isShown: boolean }) => {
            const node = usePortalNode();

            return (
                <>
                    <InPortal node={node}>
                        <Session name="session" onEnd={onEnd} />
                    </InPortal>
                    <GtkBox>{isShown && <OutPortal node={node} />}</GtkBox>
                </>
            );
        };

        const { rerender } = await render(<Hideable isShown />);
        const session = await screen.findByName("session");
        await userEvent.click(session);
        await rerender(<Hideable isShown={false} />);
        expect(session.getRoot()).toBeNull();
        expect(onEnd).not.toHaveBeenCalled();
        await rerender(<Hideable isShown />);
        expect(await screen.findByName("session")).toBe(session);
        expect(session).toHaveObjectProperty("label", "session 1");
    });

    it("gives its children the contexts around it", async () => {
        const Theme = createContext("none");
        const Themed = () => <GtkLabel name="themed" label={use(Theme)} />;

        const App = () => {
            const node = usePortalNode();

            return (
                <>
                    <Theme value="inner">
                        <InPortal node={node}>
                            <Themed />
                        </InPortal>
                    </Theme>
                    <Theme value="outer">
                        <OutPortal node={node} />
                    </Theme>
                </>
            );
        };

        await render(<App />);
        expect(await screen.findByName("themed")).toHaveObjectProperty("label", "inner");
    });
});

describe.each(layouts)("an InPortal $place", ({ Notes }) => {
    it("opens a dialog over the window that shows its children", async () => {
        const { rerender } = await render(<Notes shownIn="Main" />, { container: rootElement });
        const note = await screen.findByName("note");
        expect(note).toHaveObjectProperty("label", "In Main");
        await rerender(<Notes shownIn="Detached" />);
        expect(note).toHaveObjectProperty("label", "In Detached");
        await userEvent.click(await screen.findByName("delete"));
        const answer = await screen.findByName("answer");
        await findShownDialog(answer);
        expect(windowTitle(answer)).toBe("Detached");
    });

    it("takes an open dialog along to another window", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<Notes shownIn="Main" />, { container: rootElement });
            await userEvent.click(await screen.findByName("delete"));
            await findShownDialog(await screen.findByName("answer"));
            await rerender(<Notes shownIn="Detached" />);

            await waitFor(() => {
                expect(windowTitle(screen.getByName("answer"))).toBe("Detached");
            });
        });

        expect(criticals).toEqual([]);
    });

    it("opens a dialog once an OutPortal shows its children", async () => {
        const { rerender } = await render(
            <Notes shownIn={null}>
                <Question />
            </Notes>,
            { container: rootElement },
        );

        expect(screen.queryByName("answer")).toBeNull();

        await rerender(
            <Notes shownIn="Detached">
                <Question />
            </Notes>,
        );

        const answer = await screen.findByName("answer");
        await findShownDialog(answer);
        expect(windowTitle(answer)).toBe("Detached");
    });

    it("closes an open dialog while no OutPortal shows its children", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await render(<Notes shownIn="Main" />, { container: rootElement });
            await userEvent.click(await screen.findByName("delete"));
            const answer = await screen.findByName("answer");
            await findShownDialog(answer);
            await userEvent.click(answer);
            await rerender(<Notes shownIn={null} />);

            await waitFor(() => {
                expect(answer.getMapped()).toBe(false);
            });

            await rerender(<Notes shownIn="Main" />);
            expect(await screen.findByName("answer")).toBe(answer);
            await findShownDialog(answer);
            expect(answer).toHaveObjectProperty("label", "Answered 1");
        });

        expect(criticals).toEqual([]);
    });

    it("gives a window it opens the window that shows its children as its parent", async () => {
        const ui = (shownIn: string) => (
            <Notes shownIn={shownIn}>
                <GtkBox>
                    <GtkWindow title="Tools" />
                </GtkBox>
            </Notes>
        );

        const { rerender } = await render(ui("Main"), { container: rootElement });

        const parentTitle = () =>
            Gtk.Window.listToplevels()
                .filter((toplevel) => toplevel instanceof Gtk.Window)
                .find((toplevel) => toplevel.getTitle() === "Tools")
                ?.getTransientFor()
                ?.getTitle();

        expect(parentTitle()).toBe("Main");
        await rerender(ui("Detached"));
        expect(parentTitle()).toBe("Detached");
    });
});

it("renders a dialog without a parent widget yet while no OutPortal shows it", async () => {
    const dialog = createRef<Adw.Dialog>();

    const notes = (shownIn: string | null) => (
        <NotesBesideWindows shownIn={shownIn}>
            <AdwDialog ref={dialog} parent={null} onClosed={() => {}} />
        </NotesBesideWindows>
    );

    const { rerender } = await render(notes(null), { container: rootElement });
    expect(dialog.current?.getRoot()).toBeNull();
    await rerender(notes("Main"));
    expect(dialog.current === null ? null : windowTitle(dialog.current)).toBe("Main");
});

it("opens no dialog of an InPortal whose only OutPortal an Activity hides", async () => {
    const App = ({ isShown, isAsking }: { isShown: boolean; isAsking: boolean }) => {
        const node = usePortalNode();

        return (
            <AdwWindow title="Main" defaultWidth={600} defaultHeight={400}>
                <InPortal node={node}>{isAsking && <Question />}</InPortal>
                <Activity mode={isShown ? "visible" : "hidden"}>
                    <OutPortal node={node} />
                </Activity>
            </AdwWindow>
        );
    };

    const { rerender } = await render(<App isShown isAsking={false} />, { container: rootElement });
    await rerender(<App isShown={false} isAsking />);
    expect(screen.queryByName("answer")).toBeNull();
    await rerender(<App isShown isAsking />);
    const answer = await screen.findByName("answer");
    await findShownDialog(answer);
    expect(windowTitle(answer)).toBe("Main");
});
