import type { SettingInput, SettingValue } from "@gtkx/react/internal";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkEntry, GtkLabel, GtkSwitch } from "@gtkx/jsx/gtk";
import {
    lookupSettingsSchema,
    SettingsProvider,
    type SettingsSchema,
    type TypedSettingsSchema,
    useBindSetting,
    useSetting,
    useSettingWritable,
} from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { act, render, renderHook, screen, userEvent, waitFor } from "@gtkx/testing";
import { execFileSync } from "node:child_process";
import { mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRef, useLayoutEffect, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, expectTypeOf, it } from "vitest";
import schema, {
    com_gtkx_test_useSetting_profile as profile,
    com_gtkx_test_useSetting_ranges as ranged,
} from "../fixtures/com.gtkx.test.useSetting.gschema.xml";
import { TextBackend } from "../helpers/settings-backend.js";
import {
    expectSettingRoundTrip,
    renderHookWithSettings,
    renderSetting,
    renderSettings,
    resetSettingsKey,
    settingsWrapper,
} from "../helpers/settings.js";

type TestSchemaKeys = typeof schema.keys;
type Value<P extends keyof TestSchemaKeys> = SettingValue<TestSchemaKeys, P, typeof schema.values>;
type Input<P extends keyof TestSchemaKeys> = SettingInput<TestSchemaKeys, P, typeof schema.values>;

const SCHEMA_ID = schema.id;
const SCHEMA_PATH = "/com/gtkx/test/useSetting/";

const lock = (backend: InstanceType<typeof TextBackend>, key: string): void => {
    backend.locked.add(SCHEMA_PATH + key);
    backend.writableChanged(SCHEMA_PATH + key);
};

const renderCountSetting = async () => {
    await resetSettingsKey(SCHEMA_ID, "count");

    return renderSetting(schema, "count");
};

describe("useSetting", () => {
    it("reads and writes boolean values", async () => {
        await expectSettingRoundTrip(schema, "enabled", false, true);
    });

    it("reads and writes integer values", async () => {
        await expectSettingRoundTrip(schema, "count", 0, 42);
    });

    it("reads and writes string values", async () => {
        await expectSettingRoundTrip(schema, "label", "initial", "updated");
    });

    it("reads and writes string array values", async () => {
        await expectSettingRoundTrip(schema, "tags", [], ["alpha", "beta"]);
    });

    it("reads and writes double values", async () => {
        await expectSettingRoundTrip(schema, "ratio", 1, 2.5);
    });

    it("reflects external GSettings changes via signal handler", async () => {
        const { result } = await renderCountSetting();
        const settings = await renderSettings(SCHEMA_ID);
        await act(() => settings.setInt("count", 99));

        await waitFor(() => {
            expect(result.current[0]).toBe(99);
        });
    });

    it("disconnects the signal handler on unmount", async () => {
        await resetSettingsKey(SCHEMA_ID, "count");
        const changedSignal = GObject.signalLookup("changed", Gio.Settings);
        const countDetail = GLib.quarkFromString("count");
        const { result, settings, unmount } = await renderHookWithSettings(schema, () => useSetting(schema, "count"));
        expect(result.current[0]).toBe(0);
        expect(GObject.signalHasHandlerPending(settings, changedSignal, countDetail, true)).toBe(true);
        await unmount();
        expect(GObject.signalHasHandlerPending(settings, changedSignal, countDetail, true)).toBe(false);
        await act(() => settings.setInt("count", 7));
        expect(settings.getInt("count")).toBe(7);
    });

    it("updates every reader of a key when one of them writes it", async () => {
        await resetSettingsKey(SCHEMA_ID, "tags");

        const { result } = await renderHook(
            () => ({ first: useSetting(schema, "tags"), second: useSetting(schema, "tags") }),
            { wrapper: settingsWrapper(schema) },
        );

        await act(() => {
            result.current.first[1](["shared"]);
        });

        await waitFor(() => {
            expect(result.current.second[0]).toEqual(["shared"]);
        });

        expect(result.current.second[0]).toBe(result.current.first[0]);
    });

    it("rejects a schema no provider above supplies", async () => {
        await expect(renderHook(() => useSetting(schema, "count"))).rejects.toThrow();

        await expect(
            renderHook(() => useSetting(profile.at("/com/gtkx/test/useSetting/profiles/a/"), "title"), {
                wrapper: settingsWrapper(profile.at("/com/gtkx/test/useSetting/profiles/b/")),
            }),
        ).rejects.toThrow();
    });
});

