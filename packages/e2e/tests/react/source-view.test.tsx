import * as Gtk from "@gtkx/gi/gtk";
import * as GtkSource from "@gtkx/gi/gtksource";
import { GtkSourceBuffer, type GtkSourceBufferProps, GtkSourceView } from "@gtkx/jsx/gtksource";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createRef, type ReactElement, type ReactNode, type RefObject } from "react";
import { describe, expect, it } from "vitest";
import { getSourceBuffer } from "../helpers/buffer-text.js";
import { expectNoBufferChangedOnReconcile } from "../helpers/text-buffer-view-render.js";

const COMPLETION_QUIT_FIXTURE = fileURLToPath(new URL("../fixtures/completion-quit.ts", import.meta.url));
const TSX_LOADER = new URL("../../../../scripts/register-workspace-loader.ts", import.meta.url).href;

const getLanguage = (id: string): GtkSource.Language | null => GtkSource.LanguageManager.getDefault().getLanguage(id);
const getScheme = (id: string): GtkSource.StyleScheme | null => GtkSource.StyleSchemeManager.getDefault().getScheme(id);

const buildLanguageSourceView = (
    ref: RefObject<GtkSource.View | null>,
    language: GtkSource.Language | null,
): ReactNode => <GtkSourceView ref={ref} buffer={<GtkSourceBuffer language={language}>code</GtkSourceBuffer>} />;

const renderSourceBuffer = async (buffer: ReactElement): Promise<GtkSource.Buffer> => {
    const ref = createRef<GtkSource.View>();
    await render(<GtkSourceView ref={ref} buffer={buffer} />);

    return getSourceBuffer(ref);
};

const renderJsLanguageSourceView = async (ref: RefObject<GtkSource.View | null>) => {
    const { rerender } = await render(buildLanguageSourceView(ref, getLanguage("js")));
    const buffer = getSourceBuffer(ref);
    expect(buffer.getLanguage()?.getId()).toBe("js");

    return { buffer, rerender };
};

const renderUndoableSourceViewAfterUserAction = async (
    ref: RefObject<GtkSource.View | null>,
    notify: Pick<GtkSourceBufferProps, "onNotifyCanUndo" | "onNotifyCanRedo">,
): Promise<GtkSource.Buffer> => {
    await render(<GtkSourceView ref={ref} buffer={<GtkSourceBuffer enableUndo {...notify} />} />);
    const buffer = getSourceBuffer(ref);
    await userEvent.type(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX), "text");

    return buffer;
};

