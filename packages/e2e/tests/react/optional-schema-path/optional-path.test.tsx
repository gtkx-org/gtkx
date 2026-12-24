import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkSwitch } from "@gtkx/jsx/gtk";
import {
    SettingsProvider,
    type SettingsSchema,
    type TypedSettingsSchema,
    useBindSetting,
    useSetting,
} from "@gtkx/react";
import { readSetting, writeSetting } from "@gtkx/react/settings";
import { render, screen, userEvent } from "@gtkx/testing";
import { createRef, useState } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";
import { com_gtkx_test_useSetting_profile as profile } from "../../fixtures/com.gtkx.test.useSetting.gschema.xml";

declare module "@gtkx/runtime" {
    interface FutureTypes {
        v3OptionalSchemaPath: true;
    }
}

type BooleanSchema<P extends string> = TypedSettingsSchema<Record<P, boolean>>;
type SettingProps<P extends string> = { schema: BooleanSchema<P>; settingKey: P };

const PATH = "/com/gtkx/test/useSetting/optional-path/";

const SwitchSetting = <P extends string>({ schema: switchSchema, settingKey }: SettingProps<P>) => {
    const [active, setActive] = useSetting(switchSchema, settingKey);

    return <GtkSwitch accessibleLabel="Read" active={active} onNotifyActive={setActive} />;
};

const BoundSwitchSetting = <P extends string>({ schema: switchSchema, settingKey }: SettingProps<P>) => {
    const [bound, setBound] = useState<Gtk.Switch | null>(null);
    useBindSetting({ schema: switchSchema, key: settingKey, object: bound, property: "active" });

    return <GtkSwitch ref={setBound} accessibleLabel="Bound" />;
};

describe("TypedSettingsSchema under future.v3OptionalSchemaPath", () => {
    it("matches a relocatable schema's import, which uses the nearest provider", async () => {
        const settingsRef = createRef<Gio.Settings>();
        await render(
            <SettingsProvider schema={profile.at(PATH)} ref={settingsRef}>
                <GtkBox>
                    <SwitchSetting schema={profile} settingKey="muted" />
                    <BoundSwitchSetting schema={profile} settingKey="muted" />
                </GtkBox>
            </SettingsProvider>,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.SWITCH, { name: "Read" }));

        expect(settingsRef.current?.getBoolean("muted")).toBe(true);
        expect(screen.getByRole(Gtk.AccessibleRole.SWITCH, { name: "Bound" })).toBeChecked();
    });

    it("rejects a relocatable schema's key of another type", () => {
        // @ts-expect-error "title" holds a string
        const usage = () => <SwitchSetting schema={profile} settingKey="title" />;

        expectTypeOf(usage).toBeFunction();
    });

    it("may lack the path that a provider and code outside components need", () => {
        const usage = <P extends string>(pathless: BooleanSchema<P>, key: P) => [
            // @ts-expect-error the schema may have no path
            <SettingsProvider key="provider" schema={pathless} />,
            // @ts-expect-error the schema may have no path
            readSetting(pathless, key),
            // @ts-expect-error the schema may have no path
            writeSetting(pathless, key, true),
        ];

        expectTypeOf<BooleanSchema<"muted">["path"]>().toEqualTypeOf<string | null | undefined>();
        expectTypeOf(usage).toBeFunction();
    });

    it("serves a component and a function that ask for the path", async () => {
        type LocatedSchema<P extends string> = BooleanSchema<P> & Pick<SettingsSchema, "path">;
        const backend = Gio.memorySettingsBackendNew();
        const toggle = <P extends string>(located: LocatedSchema<P>, key: P): void => {
            writeSetting(located, key, !readSetting(located, key, backend), backend);
        };
        const ProvidedSwitch = <P extends string>({
            located,
            settingKey,
        }: {
            located: LocatedSchema<P>;
            settingKey: P;
        }) => (
            <SettingsProvider schema={located} backend={backend}>
                <SwitchSetting schema={located} settingKey={settingKey} />
            </SettingsProvider>
        );

        toggle(profile.at(PATH), "muted");
        await render(<ProvidedSwitch located={profile.at(PATH)} settingKey="muted" />);

        expect(screen.getByRole(Gtk.AccessibleRole.SWITCH, { name: "Read" })).toBeChecked();
    });
});
