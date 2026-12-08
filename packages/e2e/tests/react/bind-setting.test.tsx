import type * as Gtk from "@gtkx/gi/gtk";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import { GtkLabel, GtkSwitch } from "@gtkx/jsx/gtk";
import { type SettingsSchema, useBindSetting } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { act, render, renderHook, waitFor } from "@gtkx/testing";
import { createRef } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";
import { com_gtkx_test_useSetting_profile as profile } from "../fixtures/com.gtkx.test.useSetting.gschema.xml";
import { renderHookWithSettings, renderSettings, resetSettingsKey, settingsWrapper } from "../helpers/settings.js";
import { createTypeNameFactory } from "../helpers/unique-name.js";

const SCHEMA_ID = "com.gtkx.test.useSetting";

const SCHEMA: SettingsSchema<{ enabled: "b"; ratio: "d"; label: "s" }> = {
    id: SCHEMA_ID,
    path: null,
    keys: { enabled: "b", ratio: "d", label: "s" },
};

const useMisspelledProperty = (toggle: Gtk.Switch) =>
    // @ts-expect-error "activ" is not a property of Gtk.Switch
    useBindSetting({ schema: SCHEMA, key: "enabled", object: toggle, property: "activ" });

const useReadOnlyProperty = (toggle: Gtk.Switch) =>
    // @ts-expect-error "scaleFactor" is readable but not writable
    useBindSetting({ schema: SCHEMA, key: "enabled", object: toggle, property: "scaleFactor" });

const useMismatchedProperty = (toggle: Gtk.Switch) =>
    // @ts-expect-error a string key does not bind to a boolean property
    useBindSetting({ schema: SCHEMA, key: "label", object: toggle, property: "active" });

const uniqueName = createTypeNameFactory("_");

const Captioned = registerClass(class Captioned extends GObject.Object {}, {
    typeName: uniqueName("GtkxBindSettingCaptioned"),
    properties: {
        caption: GObject.paramSpecString("caption", null, null, "none", GObject.ParamFlags.READWRITE),
    },
});

const renderSwitch = async (): Promise<Gtk.Switch> => {
    const ref = createRef<Gtk.Switch>();
    await render(<GtkSwitch ref={ref} />);
    if (ref.current === null) {
        throw new Error("Switch did not mount");
    }

    return ref.current;
};

