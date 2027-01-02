import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import * as GtkSource from "@gtkx/gi/gtksource";
import { GtkScrolledWindow, GtkTextTag } from "@gtkx/jsx/gtk";
import {
    GtkSourceBuffer,
    GtkSourceMark,
    GtkSourceMarkAttributes,
    GtkSourceView,
    type GtkSourceViewProps,
} from "@gtkx/jsx/gtksource";
import { isNativeHandleAlive } from "@gtkx/runtime/internal";
import { render, screen, screenshot, userEvent, waitFor } from "@gtkx/testing";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { decodePng } from "../../../testing/tests/png-helpers.js";
import { frames } from "../helpers/frames.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

const LEFT = Gtk.TextWindowType.LEFT;
const FIRST = GtkSource.GutterRendererAlignmentMode.FIRST;

const renderSourceView = async (props: Partial<GtkSourceViewProps>) => {
    const result = await render(<GtkSourceView name="view" {...props} />);

    return { ...result, view: screen.getByName("view", { as: GtkSource.View }) };
};

describe.runIf(future.v3UseGlitter)("the gutter of a GtkSourceView", () => {
    it("lets go of the view that showed line numbers", async () => {
        const { rerender } = await render(<GtkSourceView name="view" showLineNumbers />);
        await frames(screen.getByName("view"), 2);
        const witness = finalizationWitness(screen.getByName("view"));
        await rerender(null);
        await gcUntil(() => !isNativeHandleAlive(witness));
        expect(isNativeHandleAlive(witness)).toBe(false);
    });

    it("gives an icon renderer a width", async () => {
        const { view } = await renderSourceView({ showLineNumbers: true });
        const renderer = new GtkSource.GutterRendererPixbuf();
        renderer.setIconName("media-playback-start-symbolic");
        view.getGutter(LEFT).insert(renderer, 1);
        await frames(view, 2);
        expect(renderer.getWidth()).toBeGreaterThan(0);
    });

    it("asks a renderer for no line that is hidden", async () => {
        const { view } = await renderSourceView({
            buffer: (
                <GtkSourceBuffer>
                    {"1\n2\n"}
                    <GtkTextTag invisible>{"3\n4\n"}</GtkTextTag>
                    {"5\n6"}
                </GtkSourceBuffer>
            ),
        });

        const asked = new Set<number>();
        const renderer = new GtkSource.GutterRendererText({ widthRequest: 20 });
        renderer.connect("query-data", (_lines, line) => asked.add(line + 1));
        view.getGutter(LEFT).insert(renderer, 0);
        await frames(view, 2);
        expect([...asked]).toEqual([1, 2, 5, 6]);
    });

    it.each<[string, Partial<GtkSourceViewProps>]>([
        ["above", { pixelsAboveLines: 24 }],
        ["below", { pixelsBelowLines: 24 }],
    ])("places a line number beside its text when there is space %s the lines", async (_side, space) => {
        const { view } = await renderSourceView({ buffer: <GtkSourceBuffer>{"one\ntwo"}</GtkSourceBuffer>, ...space });
        const centers: number[] = [];
        const renderer = new GtkSource.GutterRendererText({ widthRequest: 20, alignmentMode: FIRST });

        renderer.connect("query-data", (lines, line) => {
            if (lines instanceof GtkSource.GutterLines) {
                const [y, height] = lines.getLineExtent(line, FIRST);
                centers[line] = y + height / 2;
            }
        });

        view.getGutter(LEFT).insert(renderer, 0);
        await frames(view, 2);
        renderer.queueDraw();
        await frames(view, 2);
        const [, second] = view.getBuffer().getIterAtLine(1);
        const text = view.getIterLocation(second);
        expect(centers[1]).toBe(text.y + text.height / 2);
    });

    it("asks for the tooltip of a line mark under the pointer", async () => {
        const onQueryTooltipText = vi.fn(() => "Bookmark");

        const { view } = await renderSourceView({
            valign: Gtk.Align.START,
            showLineMarks: true,
            markAttributes: (
                <GtkSourceMarkAttributes
                    category="bookmark"
                    iconName="user-bookmarks-symbolic"
                    onQueryTooltipText={onQueryTooltipText}
                />
            ),
            buffer: (
                <GtkSourceBuffer>
                    <GtkSourceMark category="bookmark" />
                    one
                </GtkSourceBuffer>
            ),
        });

        await frames(view, 2);
        await userEvent.hover(view.getGutter(LEFT).getLastChild() ?? view);

        await waitFor(() => {
            expect(onQueryTooltipText).toHaveBeenCalled();
        });
    });

    it("shows the new icon of a mark", async () => {
        const editor = (iconName: string): ReactNode => (
            <GtkSourceView
                name="view"
                showLineMarks
                cursorVisible={false}
                markAttributes={<GtkSourceMarkAttributes category="breakpoint" iconName={iconName} />}
                buffer={
                    <GtkSourceBuffer>
                        <GtkSourceMark category="breakpoint" />
                        one
                    </GtkSourceBuffer>
                }
            />
        );

        const { rerender } = await render(editor("media-record-symbolic"));
        const view = screen.getByName("view", { as: GtkSource.View });

        const capture = async () => {
            await frames(view, 2);

            return decodePng((await screenshot(view)).data).pixels;
        };

        const before = await capture();
        await rerender(editor("list-add-symbolic"));
        await expect(capture()).resolves.not.toEqual(before);
    });
});