describe("useSettingWritable", () => {
    const Lock = <P extends string>({
        schema: lockSchema,
        settingKey,
    }: {
        schema: TypedSettingsSchema<Record<P, boolean>>;
        settingKey: P;
    }) => <GtkLabel label={`${settingKey}: ${useSettingWritable(lockSchema, settingKey)}`} />;

    const useMisspelledKey = () =>
        // @ts-expect-error the schema declares no key enabledd
        useSettingWritable(schema, "enabledd");

    it("follows the locks of the provider's backend", async () => {
        const backend = new TextBackend();
        lock(backend, "enabled");

        const { result } = await renderHook(
            () => [useSettingWritable(schema, "enabled"), useSettingWritable(schema, "count")],
            {
                wrapper: ({ children }) => (
                    <SettingsProvider schema={schema} backend={backend}>
                        {children}
                    </SettingsProvider>
                ),
            },
        );

        expect(result.current).toEqual([false, true]);
        await act(() => lock(backend, "count"));
        await waitFor(() => expect(result.current).toEqual([false, false]));

        await act(() => {
            backend.locked.clear();
            backend.pathWritableChanged(SCHEMA_PATH);
        });

        await waitFor(() => expect(result.current).toEqual([true, true]));
    });

    it("reads another backend and a key a component receives with its schema", async () => {
        const locked = new TextBackend();
        lock(locked, "enabled");

        const App = ({ backend }: { backend: Gio.SettingsBackend }) => (
            <SettingsProvider schema={schema} backend={backend}>
                <Lock schema={schema} settingKey="enabled" />
            </SettingsProvider>
        );

        const { rerender } = await render(<App backend={locked} />);
        expect(screen.getByText("enabled: false")).toBeVisible();
        await rerender(<App backend={new TextBackend()} />);
        expect(screen.getByText("enabled: true")).toBeVisible();
    });

    it("throws without a provider and for a key that the installed schema lacks", async () => {
        const newer = { id: SCHEMA_ID, path: null, keys: { "newer-key": "b" } } as const satisfies SettingsSchema;
        await expect(renderHook(() => useSettingWritable(schema, "enabled"))).rejects.toThrow();

        await expect(
            renderHook(() => useSettingWritable(newer, "newer-key"), { wrapper: settingsWrapper(newer) }),
        ).rejects.toThrow();

        await expect(renderHook(useMisspelledKey, { wrapper: settingsWrapper(schema) })).rejects.toThrow();
    });
});

describe("useSetting (setter identity)", () => {
    it("keeps the setter's identity across renders", async () => {
        const path = "/com/gtkx/test/useSetting/profiles/identity/";
        await resetSettingsKey(SCHEMA_ID, "tags");

        const { result, rerender } = await renderHook(
            () => ({ tags: useSetting(schema, "tags"), title: useSetting(profile.at(path), "title") }),
            { wrapper: settingsWrapper(schema, profile.at(path)) },
        );

        const [, setTags] = result.current.tags;
        const [, setTitle] = result.current.title;

        await act(() => {
            setTags(["identity"]);
        });

        await waitFor(() => {
            expect(result.current.tags[0]).toEqual(["identity"]);
        });

        await rerender();
        expect(result.current.tags[1]).toBe(setTags);
        expect(result.current.title[1]).toBe(setTitle);
        await resetSettingsKey(SCHEMA_ID, "tags");
    });
});

describe("useSetting (updater functions)", () => {
    it("gives an updater what an earlier write of the same handler stored", async () => {
        const settings = await renderSettings(SCHEMA_ID);
        settings.setStrv("tags", ["groceries"]);

        const { result } = await renderHook(
            () => ({ first: useSetting(schema, "tags"), second: useSetting(schema, "tags") }),
            { wrapper: settingsWrapper(schema) },
        );

        await act(() => {
            result.current.first[1]((tags) => tags.filter((tag) => tag !== "groceries"));
            result.current.second[1]((tags) => [...tags, "ideas"]);
        });

        expect(result.current.first[0]).toEqual(["ideas"]);
    });

    it("applies an updater called twice in one handler twice", async () => {
        await resetSettingsKey(SCHEMA_ID, "count");
        const { result } = await renderHook(() => useSetting(schema, "count"), { wrapper: settingsWrapper(schema) });

        await act(() => {
            result.current[1]((count) => count + 1);
            result.current[1]((count) => count + 1);
        });

        expect(result.current[0]).toBe(2);
    });

    it("rejects an updater that returns another type than the key's", () => {
        const useMistypedUpdater = () => {
            const [, setCount] = useSetting(schema, "count");
            // @ts-expect-error "count" holds a number
            setCount((count) => count.toFixed());
        };

        expectTypeOf(useMistypedUpdater).toBeFunction();
    });
});

describe.skipIf(future.v3SettingWriteErrors)("useSetting (refused writes)", () => {
    it("keeps the key's value when GSettings refuses a write", async () => {
        await resetSettingsKey(SCHEMA_ID, "level");
        const { result } = await renderSetting(schema, "level");

        await act(() => {
            result.current[1](11);
        });

        expect(result.current[0]).toBe(5);
    });
});

describe.runIf(future.v3SettingWriteErrors)("useSetting (refused writes with future.v3SettingWriteErrors)", () => {
    it("throws for a value outside the key's range", async () => {
        await resetSettingsKey(SCHEMA_ID, "level");
        const { result } = await renderSetting(schema, "level");

        expect(() => {
            result.current[1](11);
        }).toThrow();

        expect(result.current[0]).toBe(5);
    });

    it("throws for a value of another type than the installed key", async () => {
        const mistyped = { id: SCHEMA_ID, path: null, keys: { retries: "i" } } as const satisfies SettingsSchema;
        await resetSettingsKey(SCHEMA_ID, "retries");
        const { result } = await renderSetting(mistyped, "retries");

        expect(() => {
            result.current[1](9);
        }).toThrow();

        expect(result.current[0]).toBe(3);
    });
});