describe("useBindSetting", () => {
    it("keeps the bound property in sync with the settings key", async () => {
        await resetSettingsKey(SCHEMA_ID, "enabled");
        const ref = createRef<Gtk.Switch>();
        await render(<GtkSwitch ref={ref} />);
        const toggle = ref.current;
        if (toggle === null) {
            throw new Error("Switch did not mount");
        }
        const { settings } = await renderHookWithSettings(SCHEMA, () => {
            useBindSetting({ schema: SCHEMA, key: "enabled", object: toggle, property: "active" });
        });

        await act(() => {
            settings.setBoolean("enabled", true);
        });

        await waitFor(() => {
            expect(toggle.getActive()).toBe(true);
        });

        await act(() => {
            toggle.setActive(false);
        });
        expect(settings.getBoolean("enabled")).toBe(false);
        await resetSettingsKey(SCHEMA_ID, "enabled");
    });

    it("unbinds the property when the component unmounts", async () => {
        await resetSettingsKey(SCHEMA_ID, "enabled");
        const ref = createRef<Gtk.Switch>();
        await render(<GtkSwitch ref={ref} />);
        const toggle = ref.current;
        if (toggle === null) {
            throw new Error("Switch did not mount");
        }
        const { settings, unmount } = await renderHookWithSettings(SCHEMA, () => {
            useBindSetting({ schema: SCHEMA, key: "enabled", object: toggle, property: "active" });
        });

        await unmount();

        await act(() => {
            settings.setBoolean("enabled", true);
        });

        expect(toggle.getActive()).toBe(false);
        await resetSettingsKey(SCHEMA_ID, "enabled");
    });

    it("keeps a GET binding from writing widget changes back to settings", async () => {
        await resetSettingsKey(SCHEMA_ID, "enabled");
        const ref = createRef<Gtk.Switch>();
        await render(<GtkSwitch ref={ref} />);
        const toggle = ref.current;
        if (toggle === null) {
            throw new Error("Switch did not mount");
        }

        const { settings } = await renderHookWithSettings(SCHEMA, () => {
            useBindSetting({
                schema: SCHEMA,
                key: "enabled",
                object: toggle,
                property: "active",
                flags: Gio.SettingsBindFlags.GET,
            });
        });
        await act(() => {
            toggle.setActive(true);
        });

        expect(settings.getBoolean("enabled")).toBe(false);
        await act(() => {
            settings.setBoolean("enabled", true);
            settings.setBoolean("enabled", false);
        });
        expect(toggle.getActive()).toBe(false);
    });

    it("binds a property no type declares when its name is marked", async () => {
        await resetSettingsKey(SCHEMA_ID, "label");
        const captioned = new Captioned({});
        const caption = (): unknown => GObject.getProperty(captioned, GObject.undeclared("caption"));
        const { settings } = await renderHookWithSettings(SCHEMA, () => {
            useBindSetting({
                schema: SCHEMA,
                key: "label",
                object: captioned,
                property: GObject.undeclared("caption"),
            });
        });

        expect(caption()).toBe("initial");
        await act(() => {
            settings.setString("label", "from settings");
        });
        expect(caption()).toBe("from settings");
        await act(() => {
            captioned.setProperty("caption", "from the object");
        });
        expect(settings.getString("label")).toBe("from the object");
        await resetSettingsKey(SCHEMA_ID, "label");
    });

    it("rejects a property the object does not have", async () => {
        const toggle = await renderSwitch();

        await expect(
            renderHookWithSettings(SCHEMA, () => {
                useBindSetting({
                    schema: SCHEMA,
                    key: "enabled",
                    object: toggle,
                    // @ts-expect-error the type rejects a name Gtk.Switch does not declare; this exercises the runtime path
                    property: "missingProperty",
                });
            }),
        ).rejects.toThrow();
    });

    it("rejects a key GSettings cannot bind to a float property", async () => {
        const ref = createRef<Gtk.Label>();
        await render(<GtkLabel ref={ref} label="Caption" />);

        await expect(
            renderHookWithSettings(SCHEMA, () => {
                useBindSetting({ schema: SCHEMA, key: "ratio", object: ref.current, property: "xalign" });
            }),
        ).rejects.toThrow();
        expect(ref.current?.getXalign()).toBe(0.5);
    });

    it("rejects a key of another type than the property", async () => {
        const toggle = await renderSwitch();

        await expect(
            renderHookWithSettings(SCHEMA, () => {
                useBindSetting({
                    schema: SCHEMA,
                    key: "label",
                    object: toggle,
                    // @ts-expect-error the type rejects a string key for a boolean property; this exercises the runtime path
                    property: "active",
                });
            }),
        ).rejects.toThrow();
    });

    it("rejects a schema no provider above supplies", async () => {
        const ref = createRef<Gtk.Switch>();
        await render(<GtkSwitch ref={ref} />);

        await expect(
            renderHook(() => {
                useBindSetting({ schema: SCHEMA, key: "enabled", object: ref.current, property: "active" });
            }),
        ).rejects.toThrow(/No SettingsProvider for schema "com.gtkx.test.useSetting"/);
    });

    it("binds a relocatable schema's import to the instance of the nearest provider for its id", async () => {
        const path = "/com/gtkx/test/useSetting/nearest/bound/";
        const settings = await renderSettings(profile.id, path);
        settings.setString("title", "bound");
        const ref = createRef<Gtk.Label>();
        await render(<GtkLabel ref={ref} />);
        const label = ref.current;
        if (label === null) {
            throw new Error("Label did not mount");
        }

        await renderHook(
            () => {
                useBindSetting({ schema: profile, key: "title", object: label, property: "label" });
            },
            { wrapper: settingsWrapper(profile.at(path)) },
        );

        expect(label.getLabel()).toBe("bound");
    });

    it("accepts only the object's writable property names", () => {
        expectTypeOf(useMisspelledProperty).toBeFunction();
        expectTypeOf(useReadOnlyProperty).toBeFunction();
    });

    it("accepts only properties of a type the key binds to", () => {
        expectTypeOf(useMismatchedProperty).toBeFunction();
    });
});
