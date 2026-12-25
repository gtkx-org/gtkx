import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwHeaderBar,
    AdwNavigationPage,
    AdwNavigationView,
    AdwPreferencesDialog,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwPreferencesWindow,
    AdwToolbarView,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { Activity, createRef, type ReactNode, useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

type SubpageProps = { title: string; tag?: string; onPopped?: (() => void) | undefined };
type SettingsProps = { isOpen?: boolean; children?: ReactNode };

const dialog = createRef<Adw.PreferencesDialog>();

const Subpage = ({ title, tag, onPopped }: SubpageProps): ReactNode => (
    <AdwNavigationPage title={title} tag={tag} onPopped={onPopped}>
        <AdwToolbarView top={<AdwHeaderBar />}>
            <GtkLabel label={`About ${title}`} />
        </AdwToolbarView>
    </AdwNavigationPage>
);

const Settings = ({ isOpen = true, children }: SettingsProps): ReactNode => (
    <AdwWindow title="Main" defaultWidth={600} defaultHeight={500}>
        {isOpen && (
            <AdwPreferencesDialog ref={dialog} title="Settings" onClosed={() => {}}>
                <AdwPreferencesPage title="General">
                    <AdwPreferencesGroup>
                        <GtkLabel label="Members" />
                    </AdwPreferencesGroup>
                </AdwPreferencesPage>
                {children}
            </AdwPreferencesDialog>
        )}
    </AdwWindow>
);

const Members = ({ initial, onPopped }: { initial: string[]; onPopped?: (title: string) => void }): ReactNode => {
    const [open, setOpen] = useState(initial);

    return (
        <Settings>
            {open.map((title) => (
                <Subpage
                    key={title}
                    title={title}
                    onPopped={() => {
                        onPopped?.(title);
                        setOpen((current) => current.filter((other) => other !== title));
                    }}
                />
            ))}
        </Settings>
    );
};

const renderSettings = (element: ReactNode, areAnimationsEnabled = false) =>
    render(element, { container: rootElement, areAnimationsEnabled });

const findView = (title: string): Adw.NavigationView => {
    const view = screen.getByText(`About ${title}`).getAncestor(Adw.NavigationView);

    if (!(view instanceof Adw.NavigationView)) {
        throw new Error("The subpage is not in a navigation view");
    }

    return view;
};

const subpageTitles = (title: string): string[] =>
    [...findView(title).getNavigationStack()]
        .slice(1)
        .map((page) => (page instanceof Adw.NavigationPage ? page.getTitle() : ""));

const shownPage = (): string => {
    const page = screen.getByText(/^(About .*|Members)$/).getAncestor(Adw.NavigationPage);

    return page instanceof Adw.NavigationPage ? page.getTitle() : "";
};

describe("the subpages of a preferences dialog", () => {
    it("shows a page rendered as a child while it is mounted", async () => {
        const criticals = await collectCriticals(async () => {
            const { rerender } = await renderSettings(<Settings />);
            await rerender(
                <Settings>
                    <Subpage title="Ada" />
                </Settings>,
            );
            expect(screen.getByText("About Ada")).toBeVisible();
            expect(screen.queryByText("Members")).toBeNull();

            await rerender(<Settings />);
            expect(screen.getByText("Members")).toBeVisible();
            expect(screen.queryByText("About Ada")).toBeNull();
        });

        expect(criticals).toEqual([]);
    });

    it("stacks pages in render order and tells each one when the user goes back", async () => {
        await renderSettings(<Members initial={["Ada", "Grace"]} />);
        expect(subpageTitles("Grace")).toEqual(["Ada", "Grace"]);

        await userEvent.keyboard("{Escape}");
        expect(subpageTitles("Ada")).toEqual(["Ada"]);
        expect(shownPage()).toBe("Ada");

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Back" }));
        expect(screen.getByText("Members")).toBeVisible();
        expect(dialog.current?.getMapped()).toBe(true);
    });

    it("does not report a page that another one covers or that the app takes away", async () => {
        const onPopped = vi.fn();
        const { rerender } = await renderSettings(
            <Settings>
                <Subpage key="ada" title="Ada" onPopped={onPopped} />
            </Settings>,
        );
        await rerender(
            <Settings>
                <Subpage key="ada" title="Ada" onPopped={onPopped} />
                <Subpage key="grace" title="Grace" onPopped={onPopped} />
            </Settings>,
        );
        await rerender(
            <Settings>
                <Subpage key="ada" title="Ada" onPopped={onPopped} />
            </Settings>,
        );
        await rerender(<Settings />);

        expect(onPopped).not.toHaveBeenCalled();
    });

    it("reports every page that one pop closes", async () => {
        const popped: string[] = [];
        await renderSettings(<Members initial={["Ada", "Grace"]} onPopped={(title) => popped.push(title)} />);
        const view = findView("Grace");
        const [first] = [...view.getNavigationStack()];

        await act(() => {
            if (first instanceof Adw.NavigationPage) {
                view.popToPage(first);
            }
        });

        expect(popped.sort()).toEqual(["Ada", "Grace"]);
    });

    it("keeps the stack in render order when pages come, move and go below the top", async () => {
        const pages = (...titles: string[]): ReactNode => (
            <Settings>
                {titles.map((title) => (
                    <Subpage key={title} title={title} />
                ))}
            </Settings>
        );
        const criticals = await collectCriticals(async () => {
            const { rerender } = await renderSettings(pages("A", "C"));
            await rerender(pages("A", "B", "C"));
            expect(subpageTitles("C")).toEqual(["A", "B", "C"]);
            expect(shownPage()).toBe("C");

            await rerender(pages("C", "A", "B"));
            expect(subpageTitles("B")).toEqual(["C", "A", "B"]);
            expect(shownPage()).toBe("B");

            await rerender(pages("C", "B"));
            expect(subpageTitles("B")).toEqual(["C", "B"]);
            expect(shownPage()).toBe("B");
        });

        expect(criticals).toEqual([]);
    });

    it("replaces a page with another one of the same tag", async () => {
        const page = (title: string): ReactNode => (
            <Settings>
                <Subpage key={title} title={title} tag="member" />
            </Settings>
        );
        const criticals = await collectCriticals(async () => {
            const { rerender } = await renderSettings(page("Ada"), true);
            await waitFor(() => {
                expect(screen.getByText("About Ada")).toBeVisible();
            });
            await rerender(page("Grace"));
            expect(subpageTitles("Grace")).toEqual(["Grace"]);
        });

        expect(criticals).toEqual([]);
    });

    it.each([
        { by: "the user goes back", pop: () => act(() => void dialog.current?.popSubpage()) },
        { by: "the app stops rendering it", pop: (close: () => Promise<void>) => close() },
    ])("keeps the content of a page until it has slid out when $by", async ({ pop }) => {
        const settings = (isOpen: boolean): ReactNode => (
            <Settings>{isOpen && <Subpage title="Ada" onPopped={() => void rerender(settings(false))} />}</Settings>
        );
        const { rerender } = await renderSettings(settings(true), true);
        const content = await screen.findByText("About Ada");
        const page = content.getAncestor(Adw.NavigationPage);
        const isKept = new Promise<boolean>((resolve) => {
            content.once("unmap", () => {
                resolve(page !== null && content.isAncestor(page));
            });
        });

        const criticals = await collectCriticals(async () => {
            await pop(() => rerender(settings(false)));
            expect(page?.getMapped()).toBe(true);
            expect(await isKept).toBe(true);
            await waitFor(() => {
                expect(page).not.toBeRooted();
            });
        });

        expect(page !== null && content.isAncestor(page)).toBe(false);
        expect(criticals).toEqual([]);
    });

    it("keeps an open page while the dialog fades out", async () => {
        const settings = (isOpen: boolean): ReactNode => (
            <Settings isOpen={isOpen}>
                <Subpage title="Ada" />
            </Settings>
        );
        const { rerender } = await renderSettings(settings(true), true);
        const content = await screen.findByText("About Ada");
        const closing = dialog.current;
        await waitFor(() => {
            expect(closing?.getChild()?.getOpacity()).toBe(1);
        });
        const view = findView("Ada");

        await rerender(settings(false));

        expect(closing?.getMapped()).toBe(true);
        expect(view.getVisiblePage()?.getTitle()).toBe("Ada");
        expect(content.getMapped()).toBe(true);
        await waitFor(() => {
            expect(closing).not.toBeRooted();
        });
    });

    it("takes a page away while an Activity hides it", async () => {
        const onPopped = vi.fn();
        const pages = (mode: "visible" | "hidden"): ReactNode => (
            <Settings>
                <Activity mode={mode}>
                    <Subpage title="Ada" onPopped={onPopped} />
                </Activity>
                <Subpage title="Grace" />
            </Settings>
        );
        const { rerender } = await renderSettings(pages("visible"));
        await rerender(pages("hidden"));
        expect(subpageTitles("Grace")).toEqual(["Grace"]);

        await rerender(pages("visible"));
        expect(subpageTitles("Grace")).toEqual(["Ada", "Grace"]);
        expect(onPopped).not.toHaveBeenCalled();
    });

    it("opens a page again that an Activity reveals while it slides out", async () => {
        const page = (mode: "visible" | "hidden"): ReactNode => (
            <Settings>
                <Activity mode={mode}>
                    <Subpage title="Ada" />
                </Activity>
            </Settings>
        );
        const { rerender } = await renderSettings(page("visible"), true);
        const content = await screen.findByText("About Ada");

        const criticals = await collectCriticals(async () => {
            await rerender(page("hidden"));
            await rerender(page("visible"));
            await waitFor(() => {
                expect(content).toBeVisible();
            });
        });

        expect(subpageTitles("Ada")).toEqual(["Ada"]);
        expect(criticals).toEqual([]);
    });

    it("warns when the user closes a page that the app still renders", async () => {
        const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
        onTestFinished(() => {
            write.mockRestore();
        });
        await renderSettings(
            <Settings>
                <Subpage title="Ada" />
            </Settings>,
        );
        await userEvent.keyboard("{Escape}");

        await waitFor(() => {
            expect(write.mock.calls.join("")).toContain("onPopped");
        });
    });

    it("works in a preferences window too", async () => {
        const PreferencesWindow = (): ReactNode => {
            const [isOpen, setOpen] = useState(true);

            return (
                <AdwPreferencesWindow defaultWidth={600} defaultHeight={500}>
                    <AdwPreferencesPage title="General">
                        <AdwPreferencesGroup>
                            <GtkLabel label="Members" />
                        </AdwPreferencesGroup>
                    </AdwPreferencesPage>
                    {isOpen && <Subpage title="Ada" onPopped={() => setOpen(false)} />}
                </AdwPreferencesWindow>
            );
        };
        await renderSettings(<PreferencesWindow />);
        expect(screen.getByText("About Ada")).toBeVisible();

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Back" }));

        expect(screen.getByText("Members")).toBeVisible();
    });
});

describe("onPopped of a page in a navigation view", () => {
    it("runs when the view pops the page", async () => {
        const popped: string[] = [];
        const view = createRef<Adw.NavigationView>();
        await render(
            <AdwNavigationView ref={view}>
                <Subpage title="Inbox" tag="inbox" onPopped={() => popped.push("Inbox")} />
                <Subpage title="Message" tag="message" onPopped={() => popped.push("Message")} />
            </AdwNavigationView>,
        );

        await act(() => view.current?.pushByTag("message"));
        expect(popped).toEqual([]);
        await act(() => void view.current?.pop());

        expect(popped).toEqual(["Message"]);
    });
});