describe("useSetting (components generic over a key)", () => {
    const SwitchSetting = <P extends string>({
        schema: switchSchema,
        settingKey,
    }: {
        schema: TypedSettingsSchema<Record<P, boolean>>;
        settingKey: P;
    }) => {
        const [active, setActive] = useSetting(switchSchema, settingKey);

        return <GtkSwitch active={active} onNotifyActive={setActive} />;
    };

    it("reads and writes a key a component receives with its schema", async () => {
        await resetSettingsKey(SCHEMA_ID, "enabled");
        const settingsRef = createRef<Gio.Settings>();

        await render(
            <SettingsProvider schema={schema} ref={settingsRef}>
                <SwitchSetting schema={schema} settingKey="enabled" />
            </SettingsProvider>,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.SWITCH));
        expect(settingsRef.current?.getBoolean("enabled")).toBe(true);
        await resetSettingsKey(SCHEMA_ID, "enabled");
    });

    it("updates a key a component receives with its schema from its stored value", async () => {
        const ToggleSetting = <P extends string>({
            schema: toggleSchema,
            settingKey,
        }: {
            schema: TypedSettingsSchema<Record<P, boolean>>;
            settingKey: P;
        }) => {
            const [active, setActive] = useSetting(toggleSchema, settingKey);

            return <GtkButton label={active ? "On" : "Off"} onClicked={() => setActive((stored) => !stored)} />;
        };

        await resetSettingsKey(SCHEMA_ID, "enabled");
        await render(<ToggleSetting schema={schema} settingKey="enabled" />, { wrapper: settingsWrapper(schema) });
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Off" }));
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "On" })).toBeVisible();
    });

    it("reads, writes and binds a key of a relocatable schema given with and without a path", async () => {
        const MutedSetting = <P extends string>({
            schema: mutedSchema,
            settingKey,
            title,
        }: {
            schema: Omit<TypedSettingsSchema<Record<P, boolean>>, "path">;
            settingKey: P;
            title: string;
        }) => {
            const [muted, setMuted] = useSetting(mutedSchema, settingKey);
            const [bound, setBound] = useState<Gtk.Switch | null>(null);
            useBindSetting({ schema: mutedSchema, key: settingKey, object: bound, property: "active" });

            return (
                <GtkBox>
                    <GtkButton
                        label={`${title} ${muted ? "off" : "on"}`}
                        onClicked={() => setMuted((stored) => !stored)}
                    />
                    <GtkSwitch ref={setBound} />
                </GtkBox>
            );
        };

        const useStringKey = () =>
            // @ts-expect-error "title" holds a string
            MutedSetting({ schema: profile, settingKey: "title", title: "Title" });

        const outerPath = "/com/gtkx/test/useSetting/generic/outer/";
        const innerPath = "/com/gtkx/test/useSetting/generic/inner/";
        const outer = await renderSettings(profile.id, outerPath);
        const inner = await renderSettings(profile.id, innerPath);

        await render(
            <GtkBox>
                <MutedSetting schema={profile} settingKey="muted" title="Nearest" />
                <MutedSetting schema={profile.at(outerPath)} settingKey="muted" title="Outer" />
            </GtkBox>,
            { wrapper: settingsWrapper(profile.at(outerPath), profile.at(innerPath)) },
        );

        const [nearest, atOuterPath] = screen.getAllByRole(Gtk.AccessibleRole.SWITCH);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Nearest on" }));
        expect(inner.getBoolean("muted")).toBe(true);
        expect(outer.getBoolean("muted")).toBe(false);
        expect(nearest).toBeChecked();
        expect(atOuterPath).not.toBeChecked();
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Nearest off" })).toBeVisible();
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Outer on" })).toBeVisible();
        expectTypeOf(useStringKey).toBeFunction();
    });

    it("accepts an object written by hand and rejects a key of another type", () => {
        const handWritten = {
            id: SCHEMA_ID,
            path: null,
            keys: { enabled: "b", count: "i" },
        } as const satisfies SettingsSchema;

        const usage = () => [
            <SwitchSetting key="hand-written" schema={handWritten} settingKey="enabled" />,
            // @ts-expect-error "count" holds a number
            <SwitchSetting key="generated-count" schema={schema} settingKey="count" />,
            // @ts-expect-error "count" holds a number
            <SwitchSetting key="hand-written-count" schema={handWritten} settingKey="count" />,
        ];

        expectTypeOf(usage).toBeFunction();
    });
});

