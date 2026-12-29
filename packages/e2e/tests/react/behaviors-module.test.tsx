import "../fixtures/flow-box-selection.js";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkFlowBox,
    GtkLabel,
    GtkMediaFile,
    GtkShortcut,
    GtkShortcutController,
    GtkShortcutTrigger,
    GtkVideo,
} from "@gtkx/jsx/gtk";
import { render, screen } from "@gtkx/testing";
import { fileURLToPath } from "node:url";
import { Component, createRef, memo, type ReactNode, useLayoutEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Crate, CrateElement, createdLids, OpenCrateElement } from "../fixtures/crate.js";
import {
    BookElement,
    CornerShelfElement,
    initializedLeaves,
    type Leaf,
    LeafElement,
    TaggedElement,
} from "../fixtures/declared-props.js";
import { Plot, PlotElement } from "../fixtures/plot.js";
import { events, Reel, ReelElement, ShotElement } from "../fixtures/reel.js";
import { REFUSED_NAME, Shelf, ShelfElement } from "../fixtures/shelf.js";

const shelfRef = createRef<Shelf>();

const LayoutEffect = ({ onLayout }: { onLayout: () => void }): ReactNode => {
    useLayoutEffect(onLayout);

    return null;
};

const shelf = (labels: string[], refused?: string) => (
    <ShelfElement ref={shelfRef}>
        {labels.map((label) => (
            <GtkLabel key={label} label={label} name={label === refused ? REFUSED_NAME : label} />
        ))}
    </ShelfElement>
);

