import type { ComponentProps, ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkLabel, GtkScrolledWindow, GtkTextView } from "@gtkx/jsx/gtk";
import {
    createNavigationContainerRef,
    createStackNavigator,
    createTabViewNavigator,
    NavigationContainer,
    TabViewActions,
    TabViewScreenOwner,
} from "@gtkx/navigation";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { Suspense, use, useEffect, useRef } from "react";
import { describe, expect, it } from "vitest";

type PageParams = { One: undefined; Two: undefined };

type PagesProps = Partial<Omit<ComponentProps<typeof Pages.Navigator>, "children">> & {
    two?: () => ReactNode;
};

const Pages = createTabViewNavigator<PageParams>();
const Stack = createStackNavigator<{ Home: undefined }>();
const navigation = createNavigationContainerRef<PageParams>();

const routes = [
    { key: "One", name: "One" },
    { key: "Two", name: "Two" },
];

const One = (): ReactNode => (
    <GtkScrolledWindow>
        <GtkTextView accessibleLabel="Text one" />
    </GtkScrolledWindow>
);

const Two = (): ReactNode => (
    <GtkScrolledWindow>
        <GtkTextView accessibleLabel="Text two" />
    </GtkScrolledWindow>
);

const PagesApp = ({ two = Two, ...props }: PagesProps): ReactNode => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
        <GtkButton label="Outside" />
        <NavigationContainer ref={navigation} initialState={{ index: 0, routes }}>
            <Pages.Navigator tabBarAutohide={false} {...props}>
                <Pages.Screen name="One" component={One} />
                <Pages.Screen name="Two" component={two} />
            </Pages.Navigator>
        </NavigationContainer>
    </GtkBox>
);

const getTab = (name: string): Gtk.Widget => screen.getByRole(Gtk.AccessibleRole.TAB, { name });
const getText = (name: string): Gtk.Widget => screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name });
const getOutside = (): Gtk.Widget => screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Outside" });

const pressCtrlTab = async (from: string): Promise<void> => {
    const text = getText(from);
    await act(() => text.grabFocus());
    await userEvent.keyboard(text, "{Control>}{Tab}{/Control}");
};

describe.each([
    ["without a screen owner", {}],
    ["under a screen owner", { wrapper: TabViewScreenOwner }],
])("the keyboard focus of a tab view navigator, %s", (_, options) => {
    it("moves into the page when Enter activates the focused tab", async () => {
        await render(<PagesApp />, options);
        await act(() => getTab("One").grabFocus());
        await userEvent.keyboard(getTab("One"), "{Enter}");
        expect(getText("Text one")).toHaveFocus();
    });

    it.each([true, false])("moves from one page into the page of a clicked tab, with lazy: %s", async (lazy) => {
        await render(<PagesApp screenOptions={{ lazy }} />, options);
        await act(() => getText("Text one").grabFocus());
        await userEvent.click(getTab("Two"));
        expect(getText("Text two")).toHaveFocus();
    });

    it("moves into a page that opens for the first time from another page", async () => {
        await render(<PagesApp />, options);
        await pressCtrlTab("Text one");
        expect(getText("Text two")).toHaveFocus();
    });
});

describe("the keyboard focus of a page that opens for the first time", () => {
    it("stays outside when it was outside", async () => {
        await render(<PagesApp />);
        await act(() => getOutside().grabFocus());

        await act(() => {
            navigation.dispatch(TabViewActions.selectTab("Two"));
        });

        expect(getText("Text two").getMapped()).toBe(true);
        expect(getOutside()).toHaveFocus();
    });

    it("stays on the widget its screen focuses", async () => {
        const Form = (): ReactNode => {
            const second = useRef<Gtk.TextView>(null);

            useEffect(() => {
                second.current?.grabFocus();
            }, []);

            return (
                <GtkBox>
                    <GtkTextView accessibleLabel="First field" />
                    <GtkTextView ref={second} accessibleLabel="Second field" />
                </GtkBox>
            );
        };

        await render(<PagesApp two={Form} />);
        await pressCtrlTab("Text one");
        expect(getText("Second field")).toHaveFocus();
    });

    it("moves into the page of a navigator inside its screen", async () => {
        const Nested = (): ReactNode => (
            <Stack.Navigator screenOptions={{ headerShown: false }}>
                <Stack.Screen name="Home" component={Two} />
            </Stack.Navigator>
        );

        await render(<PagesApp two={Nested} />);
        await pressCtrlTab("Text one");
        expect(getText("Text two")).toHaveFocus();
    });

    it("moves into the page once its screen has loaded", async () => {
        const { promise, resolve } = Promise.withResolvers<string>();
        const Loading = (): ReactNode => <GtkTextView accessibleLabel={use(promise)} />;

        await render(
            <PagesApp
                two={Loading}
                screenLayout={({ children }) => <Suspense fallback={<GtkLabel label="loading" />}>{children}</Suspense>}
            />,
        );

        await pressCtrlTab("Text one");
        expect(screen.getByText("loading").getMapped()).toBe(true);

        await act(() => {
            resolve("Loaded text");
        });

        expect(getText("Loaded text")).toHaveFocus();
    });
});

it("keeps the focus on the widget that had it when its tab is selected again", async () => {
    const Form = (): ReactNode => (
        <GtkBox>
            <GtkTextView accessibleLabel="First field" />
            <GtkTextView accessibleLabel="Second field" />
            <GtkTextView accessibleLabel="Third field" />
        </GtkBox>
    );

    await render(<PagesApp two={Form} screenOptions={{ lazy: false }} />);
    await userEvent.click(getTab("Two"));
    await act(() => getText("Second field").grabFocus());
    await userEvent.click(getTab("One"));
    expect(getText("Text one")).toHaveFocus();
    await userEvent.click(getTab("Two"));
    expect(getText("Second field")).toHaveFocus();
});

describe("closing the tab that has the focus", () => {
    it.each([
        ["with its action", () => navigation.dispatch(TabViewActions.closeTab("One"))],
        ["on its view", (view: Adw.TabView) => view.closePage(view.getNthPage(0))],
    ])("moves the focus into the next page, %s", async (_name, close) => {
        const view = new Adw.TabView();
        await render(<PagesApp view={view} />);
        await act(() => getText("Text one").grabFocus());
        await act(() => close(view));
        expect(getText("Text two")).toHaveFocus();
    });
});