describe("useSetting (typed refs: scalars)", () => {
    it("reads and writes through a typed schema ref without a type argument", async () => {
        const { result } = await renderCountSetting();
        expectTypeOf(result.current[0]).toEqualTypeOf<number>();
        expectTypeOf(result.current[1]).toEqualTypeOf<(value: number) => void>();
        expect(result.current[0]).toBe(0);

        await act(() => {
            result.current[1](5);
        });

        await waitFor(() => {
            expect(result.current[0]).toBe(5);
        });
    });

    it("reads and writes uint keys", async () => {
        await expectSettingRoundTrip(schema, "retries", 3, 9);
    });

    it("reads and writes int64 keys as bigints across the full range", async () => {
        expectTypeOf<SettingValue<TestSchemaKeys, "big-signed">>().toEqualTypeOf<bigint>();
        await expectSettingRoundTrip(schema, "big-signed", -9_223_372_036_854_775_808n, 9_223_372_036_854_775_807n);
    });

    it("reads and writes uint64 keys as bigints across the full range", async () => {
        expectTypeOf<SettingValue<TestSchemaKeys, "big-unsigned">>().toEqualTypeOf<bigint>();
        await expectSettingRoundTrip(schema, "big-unsigned", 18_446_744_073_709_551_615n, 7n);
    });
});

describe("useSetting (typed refs: enums and choices)", () => {
    it("reads and writes enum keys as their integer value", async () => {
        await resetSettingsKey(SCHEMA_ID, "wrap-mode");
        const { result } = await renderSetting(schema, "wrap-mode");
        expectTypeOf(result.current[0]).toEqualTypeOf<0 | 7 | 42>();
        expect(result.current[0]).toBe(schema.values["wrap-mode"].none);

        await act(() => {
            result.current[1](schema.values["wrap-mode"].word);
        });

        await waitFor(() => {
            expect(result.current[0]).toBe(7);
        });

        const external = await renderSettings(SCHEMA_ID);
        await act(() => external.setEnum("wrap-mode", schema.values["wrap-mode"].char));

        await waitFor(() => {
            expect(result.current[0]).toBe(42);
        });
    });

    it("reads and writes string keys with choices", async () => {
        await resetSettingsKey(SCHEMA_ID, "theme");
        const { result } = await renderSetting(schema, "theme");
        expectTypeOf(result.current[0]).toEqualTypeOf<"default" | "light" | "dark">();
        expect(result.current[0]).toBe("default");

        await act(() => {
            result.current[1]("dark");
        });

        await waitFor(() => {
            expect(result.current[0]).toBe("dark");
        });
    });
});

describe("useSetting (generated schema constraints)", () => {
    it("preserves choice arrays and nullable elements", async () => {
        await resetSettingsKey(SCHEMA_ID, "nested-theme");
        const { result } = await renderSetting(schema, "nested-theme");
        expectTypeOf(result.current[0]).toEqualTypeOf<("light" | "dark" | null)[][]>();
        expect(result.current[0]).toEqual([[null, "light"]]);

        await act(() => {
            result.current[1]([["dark", null], []]);
        });

        await waitFor(() => {
            expect(result.current[0]).toEqual([["dark", null], []]);
        });
    });

    it("reads and writes flag combinations using generated values", async () => {
        await resetSettingsKey(SCHEMA_ID, "features");
        const { result } = await renderSetting(schema, "features");
        expectTypeOf(result.current[0]).toEqualTypeOf<number>();
        expect(result.current[0]).toBe(0);

        await act(() => {
            result.current[1](schema.values.features.first | schema.values.features.second);
        });

        await waitFor(() => {
            expect(result.current[0]).toBe(9);
        });

        await act(() => {
            result.current[1](0);
        });

        await waitFor(() => {
            expect(result.current[0]).toBe(0);
        });
    });
});

describe("useSetting (typed refs: tuples)", () => {
    it("reads and writes tuple keys as native arrays", async () => {
        await resetSettingsKey(SCHEMA_ID, "window-size");
        const { result } = await renderSetting(schema, "window-size");
        expectTypeOf(result.current[0]).toEqualTypeOf<[number, number]>();
        expect(result.current[0]).toEqual([800, 600]);

        await act(() => {
            result.current[1]([1024, 768]);
        });

        await waitFor(() => {
            expect(result.current[0]).toEqual([1024, 768]);
        });
    });
});