describe("render - SourceView", () => {
    describe("basic rendering", () => {
        it("creates SourceView widget", async () => {
            const ref = createRef<GtkSource.View>();
            await render(<GtkSourceView ref={ref} />);
            expect(ref.current).toBeRooted();
        });

        it("sets initial text content via buffer children", async () => {
            const buffer = await renderSourceBuffer(<GtkSourceBuffer>Hello World</GtkSourceBuffer>);
            expect(buffer.getText(buffer.getStartIter(), buffer.getEndIter(), false)).toBe("Hello World");
            expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX)).toHaveDisplayValue("Hello World");
        });
    });

    describe("text content", () => {
        it("updates text when buffer children change", async () => {
            const ref = createRef<GtkSource.View>();

            function App({ text }: { text: string }) {
                return <GtkSourceView ref={ref} buffer={<GtkSourceBuffer>{text}</GtkSourceBuffer>} />;
            }

            const { rerender } = await render(<App text="Initial" />);
            expect(ref.current).toHaveDisplayValue("Initial");
            await rerender(<App text="Updated" />);
            expect(ref.current).toHaveDisplayValue("Updated");
        });
    });

    describe("undo/redo support", () => {
        it.each([
            ["sets enableUndo property", true],
            ["disables undo when enableUndo is false", false],
        ])("%s", async (_title, enableUndo) => {
            const buffer = await renderSourceBuffer(<GtkSourceBuffer enableUndo={enableUndo}>Content</GtkSourceBuffer>);
            expect(buffer).toHaveObjectProperty("enableUndo", enableUndo);
        });

        it("calls onNotifyCanUndo when undo state changes", async () => {
            const ref = createRef<GtkSource.View>();
            let notificationCount = 0;

            const onNotifyCanUndo = (): void => {
                notificationCount += 1;
            };

            await renderUndoableSourceViewAfterUserAction(ref, { onNotifyCanUndo });

            await waitFor(() => {
                expect(notificationCount).toBeGreaterThan(0);
            });
        });

        it("calls onNotifyCanRedo when redo state changes", async () => {
            const ref = createRef<GtkSource.View>();
            let notificationCount = 0;

            const onNotifyCanRedo = (): void => {
                notificationCount += 1;
            };

            const buffer = await renderUndoableSourceViewAfterUserAction(ref, { onNotifyCanRedo });
            buffer.undo();

            await waitFor(() => {
                expect(notificationCount).toBeGreaterThan(0);
            });
        });
    });

    describe("syntax highlighting", () => {
        it("sets language on the buffer", async () => {
            const buffer = await renderSourceBuffer(
                <GtkSourceBuffer language={getLanguage("js")}>const x = 1;</GtkSourceBuffer>,
            );

            expect(buffer.getLanguage()?.getId()).toBe("js");
        });

        it("sets styleScheme on the buffer", async () => {
            const buffer = await renderSourceBuffer(
                <GtkSourceBuffer styleScheme={getScheme("classic")}>text</GtkSourceBuffer>,
            );

            expect(buffer.getStyleScheme()?.getId()).toBe("classic");
        });

        it("sets highlightSyntax property", async () => {
            const buffer = await renderSourceBuffer(<GtkSourceBuffer highlightSyntax>text</GtkSourceBuffer>);
            expect(buffer).toHaveObjectProperty("highlightSyntax", true);
        });

        it("highlightSyntax can be explicitly disabled with language", async () => {
            const buffer = await renderSourceBuffer(
                <GtkSourceBuffer language={getLanguage("js")} highlightSyntax={false}>
                    const x = 1;
                </GtkSourceBuffer>,
            );

            expect(buffer).toHaveObjectProperty("highlightSyntax", false);
        });
    });

    describe("additional buffer props", () => {
        it("sets highlightMatchingBrackets property", async () => {
            const buffer = await renderSourceBuffer(
                <GtkSourceBuffer highlightMatchingBrackets={false}>()</GtkSourceBuffer>,
            );

            expect(buffer).toHaveObjectProperty("highlightMatchingBrackets", false);
        });

        it("highlightMatchingBrackets defaults to true", async () => {
            const buffer = await renderSourceBuffer(<GtkSourceBuffer>()</GtkSourceBuffer>);
            expect(buffer).toHaveObjectProperty("highlightMatchingBrackets", true);
        });

        it("sets implicitTrailingNewline property to false", async () => {
            const buffer = await renderSourceBuffer(
                <GtkSourceBuffer implicitTrailingNewline={false}>no newline</GtkSourceBuffer>,
            );

            expect(buffer).toHaveObjectProperty("implicitTrailingNewline", false);
        });

        it("sets implicitTrailingNewline property to true", async () => {
            const buffer = await renderSourceBuffer(
                <GtkSourceBuffer implicitTrailingNewline>with newline</GtkSourceBuffer>,
            );

            expect(buffer).toHaveObjectProperty("implicitTrailingNewline", true);
        });
    });

    describe("callbacks", () => {
        it("calls onChanged when text changes programmatically", async () => {
            const changedBuffers: GtkSource.Buffer[] = [];

            const onChanged = (buffer: GtkSource.Buffer): void => {
                changedBuffers.push(buffer);
            };

            const buffer = await renderSourceBuffer(<GtkSourceBuffer onChanged={onChanged} />);
            buffer.setText("New text", -1);

            await waitFor(() => {
                expect(changedBuffers).toContain(buffer);
            });
        });

        it("does not call onChanged during React reconciliation", async () => {
            await expectNoBufferChangedOnReconcile((onChanged, text) => (
                <GtkSourceView buffer={<GtkSourceBuffer onChanged={onChanged}>{text}</GtkSourceBuffer>} />
            ));
        });

        it("calls onCursorMoved when cursor position changes", async () => {
            let cursorMoveCount = 0;

            const onCursorMoved = (): void => {
                cursorMoveCount += 1;
            };

            const buffer = await renderSourceBuffer(
                <GtkSourceBuffer onCursorMoved={onCursorMoved}>Some text here</GtkSourceBuffer>,
            );

            const iter = buffer.getIterAtOffset(5);
            buffer.placeCursor(iter);

            await waitFor(() => {
                expect(cursorMoveCount).toBeGreaterThan(0);
            });
        });

        it("calls onHighlightUpdated when highlighting updates", async () => {
            let highlightUpdateCount = 0;

            const onHighlightUpdated = (): void => {
                highlightUpdateCount += 1;
            };

            const buffer = await renderSourceBuffer(
                <GtkSourceBuffer language={getLanguage("js")} onHighlightUpdated={onHighlightUpdated}>
                    const x = 1;
                </GtkSourceBuffer>,
            );

            buffer.setText("function foo() { return 42; }", -1);

            await waitFor(() => {
                expect(highlightUpdateCount).toBeGreaterThan(0);
            });
        });

        it("removes callback when the prop is removed", async () => {
            const ref = createRef<GtkSource.View>();
            let changeCount = 0;

            const onChanged = (): void => {
                changeCount += 1;
            };

            function App({ hasCallback }: { hasCallback: boolean }) {
                return (
                    <GtkSourceView
                        ref={ref}
                        buffer={<GtkSourceBuffer onChanged={hasCallback ? onChanged : undefined} />}
                    />
                );
            }

            const { rerender } = await render(<App hasCallback={true} />);
            const buffer = getSourceBuffer(ref);
            buffer.setText("Change 1", -1);

            await waitFor(() => {
                expect(changeCount).toBeGreaterThan(0);
            });

            const callCountBeforeRemoval = changeCount;
            await rerender(<App hasCallback={false} />);
            buffer.setText("Change 2", -1);
            expect(changeCount).toBe(callCountBeforeRemoval);
        });
    });

    describe("dynamic updates", () => {
        it("updates language when prop changes", async () => {
            const ref = createRef<GtkSource.View>();
            const { buffer, rerender } = await renderJsLanguageSourceView(ref);
            await rerender(buildLanguageSourceView(ref, getLanguage("python")));
            expect(buffer.getLanguage()?.getId()).toBe("python");
        });

        it("updates styleScheme when prop changes", async () => {
            const ref = createRef<GtkSource.View>();

            function App({ scheme }: { scheme: GtkSource.StyleScheme | null }) {
                return (
                    <GtkSourceView ref={ref} buffer={<GtkSourceBuffer styleScheme={scheme}>code</GtkSourceBuffer>} />
                );
            }

            const { rerender } = await render(<App scheme={getScheme("classic")} />);
            const buffer = getSourceBuffer(ref);
            expect(buffer.getStyleScheme()?.getId()).toBe("classic");
            await rerender(<App scheme={getScheme("tango")} />);
            expect(buffer.getStyleScheme()?.getId()).toBe("tango");
        });

        it("removes language when set to null", async () => {
            const ref = createRef<GtkSource.View>();
            const { buffer, rerender } = await renderJsLanguageSourceView(ref);
            await rerender(buildLanguageSourceView(ref, null));
            expect(buffer.getLanguage()).toBeNull();
        });
    });

    describe("search", () => {
        it("resolves forward and backward searches with whether they found a match", async () => {
            const buffer = await renderSourceBuffer(<GtkSourceBuffer>alpha beta gamma</GtkSourceBuffer>);

            const search = async (pattern: string): Promise<(string | false)[]> => {
                const settings = GtkSource.SearchSettings.new();
                settings.setSearchText(pattern);
                const context = GtkSource.SearchContext.new(buffer, settings);
                const forward = await context.forwardAsync(buffer.getStartIter());
                const backward = await context.backwardAsync(buffer.getEndIter());

                return [forward, backward].map(([found, matchStart, matchEnd]) =>
                    found ? buffer.getText(matchStart, matchEnd, false) : false,
                );
            };

            expect(await search("beta")).toEqual(["beta", "beta"]);
            expect(await search("delta")).toEqual([false, false]);
        });
    });

    describe("quit", () => {
        const quitAfterCompletion = (...args: string[]) =>
            promisify(execFile)(
                process.execPath,
                [...process.execArgv, "--import", TSX_LOADER, COMPLETION_QUIT_FIXTURE, ...args],
                {
                    env: { ...process.env, G_DEBUG: "fatal-criticals" },
                    timeout: 30_000,
                },
            );

        it("releases a completion context before the buffer it completes when the app quits", async () => {
            const { stderr } = await quitAfterCompletion();
            expect(stderr).not.toContain("CRITICAL");
        });

        it("releases a completion context before a source view the app still holds when it quits", async () => {
            const { stderr } = await quitAfterCompletion("--hold-view");
            expect(stderr).not.toContain("CRITICAL");
        });
    });
});

describe("mark attributes", () => {
    it("returns the attributes and the priority set for a category", () => {
        const view = new GtkSource.View();
        const attributes = new GtkSource.MarkAttributes();
        view.setMarkAttributes("note", attributes, 7);
        const [found, priority] = view.getMarkAttributes("note");
        expect(found).toBe(attributes);
        expect(priority).toBe(7);
    });
});

describe("regions", () => {
    it("lists the text of each subregion in order", () => {
        const buffer = new GtkSource.Buffer();
        buffer.setText("one two three", -1);
        const region = GtkSource.Region.new(buffer);
        region.addSubregion(buffer.getIterAtOffset(0), buffer.getIterAtOffset(3));
        region.addSubregion(buffer.getIterAtOffset(8), buffer.getIterAtOffset(13));
        const parts: string[] = [];
        const iter = region.getStartRegionIter();

        while (!iter.isEnd()) {
            const [, start, end] = iter.getSubregion();
            parts.push(buffer.getText(start, end, false));
            iter.next();
        }

        expect(parts).toEqual(["one", "three"]);
    });
});
