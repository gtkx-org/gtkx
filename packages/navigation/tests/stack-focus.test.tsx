import type { StackScreenProps } from "@gtkx/navigation";
import type { ReactNode, RefObject } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkEntry, GtkEventControllerFocus } from "@gtkx/jsx/gtk";
import { createStackNavigator, NavigationContainer, useFocusEffect } from "@gtkx/navigation";
import { render, screen, waitFor } from "@gtkx/testing";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { describe, expect, it } from "vitest";
import { clickButton } from "./helpers/stack-fixtures.js";

type PlaceParams = { Place: undefined; Search: undefined };
type UseGrab = (field: RefObject<Gtk.Entry | null>) => void;
type SearchProps = { useGrab: UseGrab; onLeave?: () => void };

const Places = createStackNavigator<PlaceParams>();

const useNoGrab: UseGrab = () => {};

const useEffectGrab: UseGrab = (field) => {
    useEffect(() => {
        field.current?.grabFocus();
    }, [field]);
};

const useFocusEffectGrab: UseGrab = (field) => {
    useFocusEffect(
        useCallback(() => {
            field.current?.grabFocus();
        }, [field]),
    );
};

const useLayoutEffectGrab: UseGrab = (field) => {
    useLayoutEffect(() => {
        field.current?.grabFocus();
    }, [field]);
};

const Place = ({ navigation }: StackScreenProps<PlaceParams, "Place">): ReactNode => (
    <GtkBox>
        <GtkEntry accessibleLabel="Name" />
        <GtkButton
            label="Open"
            onClicked={() => {
                navigation.navigate("Search");
            }}
        />
    </GtkBox>
);

const Search = ({ useGrab, onLeave }: SearchProps): ReactNode => {
    const field = useRef<Gtk.Entry>(null);
    useGrab(field);

    return (
        <GtkBox>
            <GtkButton label="Clear" />
            <GtkEntry ref={field} accessibleLabel="Query" controllers={<GtkEventControllerFocus onLeave={onLeave} />} />
        </GtkBox>
    );
};

const openSearch = async (props: SearchProps): Promise<void> => {
    await render(
        <NavigationContainer>
            <Places.Navigator>
                <Places.Screen name="Place" component={Place} />
                <Places.Screen name="Search">{() => <Search {...props} />}</Places.Screen>
            </Places.Navigator>
        </NavigationContainer>,
    );

    await clickButton("Open");
};

const expectFocus = (role: Gtk.AccessibleRole, name: string): Promise<void> =>
    waitFor(() => {
        expect(screen.getByRole(role, { name })).toHaveFocus();
    });

describe("stack - keyboard focus", () => {
    it.each([
        ["leaves it alone", useNoGrab],
        ["takes it in useEffect", useEffectGrab],
        ["takes it in useFocusEffect", useFocusEffectGrab],
        ["takes it in useLayoutEffect", useLayoutEffectGrab],
    ])("returns to the widget that opened a screen that %s", async (_, useGrab) => {
        await openSearch({ useGrab });
        await clickButton("Back");
        await expectFocus(Gtk.AccessibleRole.BUTTON, "Open");
    });

    it("stays on the field a screen focuses while the page opens", async () => {
        let leaves = 0;

        await openSearch({
            useGrab: useEffectGrab,
            onLeave: () => {
                leaves += 1;
            },
        });

        await expectFocus(Gtk.AccessibleRole.TEXT_BOX, "Query");
        expect(leaves).toBe(0);
    });
});