describe("useSetting (typed refs: relocatable paths)", () => {
    it("keeps settings of the same relocatable schema isolated per path", async () => {
        const pathA = "/com/gtkx/test/useSetting/profiles/a/";
        const pathB = "/com/gtkx/test/useSetting/profiles/b/";

        const { result } = await renderHook(
            () => ({
                a: useSetting(profile.at(pathA), "title"),
                b: useSetting(profile.at(pathB), "title"),
            }),
            { wrapper: settingsWrapper(profile.at(pathA), profile.at(pathB)) },
        );

        await act(() => {
            result.current.a[1]("alpha");
        });

        await waitFor(() => {
            expect(result.current.a[0]).toBe("alpha");
        });

        expect(result.current.b[0]).toBe("untitled");
    });

    it("follows a replacement schema path and disconnects the previous instance", async () => {
        const firstPath = "/com/gtkx/test/useSetting/replacement/first/";
        const secondPath = "/com/gtkx/test/useSetting/replacement/second/";
        const first = await renderSettings(profile.id, firstPath);
        const second = await renderSettings(profile.id, secondPath);
        first.setString("title", "first");
        second.setString("title", "second");
        const changedSignal = GObject.signalLookup("changed", Gio.Settings);
        const titleDetail = GLib.quarkFromString("title");

        const isWatched = (settings: Gio.Settings): boolean =>
            GObject.signalHasHandlerPending(settings, changedSignal, titleDetail, true);

        const provided = createRef<Gio.Settings>();

        const providedSettings = (): Gio.Settings => {
            if (provided.current === null) {
                throw new Error("Settings did not mount");
            }

            return provided.current;
        };

        const latest: { current: [string, (value: string) => void] | null } = { current: null };

        const Reader = ({ path }: { path: string }): null => {
            latest.current = useSetting(profile.at(path), "title");

            return null;
        };

        const tree = (path: string) => (
            <SettingsProvider schema={profile.at(path)} ref={provided}>
                <Reader path={path} />
            </SettingsProvider>
        );

        const { rerender, unmount } = await render(tree(firstPath));
        const firstProvided = providedSettings();
        expect(latest.current?.[0]).toBe("first");
        expect(isWatched(firstProvided)).toBe(true);
        await rerender(tree(secondPath));
        const secondProvided = providedSettings();
        expect(secondProvided).not.toBe(firstProvided);
        expect(latest.current?.[0]).toBe("second");
        expect(isWatched(firstProvided)).toBe(false);
        expect(isWatched(secondProvided)).toBe(true);

        await act(() => {
            first.setString("title", "old target");
        });

        expect(latest.current?.[0]).toBe("second");

        await act(() => {
            latest.current?.[1]("updated");
        });

        expect(second.getString("title")).toBe("updated");
        expect(first.getString("title")).toBe("old target");
        await unmount();
        expect(isWatched(secondProvided)).toBe(false);
    });

    it("keeps its children mounted when its schema has another path", async () => {
        const firstPath = "/com/gtkx/test/useSetting/mounted/first/";
        const secondPath = "/com/gtkx/test/useSetting/mounted/second/";
        const first = await renderSettings(profile.id, firstPath);
        const second = await renderSettings(profile.id, secondPath);
        first.setString("title", "first");
        second.setString("title", "second");

        const Title = () => {
            const [title] = useSetting(profile, "title");
            const [entry, setEntry] = useState<Gtk.Entry | null>(null);
            useBindSetting({ schema: profile, key: "title", object: entry, property: "text" });

            return (
                <GtkBox>
                    <GtkLabel label={title} />
                    <GtkEntry ref={setEntry} />
                </GtkBox>
            );
        };

        const tree = (path: string) => (
            <SettingsProvider schema={profile.at(path)}>
                <Title />
            </SettingsProvider>
        );

        const { rerender } = await render(tree(firstPath));
        const label = screen.getByText("first");
        const entry = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX);
        await rerender(tree(secondPath));
        expect(screen.getByText("second")).toBe(label);
        expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX)).toBe(entry);
        expect(entry).toHaveValue("second");
        await userEvent.clear(entry);
        await userEvent.type(entry, "edited");
        expect(second.getString("title")).toBe("edited");
        expect(first.getString("title")).toBe("first");
    });

    it("sets its ref to the instance of each path before its children's effects run", async () => {
        const firstPath = "/com/gtkx/test/useSetting/ref/first/";
        const secondPath = "/com/gtkx/test/useSetting/ref/second/";
        const provided = createRef<Gio.Settings>();
        const seen: (string | null | undefined)[] = [];

        const Child = ({ path }: { path: string }): null => {
            useLayoutEffect(() => {
                seen.push(provided.current?.path);
            }, [path]);

            return null;
        };

        const tree = (path: string) => (
            <SettingsProvider schema={profile.at(path)} ref={provided}>
                <Child path={path} />
            </SettingsProvider>
        );

        const { rerender } = await render(tree(firstPath));
        await rerender(tree(secondPath));
        expect(seen).toEqual([firstPath, secondPath]);
    });

    it("reads a relocatable schema's import from the nearest provider for its id", async () => {
        const outerPath = "/com/gtkx/test/useSetting/nearest/outer/";
        const innerPath = "/com/gtkx/test/useSetting/nearest/inner/";
        const outer = await renderSettings(profile.id, outerPath);
        const inner = await renderSettings(profile.id, innerPath);
        outer.setString("title", "outer");
        inner.setString("title", "inner");

        const { result } = await renderHook(
            () => ({ nearest: useSetting(profile, "title"), outer: useSetting(profile.at(outerPath), "title") }),
            { wrapper: settingsWrapper(profile.at(outerPath), profile.at(innerPath)) },
        );

        expectTypeOf(result.current.nearest[0]).toEqualTypeOf<string>();
        expect(result.current.nearest[0]).toBe("inner");
        expect(result.current.outer[0]).toBe("outer");

        await act(() => {
            result.current.nearest[1]("written");
        });

        expect(inner.getString("title")).toBe("written");
        expect(outer.getString("title")).toBe("outer");
    });
});

