import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkButton } from "@gtkx/jsx/gtk";
import { SettingsProvider, useSetting } from "@gtkx/react";
import {
    lookupSettingsSchema,
    readSetting,
    type SettingsSchema,
    type TypedSettingsSchema,
    writeSetting,
} from "@gtkx/react/settings";
import { act, render, screen } from "@gtkx/testing";
import { describe, expect, expectTypeOf, it } from "vitest";
import schema, { com_gtkx_test_useSetting_profile as profile } from "../fixtures/com.gtkx.test.useSetting.gschema.xml";

const createSettings = (backend: Gio.SettingsBackend): Gio.Settings =>
    new Gio.Settings({ settingsSchema: lookupSettingsSchema(schema), backend });

describe("readSetting and writeSetting", () => {
    it("reads and writes each kind of key with the type useSetting gives it", () => {
        const backend = Gio.memorySettingsBackendNew();

        writeSetting(schema, "count", 42, backend);
        writeSetting(schema, "theme", "dark", backend);
        writeSetting(schema, "wrap-mode", schema.values["wrap-mode"].char, backend);
        writeSetting(schema, "features", schema.values.features.second, backend);
        writeSetting(schema, "big-signed", 5, backend);

        const count = readSetting(schema, "count", backend);
        const theme = readSetting(schema, "theme", backend);
        const wrapMode = readSetting(schema, "wrap-mode", backend);
        const bigSigned = readSetting(schema, "big-signed", backend);
        expectTypeOf(count).toEqualTypeOf<number>();
        expectTypeOf(theme).toEqualTypeOf<"default" | "light" | "dark">();
        expectTypeOf(wrapMode).toEqualTypeOf<0 | 7 | 42>();
        expectTypeOf(bigSigned).toEqualTypeOf<bigint>();
        expect([count, theme, wrapMode, bigSigned]).toEqual([42, "dark", 42, 5n]);
        expect(readSetting(schema, "features", backend)).toBe(8);
        expect(readSetting(schema, "tags", backend)).toEqual([]);
    });

    it("rejects a value of another type and a relocatable schema without a path", () => {
        const usage = () => [
            // @ts-expect-error "count" holds a number
            writeSetting(schema, "count", "42"),
            // @ts-expect-error "sepia" is not one of the key's choices
            writeSetting(schema, "theme", "sepia"),
            // @ts-expect-error the schema has no path of its own
            readSetting(profile, "title"),
        ];

        expectTypeOf(usage).toBeFunction();
    });

    it("throws for a key the schema does not declare", () => {
        // @ts-expect-error the schema has no such key
        expect(() => readSetting(schema, "missing")).toThrow();
        // @ts-expect-error the schema has no such key
        expect(() => writeSetting(schema, "missing", true)).toThrow();
    });

    it("throws when GSettings refuses the write, and keeps the stored value", () => {
        const backend = Gio.memorySettingsBackendNew();

        expect(() => writeSetting(schema, "level", 11, backend)).toThrow();
        expect(readSetting(schema, "level", backend)).toBe(5);
    });

    it("reads and writes one path of a relocatable schema", () => {
        const first = profile.at("/com/gtkx/test/useSetting/read-write/first/");
        const second = profile.at("/com/gtkx/test/useSetting/read-write/second/");

        writeSetting(first, "title", "first");

        expect(readSetting(first, "title")).toBe("first");
        expect(readSetting(second, "title")).toBe("untitled");
    });

    it("serves a function that is generic over the key", () => {
        const toggle = <P extends string>(
            toggled: TypedSettingsSchema<Record<P, boolean>>,
            key: P,
            backend: Gio.SettingsBackend,
        ): void => {
            writeSetting(toggled, key, !readSetting(toggled, key, backend), backend);
        };
        const handWritten = { id: schema.id, path: null, keys: { enabled: "b" } } as const satisfies SettingsSchema;
        const backend = Gio.memorySettingsBackendNew();

        toggle(schema, "enabled", backend);
        expect(createSettings(backend).getBoolean("enabled")).toBe(true);
        toggle(handWritten, "enabled", backend);
        expect(createSettings(backend).getBoolean("enabled")).toBe(false);
    });

    it.each([
        ["the default backend", undefined],
        ["the backend its provider has", Gio.memorySettingsBackendNew()],
    ])("shares the values of the components that read %s", async (_, backend) => {
        const Count = () => {
            const [count, setCount] = useSetting(schema, "count");

            return <GtkButton label={String(count)} onClicked={() => setCount((stored) => stored + 1)} />;
        };
        writeSetting(schema, "count", 0, backend);
        await render(
            <SettingsProvider schema={schema} backend={backend}>
                <Count />
            </SettingsProvider>,
        );

        await act(() => {
            writeSetting(schema, "count", 9, backend);
        });

        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "9" })).toBeVisible();
    });
});