describe.runIf(future.v3UseGlitter)("the completion of a GtkSourceView", () => {
    it("has the buffer of the view", async () => {
        const { view } = await renderSourceView({});
        expect(view.getCompletion().buffer).toBe(view.getBuffer());
    });

    it.each([
        ["Café", "café"],
        ["Список", "с"],
    ])("matches the proposal %s with what the user types", (proposal, typed) => {
        expect(GtkSource.Completion.fuzzyMatch(proposal, typed)[0]).toBe(true);
    });

    it("tells when typing opens its list and Escape closes it", async () => {
        const language = GtkSource.LanguageManager.getDefault().getLanguage("c");
        const { view } = await renderSourceView({ buffer: <GtkSourceBuffer language={language} /> });
        const completion = view.getCompletion();
        completion.addProvider(new GtkSource.CompletionSnippets());
        const onShow = vi.fn();
        const onHide = vi.fn();
        completion.connect("show", onShow);
        completion.connect("hide", onHide);
        await userEvent.type(view, "gpl");

        await waitFor(() => {
            expect(onShow).toHaveBeenCalled();
        });

        onHide.mockClear();
        await userEvent.keyboard(view, "{Escape}");

        await waitFor(() => {
            expect(onHide).toHaveBeenCalled();
        });
    });

    it("opens its list at a word that is at the right edge of a view with gutters", async () => {
        const language = GtkSource.LanguageManager.getDefault().getLanguage("c");

        await render(
            <GtkScrolledWindow>
                <GtkSourceView
                    name="view"
                    showLineNumbers
                    buffer={<GtkSourceBuffer language={language}>{`${"-".repeat(1000)} `}</GtkSourceBuffer>}
                />
            </GtkScrolledWindow>,
        );

        const view = screen.getByName("view", { as: GtkSource.View });
        view.setGutter(Gtk.TextWindowType.TOP, new Gtk.Label({ label: "Top" }));
        view.getCompletion().addProvider(new GtkSource.CompletionSnippets());
        view.scrollMarkOnscreen(view.getBuffer().getInsert());
        await frames(view, 2);
        await userEvent.type(view, "gpl");
        const proposal = await screen.findByText("gpl3");
        const [, word] = proposal.getAncestor(Gtk.Popover)?.getPointingTo() ?? [];
        const text = view.getIterLocation(view.getBuffer().getIterAtOffset(1001));
        const [x, y] = view.bufferToWindowCoords(Gtk.TextWindowType.WIDGET, text.x, text.y);
        expect(word).toMatchObject({ x, y });
    });
});

describe.runIf(future.v3UseGlitter)("the matches of a GtkSourceSearchContext", () => {
    it("have the style that the app gives them", () => {
        const scheme = GtkSource.StyleSchemeManager.getDefault().getScheme("Adwaita");
        const style = scheme?.getStyle("def:comment") ?? null;
        const buffer = new GtkSource.Buffer({ text: "a needle", styleScheme: scheme });
        const settings = new GtkSource.SearchSettings({ searchText: "needle" });
        const context = GtkSource.SearchContext.new(buffer, settings);
        context.setMatchStyle(style);
        const colors: (string | undefined)[] = [];

        buffer.getTagTable().foreach((tag) => {
            colors.push(tag.foregroundRgba?.toString());
        });

        expect(style).not.toBeNull();
        expect(colors).toEqual(["rgb(119,118,123)"]);
    });
});