describe("useSetting (hand-written schema objects)", () => {
    const handWritten = {
        id: "com.gtkx.test.useSetting",
        path: null,
        keys: { label: "s", "wrap-mode": "enum" },
        values: { "wrap-mode": { none: 0, word: 7, char: 42 } },
    } as const satisfies SettingsSchema;

    it("types reads of a schema the project does not import", async () => {
        await resetSettingsKey(handWritten.id, "label");
        await resetSettingsKey(handWritten.id, "wrap-mode");

        const { result } = await renderHook(
            () => ({
                label: useSetting(handWritten, "label"),
                wrapMode: useSetting(handWritten, "wrap-mode"),
            }),
            { wrapper: settingsWrapper(handWritten) },
        );

        expectTypeOf(result.current.label[0]).toEqualTypeOf<string>();
        expectTypeOf(result.current.wrapMode[0]).toEqualTypeOf<0 | 7 | 42>();
        expect(result.current.label[0]).toBe("initial");
        expect(result.current.wrapMode[0]).toBe(handWritten.values["wrap-mode"].none);
    });

    it("rejects keys the hand-written object does not declare", async () => {
        await expect(
            renderHook(
                () =>
                    // @ts-expect-error "count" is installed but the hand-written object does not declare it
                    useSetting(handWritten, "count"),
                { wrapper: settingsWrapper(handWritten) },
            ),
        ).rejects.toThrow();
    });
});

describe("useSetting (variant types: arrays)", () => {
    it("reads and writes byte arrays as Uint8Array", async () => {
        expectTypeOf<Value<"payload">>().toEqualTypeOf<Uint8Array<ArrayBuffer>>();
        expectTypeOf<Input<"payload">>().toEqualTypeOf<string | Uint8Array | readonly number[]>();
        await expectSettingRoundTrip(schema, "payload", new Uint8Array([1, 2]), new Uint8Array([3, 4, 5]));
    });

    it("writes byte arrays from any Uint8Array, a SharedArrayBuffer view included", async () => {
        await resetSettingsKey(SCHEMA_ID, "payload");
        const { result } = await renderHook(() => useSetting(schema, "payload"), { wrapper: settingsWrapper(schema) });
        const shared = new Uint8Array(new SharedArrayBuffer(2));
        shared.set([6, 7]);
        const view: Uint8Array = shared;

        await act(() => {
            result.current[1](view);
        });

        await waitFor(() => {
            expect(result.current[0]).toEqual(new Uint8Array([6, 7]));
        });
    });

    it("reads and writes int64 arrays as bigint arrays", async () => {
        expectTypeOf<Value<"big-offsets">>().toEqualTypeOf<bigint[]>();
        await expectSettingRoundTrip(schema, "big-offsets", [1n, 2n], [9_007_199_254_740_993n, -3n]);
    });

    it("reads and writes nested arrays", async () => {
        expectTypeOf<Value<"matrix">>().toEqualTypeOf<number[][]>();
        await expectSettingRoundTrip(schema, "matrix", [[1], [2, 3]], [[9, 8], [7], []]);
    });
});

describe("useSetting (variant types: dictionaries)", () => {
    it("reads and writes string-keyed dictionaries as plain objects", async () => {
        expectTypeOf<Value<"metadata">>().toEqualTypeOf<Record<string, string>>();
        await expectSettingRoundTrip(schema, "metadata", { origin: "default" }, { origin: "user", locale: "en" });
    });

    it("reads and writes non-string-keyed dictionaries as objects", async () => {
        expectTypeOf<Value<"scores">>().toEqualTypeOf<Record<string, bigint>>();
        await expectSettingRoundTrip(schema, "scores", {}, { 1: 10n, 2: 20n });
    });

    it("reads and writes variant-valued dictionaries", async () => {
        expectTypeOf<Value<"extras">>().toEqualTypeOf<Record<string, GLib.Variant>>();
        await resetSettingsKey(SCHEMA_ID, "extras");
        const { result } = await renderSetting(schema, "extras");
        expect(result.current[0]).toEqual({});

        await act(() => {
            result.current[1]({ name: GLib.Variant.newString("x"), size: GLib.Variant.newInt32(5) });
        });

        await waitFor(() => {
            expect(Object.keys(result.current[0]).toSorted((a, b) => a.localeCompare(b))).toEqual(["name", "size"]);
        });

        expect(result.current[0].name?.getString()[0]).toBe("x");
        expect(result.current[0].size?.getInt32()).toBe(5);
    });
});

describe("useSetting (variant types: maybe and variant)", () => {
    it("reads and writes maybe keys as nullable values", async () => {
        expectTypeOf<Value<"opt-limit">>().toEqualTypeOf<number | null>();
        await resetSettingsKey(SCHEMA_ID, "opt-limit");
        const { result } = await renderSetting(schema, "opt-limit");
        expect(result.current[0]).toBeNull();

        await act(() => {
            result.current[1](5);
        });

        await waitFor(() => {
            expect(result.current[0]).toBe(5);
        });

        await act(() => {
            result.current[1](null);
        });

        await waitFor(() => {
            expect(result.current[0]).toBeNull();
        });
    });

    it("reads and writes variant keys as GLib.Variant", async () => {
        expectTypeOf<Value<"wrapped">>().toEqualTypeOf<GLib.Variant>();
        await resetSettingsKey(SCHEMA_ID, "wrapped");
        const { result } = await renderSetting(schema, "wrapped");
        expect(result.current[0].getString()[0]).toBe("hello");

        await act(() => {
            result.current[1](GLib.Variant.newInt32(7));
        });

        await waitFor(() => {
            expect(result.current[0].getInt32()).toBe(7);
        });
    });
});

