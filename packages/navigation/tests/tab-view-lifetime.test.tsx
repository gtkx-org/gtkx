import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import { AdwWindow } from "@gtkx/jsx/adw";
import { GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import {
    createNavigationContainerRef,
    createTabViewNavigator,
    NavigationContainer,
    type NavigationContainerRefWithCurrent,
    TabViewActions,
    type TabViewScreenProps,
    TabViewScreenOwner,
    usePreventRemove,
} from "@gtkx/navigation";
import { act, render, screen } from "@gtkx/testing";
import { Fragment, useState, useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vitest";
import { clickButton, type DocumentParams, pageTitles, routeTitle } from "./helpers/tab-view-fixtures.js";

type DocumentProps = TabViewScreenProps<DocumentParams, "Document">;
type Navigation = NavigationContainerRefWithCurrent<DocumentParams>;

type WindowProps = {
    view: Adw.TabView;
    titles?: string[];
    initialTitle?: string;
    navigation?: Navigation;
    component?: (props: DocumentProps) => ReactNode;
};

const Documents = createTabViewNavigator<DocumentParams>();

const DocumentScreen = ({ route }: DocumentProps): ReactNode => <GtkLabel label={`${route.params.title} content`} />;

const DocumentWindow = ({
    view,
    titles = [],
    initialTitle = "start",
    navigation,
    component = DocumentScreen,
}: WindowProps): ReactNode => (
    <AdwWindow>
        <NavigationContainer
            ref={navigation}
            initialState={
                titles.length === 0
                    ? undefined
                    : { routes: titles.map((title) => ({ key: title, name: "Document", params: { title } })) }
            }
        >
            <Documents.Navigator view={view}>
                <Documents.Screen
                    name="Document"
                    component={component}
                    getId={({ params }) => params.title}
                    initialParams={{ title: initialTitle }}
                    options={({ route }) => ({ title: route.params.title, headerShown: false, lazy: false })}
                />
            </Documents.Navigator>
        </NavigationContainer>
    </AdwWindow>
);

const routeTitles = (navigation: Navigation): (string | undefined)[] =>
    navigation.getRootState()?.routes.map(routeTitle) ?? [];

const createDocuments = (...titles: string[]) => {
    const contents = new Map(titles.map((title) => [title, `${title} text`]));
    const listeners = new Set<() => void>();

    const remove = (title: string): void => {
        contents.delete(title);

        for (const listener of listeners) {
            listener();
        }
    };

    const subscribe = (listener: () => void): (() => void) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
    };

    const Document = ({ route }: DocumentProps): ReactNode => {
        const { title } = route.params;
        const text = useSyncExternalStore(subscribe, () => contents.get(title));

        if (text === undefined) {
            throw new Error(`No document ${title}`);
        }

        return <GtkLabel label={text} />;
    };

    return { remove, Document };
};

describe.each([
    ["without a screen owner", Fragment],
    ["under a screen owner", TabViewScreenOwner],
])("a tab view navigator that unmounts, %s", (_, Owner) => {
    it("takes its tabs out of its view without asking to close them", async () => {
        const view = new Adw.TabView();
        const navigation = createNavigationContainerRef<DocumentParams>();
        const asked = vi.fn(() => false);
        view.on("close-page", asked);

        const app = (isSignedIn: boolean): ReactNode => (
            <Owner>
                {isSignedIn ? <DocumentWindow view={view} navigation={navigation} titles={["a", "b"]} /> : null}
            </Owner>
        );

        const { rerender } = await render(app(true));

        await act(() => {
            navigation.dispatch(TabViewActions.pinTab("b", true));
        });

        await rerender(app(false));
        expect(view.getNPages()).toBe(0);
        expect(asked).not.toHaveBeenCalled();
    });

    it("leaves none of its tabs to the navigator that takes its place", async () => {
        const view = new Adw.TabView();
        const navigation = createNavigationContainerRef<DocumentParams>();

        const app = (user: string): ReactNode => (
            <Owner>
                <DocumentWindow key={user} view={view} navigation={navigation} initialTitle={`${user} inbox`} />
            </Owner>
        );

        const { rerender } = await render(app("ada"));

        await act(() => {
            navigation.dispatch(TabViewActions.openTab("Document", { title: "ada draft" }));
        });

        await rerender(app("grace"));
        expect(routeTitles(navigation)).toEqual(["grace inbox"]);
        expect(pageTitles(view)).toEqual(["grace inbox"]);
        expect(screen.getByText("grace inbox content").getMapped()).toBe(true);
    });

    it("leaves a tab that moved to a view whose navigator has yet to render", async () => {
        const [first, second] = [new Adw.TabView(), new Adw.TabView()];
        const navigation = createNavigationContainerRef<DocumentParams>();

        const windows = (hasFirst: boolean, hasSecond: boolean): ReactNode => (
            <Owner>
                {hasFirst ? <DocumentWindow key="first" view={first} titles={["a", "b"]} /> : null}
                {hasSecond ? <DocumentWindow key="second" view={second} navigation={navigation} /> : null}
            </Owner>
        );

        const { rerender } = await render(windows(true, false));

        await act(() => {
            first.transferPage(first.getNthPage(1), second, 0);
        });

        await rerender(windows(false, false));
        await rerender(windows(false, true));
        expect(routeTitles(navigation)).toEqual(["b"]);
        expect(screen.getByText("b content").getAncestor(Adw.TabView)).toBe(second);
    });

    it("takes along a tab that moved to it in the same update", async () => {
        const [first, second] = [new Adw.TabView(), new Adw.TabView()];
        const navigation = createNavigationContainerRef<DocumentParams>();

        const Windows = (): ReactNode => {
            const [hasSecond, setHasSecond] = useState(true);

            const handleClicked = (): void => {
                first.transferPage(first.getNthPage(1), second, 0);
                setHasSecond(false);
            };

            return (
                <Owner>
                    <GtkButton label="Move and close" onClicked={handleClicked} />
                    <DocumentWindow view={first} navigation={navigation} titles={["a", "b"]} />
                    {hasSecond ? <DocumentWindow view={second} titles={["c"]} /> : null}
                </Owner>
            );
        };

        await render(<Windows />);
        await clickButton("Move and close");
        expect(routeTitles(navigation)).toEqual(["a"]);

        await act(() => {
            navigation.dispatch(TabViewActions.openTab("Document", { title: "b" }));
        });

        expect(pageTitles(first)).toEqual(["a", "b"]);
        expect(screen.getByText("b content").getAncestor(Adw.TabView)).toBe(first);
    });
});

describe("the screen of a tab that closes as its document is removed", () => {
    it("doesn't render again under a screen owner", async () => {
        const { remove, Document } = createDocuments("a", "b");
        const navigation = createNavigationContainerRef<DocumentParams>();
        const view = new Adw.TabView();

        await render(
            <TabViewScreenOwner>
                <DocumentWindow view={view} navigation={navigation} titles={["a", "b"]} component={Document} />
            </TabViewScreenOwner>,
        );

        await act(() => {
            remove("b");
            navigation.dispatch(TabViewActions.closeTab("b"));
        });

        expect(pageTitles(view)).toEqual(["a"]);
        expect(screen.getByText("a text").getMapped()).toBe(true);
    });

    it("doesn't render again after the tab moved to another window", async () => {
        const { remove, Document } = createDocuments("a", "b", "c");
        const navigation = createNavigationContainerRef<DocumentParams>();
        const [first, second] = [new Adw.TabView(), new Adw.TabView()];

        await render(
            <>
                <DocumentWindow view={first} titles={["a", "b"]} component={Document} />
                <DocumentWindow view={second} navigation={navigation} titles={["c"]} component={Document} />
            </>,
        );

        await act(() => {
            first.transferPage(first.getNthPage(1), second, 0);
        });

        await act(() => {
            remove("b");
            navigation.dispatch(TabViewActions.closeTab("b"));
        });

        expect(pageTitles(second)).toEqual(["c"]);
        expect(screen.getByText("c text").getMapped()).toBe(true);
    });

    it("stays mounted when it prevents the tab from closing", async () => {
        const navigation = createNavigationContainerRef<DocumentParams>();
        const view = new Adw.TabView();

        const Guarded = ({ route }: DocumentProps): ReactNode => {
            usePreventRemove(true, () => undefined);

            return <GtkLabel label={`${route.params.title} guarded`} />;
        };

        await render(
            <TabViewScreenOwner>
                <DocumentWindow view={view} navigation={navigation} titles={["a", "b"]} component={Guarded} />
            </TabViewScreenOwner>,
        );

        const label = screen.getByText("a guarded");

        await act(() => {
            navigation.dispatch(TabViewActions.closeTab("a"));
        });

        expect(screen.getByText("a guarded")).toBe(label);
        expect(pageTitles(view)).toEqual(["a", "b"]);
    });
});

it("reads no other tab from its view when the options of one tab change", async () => {
    const view = new Adw.TabView();
    const read = vi.spyOn(view, "getPagePosition");

    const Renaming = ({ navigation }: DocumentProps): ReactNode => (
        <GtkButton label="Rename" onClicked={() => navigation.setOptions({ title: "Renamed" })} />
    );

    await render(<DocumentWindow view={view} titles={["a", "b", "c"]} component={Renaming} />);
    read.mockClear();
    await clickButton("Rename");
    expect(pageTitles(view)).toEqual(["Renamed", "b", "c"]);
    expect(read).not.toHaveBeenCalled();
});
