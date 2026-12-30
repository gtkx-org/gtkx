import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkEntry, GtkGLArea, GtkLabel, GtkPaned, GtkWindow } from "@gtkx/jsx/gtk";
import { InPortal, OutPortal, usePortalNode } from "@gtkx/react";
import { render, screen, userEvent } from "@gtkx/testing";
import { Activity, createContext, StrictMode, use, useEffect, useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

type SessionProps = { name: string; onStart?: (name: string) => void; onEnd?: (name: string) => void };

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