describe("useSetting (variant types: scalars)", () => {
    it("reads and writes int16 keys across the full range", async () => {
        expectTypeOf<Value<"small-signed">>().toEqualTypeOf<number>();
        await expectSettingRoundTrip(schema, "small-signed", -32_768, 32_767);
    });

    it("reads and writes uint16 keys across the full range", async () => {
        expectTypeOf<Value<"small-unsigned">>().toEqualTypeOf<number>();
        await expectSettingRoundTrip(schema, "small-unsigned", 65_535, 0);
    });

    it("reads and writes byte keys across the full range", async () => {
        expectTypeOf<Value<"one-byte">>().toEqualTypeOf<number>();
        await expectSettingRoundTrip(schema, "one-byte", 255, 0);
    });

    it("reads and writes handle keys as numbers", async () => {
        expectTypeOf<Value<"handle-slot">>().toEqualTypeOf<number>();
        await expectSettingRoundTrip(schema, "handle-slot", 0, 42);
    });

    it("reads and writes object path keys as strings", async () => {
        expectTypeOf<Value<"bus-path">>().toEqualTypeOf<string>();
        await expectSettingRoundTrip(schema, "bus-path", "/com/gtkx/test", "/com/gtkx/other");
    });

    it("reads and writes signature keys as strings", async () => {
        expectTypeOf<Value<"bus-signature">>().toEqualTypeOf<string>();
        await expectSettingRoundTrip(schema, "bus-signature", "a{sv}", "s");
    });
});

describe("useSetting (variant types: dict entries)", () => {
    it("reads and writes bare dict entry keys as pairs", async () => {
        expectTypeOf<Value<"pair">>().toEqualTypeOf<[string, string]>();
        await expectSettingRoundTrip(schema, "pair", ["k", "v"], ["a", "b"]);
    });

    it("computes pair and dict types for nested positions", () => {
        expectTypeOf<SettingValue<{ k: "({si}u)" }, "k">>().toEqualTypeOf<[[string, number], number]>();
        expectTypeOf<SettingValue<{ k: "a{bs}" }, "k">>().toEqualTypeOf<Record<string, string>>();
        expectTypeOf<SettingValue<{ k: "(ii" }, "k">>().toEqualTypeOf<unknown>();
    });
});

describe("useSetting (variant types: invalid input)", () => {
    it("rejects invalid object paths and signatures with a descriptive error", async () => {
        await resetSettingsKey(SCHEMA_ID, "bus-path");
        await resetSettingsKey(SCHEMA_ID, "bus-signature");
        const paths = await renderSetting(schema, "bus-path");
        const signatures = await renderSetting(schema, "bus-signature");

        expect(() => {
            paths.result.current[1]("not a path");
        }).toThrow();

        expect(() => {
            signatures.result.current[1]("nope");
        }).toThrow();
    });

    it("rejects schema kinds that are not valid GVariant type strings", async () => {
        for (const kind of ["zz", "ii", "(ii", "a{vs}"]) {
            const schema: SettingsSchema = { id: SCHEMA_ID, path: null, keys: { count: kind } };
            await expect(renderSetting(schema, "count")).rejects.toThrow();
        }
    });

    it("rejects keys the schema object does not declare", async () => {
        const untyped: SettingsSchema = schema;
        await expect(renderSetting(untyped, "missing")).rejects.toThrow();
    });
});

describe("SettingsProvider (schema sources)", () => {
    const compileSource = (dir: string): Gio.SettingsSchemaSource => {
        writeFileSync(
            join(dir, "com.gtkx.test.source.gschema.xml"),
            `<schemalist>
                <schema id="com.gtkx.test.source" path="/com/gtkx/test/source/">
                    <key name="label" type="s"><default>'from the source'</default></key>
                </schema>
            </schemalist>`,
        );

        execFileSync("glib-compile-schemas", [dir]);

        return Gio.SettingsSchemaSource.newFromDirectory(dir, Gio.SettingsSchemaSource.getDefault());
    };

    it("looks the schema up in the source the schema object has", async () => {
        using dir = mkdtempDisposableSync(join(tmpdir(), "gtkx-schema-source-"));

        const sourced = {
            id: "com.gtkx.test.source",
            path: null,
            keys: { label: "s" },
            source: compileSource(dir.path),
        } as const satisfies SettingsSchema;

        const { result } = await renderHook(() => useSetting(sourced, "label"), {
            wrapper: settingsWrapper(sourced),
        });

        expect(result.current[0]).toBe("from the source");
    });

    it("gives the schema of its source, or of the default source, to Gio.Settings created directly", async () => {
        using dir = mkdtempDisposableSync(join(tmpdir(), "gtkx-schema-source-"));
        const source = compileSource(dir.path);
        await resetSettingsKey(SCHEMA_ID, "count");

        expect(
            new Gio.Settings({
                settingsSchema: lookupSettingsSchema({ id: "com.gtkx.test.source", source }),
            }).getString("label"),
        ).toBe("from the source");

        expect(new Gio.Settings({ settingsSchema: lookupSettingsSchema(schema) }).getInt("count")).toBe(0);
        expect(() => lookupSettingsSchema({ id: "com.gtkx.test.notInstalled" })).toThrow();
    });
});