const shelfLabels = (): string[] => {
    const labels: string[] = [];

    for (let child = shelfRef.current?.getFirstChild() ?? null; child !== null; child = child.getNextSibling()) {
        if (child instanceof Gtk.Label) {
            labels.push(child.getLabel());
        }
    }

    return labels;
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

it("applies behaviors that a module exports beside its element", async () => {
    await render(
        <PlotElement
            accessibleRole={Gtk.AccessibleRole.IMG}
            accessibleLabel="Visits"
            labels={["Mon", "Tue"]}
            vexpand
        />,
    );

    expect(screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Visits", as: Plot }).labels).toEqual(["Mon", "Tue"]);
});

it("renders the component configured for the parent type of a registered class", async () => {
    await render(<PlotElement accessibleRole={Gtk.AccessibleRole.IMG} accessibleLabel="Visits" />);
    expect(screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Visits" }).getTooltipText()).toBe("Visits");
});

describe("a behavior hook that throws while React commits", () => {
    it.each([
        ["attaching a child React inserts", ["A"], ["A", "B"], "B"],
        ["re-attaching the children after one React inserts", ["A", "B"], ["X", "A", "B"], "A"],
    ])("reaches the nearest error boundary once for %s", async (_name, before, failing, refused) => {
        const onCaughtError = vi.fn();
        const { rerender } = await render(<Boundary>{shelf(before)}</Boundary>, { onCaughtError });
        await rerender(<Boundary>{shelf(failing, refused)}</Boundary>);
        expect(screen.getByText("Recovered")).toBeVisible();
        await rerender(<GtkLabel label="Again" />);
        expect(screen.getByText("Again")).toBeVisible();
        expect(onCaughtError).toHaveBeenCalledOnce();
    });

    it("finishes the commit when re-attaching the children React moves throws", async () => {
        const onLayout = vi.fn();
        const { rerender } = await render(shelf(["A", "B", "C"]));

        await expect(
            rerender(
                <>
                    {shelf(["C", "A", "B"], "A")}
                    <LayoutEffect onLayout={onLayout} />
                </>,
            ),
        ).rejects.toThrow();

        expect(onLayout).toHaveBeenCalledOnce();
        expect(shelfLabels()).toEqual(["C", "B"]);
        await rerender(shelf(["C", "B"]));
        expect(shelfLabels()).toEqual(["C", "B"]);
    });
});

describe("a behavior's init hook", () => {
    beforeEach(() => {
        events.length = 0;
        initializedLeaves.length = 0;
    });

    it("runs once, before the first update", async () => {
        const { rerender } = await render(<ShotElement name="shot" start={5} />);
        expect(events).toEqual(["init shot", "update shot at 5", "committed shot at 5"]);
        await rerender(<ShotElement name="shot" start={8} />);
        expect(events.filter((event) => event.startsWith("init"))).toEqual(["init shot"]);
    });

    it("runs for each object a parent creates for an element", async () => {
        const book = (owners: string[]) => (
            <BookElement>
                {owners.map((owner) => (
                    <LeafElement key={owner} owner={owner}>
                        <GtkLabel label={owner} />
                    </LeafElement>
                ))}
            </BookElement>
        );

        const { rerender } = await render(book(["Ann"]));
        await rerender(book(["Ann", "Bob"]));
        expect(initializedLeaves).toEqual(["Ann", "Bob"]);
    });
});

describe("a behavior's committed hook", () => {
    beforeEach(() => {
        events.length = 0;
    });

    it("runs after the commit writes the element's props and before its layout effects", async () => {
        const shot = (start: number) => (
            <>
                <ShotElement name="shot" start={start} />
                <LayoutEffect
                    onLayout={() => {
                        events.push("layout effect");
                    }}
                />
            </>
        );

        const { rerender } = await render(shot(0));
        events.length = 0;
        await rerender(shot(5));
        expect(events).toEqual(["update shot at 0", "committed shot at 5", "layout effect"]);
    });

    it("lets the first call apply the writes the commit made to every element", async () => {
        const reelRef = createRef<Reel>();

        const reel = (offset: number) => (
            <ReelElement ref={reelRef}>
                {Array.from({ length: 20 }, (_, index) => (
                    <ShotElement key={index} name={`shot ${index}`} start={offset + index * 10} />
                ))}
            </ReelElement>
        );

        const { rerender } = await render(reel(0));
        const applied = reelRef.current?.applied.length ?? 0;
        await rerender(reel(5));

        expect(reelRef.current?.applied.slice(applied)).toEqual([
            Array.from({ length: 20 }, (_, index) => 5 + index * 10),
        ]);
    });

    it("runs once for each element the commit created, updated or changed the children of, and for no other", async () => {
        const Untouched = memo(() => <ShotElement name="untouched" start={1} />);

        const reel = (shots: [string, number][], tooltip: string) => (
            <>
                <ReelElement name="reel">
                    {shots.map(([name, start]) => (
                        <ShotElement key={name} name={name} start={start} tooltipText={tooltip} />
                    ))}
                </ReelElement>
                <Untouched />
            </>
        );

        const { rerender } = await render(
            reel(
                [
                    ["moved", 0],
                    ["kept", 10],
                    ["removed", 20],
                ],
                "Before",
            ),
        );

        events.length = 0;

        await rerender(
            reel(
                [
                    ["added", 30],
                    ["kept", 15],
                    ["moved", 0],
                ],
                "After",
            ),
        );

        expect(events.filter((event) => event.startsWith("committed")).toSorted()).toEqual([
            "committed added at 30",
            "committed kept at 15",
            "committed moved at 0",
            "committed reel",
        ]);
    });

    it("lets an element act on the children React places with it", async () => {
        const flowBoxRef = createRef<Gtk.FlowBox>();

        const flowBox = (chosenIndex: number) => (
            <GtkFlowBox ref={flowBoxRef} chosenIndex={chosenIndex}>
                {["One", "Two", "Three"].map((label) => (
                    <GtkLabel key={label} label={label} />
                ))}
            </GtkFlowBox>
        );

        const selectedIndices = () => flowBoxRef.current?.getSelectedChildren().map((child) => child.getIndex());
        const { rerender } = await render(flowBox(2));
        expect(selectedIndices()).toEqual([2]);
        await rerender(flowBox(0));
        expect(selectedIndices()).toEqual([0]);
    });

    it("reaches the nearest error boundary when it throws for an element React mounts", async () => {
        const onCaughtError = vi.fn();

        await render(
            <Boundary>
                <ShotElement name="refused" isRefused />
            </Boundary>,
            { onCaughtError },
        );

        expect(screen.getByText("Recovered")).toBeVisible();
        expect(onCaughtError).toHaveBeenCalledOnce();
    });

    it("fails the commit when it throws for an element React updates", async () => {
        const { rerender } = await render(<ShotElement name="refused" start={0} />);
        await expect(rerender(<ShotElement name="refused" start={1} isRefused />)).rejects.toThrow();
    });
});

describe("props that elements.config declares construct-only", () => {
    it("refuses a change to one after the element is created", async () => {
        const { rerender } = await render(<TaggedElement code={1} />);
        await expect(rerender(<TaggedElement code={2} />)).rejects.toThrow();
    });

    it("reach the container that creates the object of a lazy element", async () => {
        const leaf = createRef<Leaf>();

        await render(
            <BookElement>
                <LeafElement ref={leaf} owner="Ann">
                    <GtkLabel label="Page" />
                </LeafElement>
            </BookElement>,
        );

        expect(leaf.current?.owner).toBe("Ann");
    });

    it("leave a built-in type the construct-only props it declares itself", async () => {
        const trigger = createRef<Gtk.ShortcutTrigger>();

        await render(
            <GtkBox
                controllers={
                    <GtkShortcutController>
                        <GtkShortcut trigger={<GtkShortcutTrigger ref={trigger} accelerator="F5" />} />
                    </GtkShortcutController>
                }
            />,
        );

        expect(trigger.current?.toString()).toBe("F5");
    });
});

describe("a type that elements.config marks factory", () => {
    it("passes its behaviors to its subtypes", async () => {
        await expect(
            render(
                <CornerShelfElement>
                    <GtkLabel name={REFUSED_NAME} label="Refused" />
                </CornerShelfElement>,
            ),
        ).rejects.toThrow();
    });
});

describe("the create hook of a behavior", () => {
    beforeEach(() => {
        createdLids.length = 0;
    });

    it("replaces the one of a built-in element, whose props are then applied", async () => {
        const media = createRef<Gtk.MediaFile>();
        const file = Gio.File.newForPath(fileURLToPath(new URL("../fixtures/silent.webm", import.meta.url)));
        await render(<GtkVideo mediaStream={<GtkMediaFile ref={media} file={file} />} />);
        expect(media.current?.getFile()?.getPath()).toBe(file.getPath());
    });

    it("leaves a prop of the built-in element that it does not list free to change", async () => {
        const media = createRef<Gtk.MediaFile>();

        const video = (inputStream: Gio.InputStream) => (
            <GtkVideo mediaStream={<GtkMediaFile ref={media} inputStream={inputStream} />} />
        );

        const first = Gio.MemoryInputStream.newFromBytes(new GLib.Bytes([0]));
        const second = Gio.MemoryInputStream.newFromBytes(new GLib.Bytes([1]));
        const { rerender } = await render(video(first));
        const created = media.current;
        await rerender(video(second));
        expect(media.current).toBe(created);
        expect(created?.getInputStream()).toBe(second);
    });

    it("receives the object of an element in a custom prop that an attach hook claims", async () => {
        const crate = createRef<Crate>();
        const lid = createRef<Gtk.Label>();
        await render(<OpenCrateElement ref={crate} lid={<GtkLabel ref={lid} label="Lid" />} />);
        expect(crate.current?.builtWith).toBe(lid.current);
        expect(crate.current?.getFirstChild()).toBe(lid.current);
    });

    it("does not receive an element in a custom prop that no attach hook claims, which throws", async () => {
        await expect(render(<CrateElement lid={<GtkLabel label="Lid" />} />)).rejects.toThrow();
        expect(createdLids).not.toHaveLength(0);
        expect(createdLids.every((lid) => lid === undefined)).toBe(true);
    });

    it("receives an object given to a custom prop it lists", async () => {
        const crate = createRef<Crate>();
        const lid = new Gtk.Label({ label: "Lid" });
        await render(<CrateElement ref={crate} lid={lid} />);
        expect(crate.current?.builtWith).toBe(lid);
    });
});