describe("SettingsProvider (backends)", () => {
    const EnabledSetting = () => {
        const [enabled, setEnabled] = useSetting(schema, "enabled");
        const [bound, setBound] = useState<Gtk.Switch | null>(null);
        useBindSetting({ schema, key: "enabled", object: bound, property: "active" });

        return (
            <GtkBox>
                <GtkButton label={enabled ? "On" : "Off"} onClicked={() => setEnabled((stored) => !stored)} />
                <GtkSwitch ref={setBound} />
            </GtkBox>
        );
    };

    const tree = (backend: Gio.SettingsBackend) => (
        <SettingsProvider schema={schema} backend={backend}>
            <EnabledSetting />
        </SettingsProvider>
    );

    const createSettings = (backend: Gio.SettingsBackend): Gio.Settings =>
        new Gio.Settings({ settingsSchema: lookupSettingsSchema(schema), backend });

    it("reads, writes and binds the values of the backend it is given", async () => {
        await resetSettingsKey(SCHEMA_ID, "enabled");
        const shared = await renderSettings(SCHEMA_ID);
        const backend = Gio.memorySettingsBackendNew();
        const stored = createSettings(backend);
        await render(tree(backend));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Off" }));
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "On" })).toBeVisible();
        expect(screen.getByRole(Gtk.AccessibleRole.SWITCH)).toBeChecked();
        expect(stored.getBoolean("enabled")).toBe(true);
        expect(shared.getBoolean("enabled")).toBe(false);
    });

    it("follows another backend while its children stay mounted", async () => {
        const first = Gio.memorySettingsBackendNew();
        const second = Gio.memorySettingsBackendNew();
        const stored = createSettings(second);
        stored.setBoolean("enabled", true);
        const { rerender } = await render(tree(first));
        const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Off" });
        await rerender(tree(second));
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "On" })).toBe(button);
        expect(screen.getByRole(Gtk.AccessibleRole.SWITCH)).toBeChecked();
        await userEvent.click(button);
        expect(stored.getBoolean("enabled")).toBe(false);
    });
});

describe("schema imports (ranges)", () => {
    it("has the range of each key that has one, as GSettings reports it", () => {
        const settingsSchema = lookupSettingsSchema(ranged);

        const reported = Object.keys(ranged.keys).flatMap((key) => {
            const [kind, bounds] = settingsSchema.getKey(key).getRange().recursiveUnpack() as [string, unknown];

            return kind === "range" ? [[key, bounds]] : [];
        });

        expect(Object.entries(ranged.ranges).map(([key, { min, max }]) => [key, [min, max]])).toEqual(reported);
        expect(reported).toHaveLength(Object.keys(ranged.keys).length - 1);
    });

    it("types each bound as the key's value and leaves out a key without a range", () => {
        expect(ranged.ranges["font-size"]).toEqual({ min: 8, max: 32 });
        expect(ranged.ranges.offset.min).toBe(-9_007_199_254_740_993n);
        expect(ranged.ranges).not.toHaveProperty("unlimited");
        expectTypeOf(ranged.ranges["font-size"].min).toEqualTypeOf<number>();
        expectTypeOf(ranged.ranges.offset.max).toEqualTypeOf<bigint>();
        expectTypeOf(ranged.ranges).not.toHaveProperty("unlimited");
        expect(profile.at("/com/gtkx/test/useSetting/ranges/a/").ranges).toEqual({});
    });
});

describe("GSettings", () => {
    it("rejects a schema that is not installed", async () => {
        await expect(renderSettings("com.gtkx.test.notInstalled")).rejects.toThrow();
        expect(() => Gio.Settings.new("com.gtkx.test.notInstalled")).toThrow();
    });

    it("rejects a relocatable schema without a path", () => {
        expect(() => new Gio.Settings({ schemaId: profile.id })).toThrow();
        expect(() => Gio.Settings.new(profile.id)).toThrow();
    });

    it("throws for keys and children the installed schema does not declare", async () => {
        const settings = await renderSettings(SCHEMA_ID);
        expect(() => settings.getBoolean("missing")).toThrow();
        expect(() => settings.reset("missing")).toThrow();
        expect(() => settings.getChild("missing")).toThrow();
        expect(() => settings.settingsSchema?.getKey("missing")).toThrow();
    });
});

describe("change_event", () => {
    it("passes the changed keys to an overridden change_event that chains up", async () => {
        const received: GLib.Quark[][] = [];

        const WatchingSettings = registerClass(
            class extends Gio.Settings {
                protected override vfuncChangeEvent(keys: GLib.Quark[]): boolean {
                    received.push(keys);

                    return super.vfuncChangeEvent(keys);
                }
            },
            { typeName: "GtkxWatchingSettings" },
        );

        const settings = new WatchingSettings({ settingsSchema: lookupSettingsSchema(schema) });
        settings.setInt("count", 7);
        await waitFor(() => expect(received).toContainEqual([GLib.quarkFromString("count")]));
        await resetSettingsKey(SCHEMA_ID, "count");
    });
});
