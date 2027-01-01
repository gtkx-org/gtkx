import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import { useBusName, useDBusObject, useProperty } from "@gtkx/react";
import { act, renderHook, waitFor } from "@gtkx/testing";
import { StrictMode, useRef, useState } from "react";
import { describe, expect, expectTypeOf, it, onTestFinished, vi } from "vitest";
import { hasNameOwner, openConnection } from "../helpers/dbus.js";

type Player = Gio.DBusInterfaceProxy<typeof PLAYER_XML, typeof PLAYER>;
type Implementation = Gio.DBusImplementation<typeof PLAYER_XML, typeof PLAYER>;
type ExportProps = { connection: Gio.DBusConnection | null; objectPath: string };
type Change = [changed: unknown, invalidated: string[]];

const PLAYER_XML = `<node>
  <interface name="com.example.Player">
    <method name="Skip">
      <arg type="u" name="count" direction="in"/>
      <arg type="u" name="position" direction="out"/>
    </method>
    <property name="Status" type="s" access="read"/>
    <property name="CanSeek" type="b" access="read"/>
    <property name="Tracks" type="as" access="read"/>
    <property name="Volume" type="d" access="readwrite"/>
    <property name="Secret" type="s" access="write"/>
    <signal name="Seeked">
      <arg type="x" name="position"/>
    </signal>
  </interface>
</node>`;

const PLAYER = "com.example.Player";
const PATH = "/com/example/Player";
const NAME = `com.example.Player${process.pid}`;

const PLAYLIST_XML = `<node>
  <interface name="com.example.Playlist">
    <property name="Tracks" type="a(us)" access="readwrite"/>
    <property name="Current" type="(sa(us))" access="readwrite"/>
  </interface>
</node>`;

const PLAYLIST = "com.example.Playlist";

const createImplementation = (values: Partial<Implementation> = {}): Implementation => ({
    Skip: (count) => count,
    Status: "Stopped",
    CanSeek: false,
    Tracks: ["first"],
    Volume: 1,
    Secret: "",
    ...values,
});

const connect = async (): Promise<Gio.DBusConnection> => {
    const connection = await openConnection();

    onTestFinished(() => {
        if (!connection.isClosed()) {
            connection.closeSync(null);
        }
    });

    return connection;
};

const createProxy = async (service: Gio.DBusConnection, objectPath = PATH): Promise<Player> =>
    Gio.createDBusProxy(await connect(), service.getUniqueName(), objectPath, PLAYER_XML, PLAYER);

const exportPlayer = async (values?: Partial<Implementation>) => {
    const service = await connect();
    const player = Gio.exportDBusObject(service, PATH, PLAYER_XML, PLAYER, createImplementation(values));

    return { service, player, proxy: await createProxy(service) };
};

const recordChanges = (proxy: Gio.DBusProxy): Change[] => {
    const changes: Change[] = [];

    proxy.connect("g-properties-changed", (changed, invalidated) => {
        changes.push([changed.recursiveUnpack(), invalidated]);
    });

    return changes;
};

const useUnknownProperty = (proxy: Player) =>
    // @ts-expect-error the interface declares no property Statsu
    useProperty(proxy, "Statsu");

const useWriteOnlyProperty = (proxy: Player) =>
    // @ts-expect-error a client can only write Secret
    useProperty(proxy, "Secret");

const useMethod = (proxy: Player) =>
    // @ts-expect-error Skip is a method
    useProperty(proxy, "Skip");

const useReadOnlyHandler = (service: Gio.DBusConnection) =>
    useDBusObject(service, PATH, PLAYER_XML, PLAYER, {
        ...createImplementation(),
        // @ts-expect-error a client can only read Status
        Status: { value: "Stopped", onChange: () => undefined },
    });

const useMismatchedHandler = (service: Gio.DBusConnection) =>
    useDBusObject(service, PATH, PLAYER_XML, PLAYER, {
        ...createImplementation(),
        // @ts-expect-error Volume is a number
        Volume: { value: 1, onChange: (volume: string) => volume },
    });

const useMismatchedRows = (service: Gio.DBusConnection, titles: string[]) =>
    useDBusObject(service, PATH, PLAYLIST_XML, PLAYLIST, {
        // @ts-expect-error the first item of a row is a number
        Tracks: { value: titles.map((title) => [title, 0]), onChange: () => undefined },
        Current: ["first", []],
    });

const useComputedVolume = (service: Gio.DBusConnection, compute: <T = number>(next: (previous: T) => T) => T) =>
    useDBusObject(service, PATH, PLAYER_XML, PLAYER, {
        ...createImplementation(),
        Volume: { value: compute((previous) => previous / 2), onChange: () => undefined },
    });

const emitMisspelledSignal = (player: ReturnType<typeof usePlayer>) => {
    // @ts-expect-error the interface declares no signal Seekd
    player.emitSignal("Seekd", 1n);
};

const usePlayer = (connection: Gio.DBusConnection | null) =>
    useDBusObject(connection, PATH, PLAYER_XML, PLAYER, createImplementation());

const recordSignals = (proxy: Gio.DBusProxy): unknown[] => {
    const signals: unknown[] = [];

    proxy.connect("g-signal", (_sender, name, parameters) => {
        signals.push([name, parameters.deepUnpack()]);
    });

    return signals;
};

describe("useProperty (D-Bus proxies)", () => {
    it("follows a D-Bus property until the service leaves", async () => {
        const { service, player, proxy } = await exportPlayer();
        const { result } = await renderHook(() => useProperty(proxy, "Status"));
        expect(result.current).toBe("Stopped");
        player.setImplementation(createImplementation({ Status: "Playing" }));

        await waitFor(() => {
            expect(result.current).toBe("Playing");
        });

        service.closeSync(null);

        await waitFor(() => {
            expect(result.current).toBeNull();
        });
    });

    it("reads the proxy and the property it is given last", async () => {
        const first = await exportPlayer({ Status: "Paused" });
        const second = await exportPlayer({ Status: "Playing" });

        const { result, rerender } = await renderHook(
            ({ proxy, name }: { proxy: Player | null; name: "Status" | "CanSeek" }) => useProperty(proxy, name),
            { initialProps: { proxy: first.proxy, name: "Status" } },
        );

        expect(result.current).toBe("Paused");
        await rerender({ proxy: first.proxy, name: "CanSeek" });
        expect(result.current).toBe(false);
        await rerender({ proxy: second.proxy, name: "Status" });
        expect(result.current).toBe("Playing");
        await rerender({ proxy: null, name: "Status" });
        expect(result.current).toBeUndefined();
    });

    it("keeps an array until the service reports one with other items", async () => {
        const { player, proxy } = await exportPlayer();
        const { result } = await renderHook(() => useProperty(proxy, "Tracks"));
        const changes = recordChanges(proxy);
        const tracks = result.current;
        expect(tracks).toEqual(["first"]);
        player.emitPropertyChanged("Tracks");
        player.emitPropertyChanged("Status");

        await waitFor(() => {
            expect(changes).toHaveLength(2);
        });

        expect(result.current).toBe(tracks);
        player.setImplementation(createImplementation({ Tracks: ["first", "second"] }));

        await waitFor(() => {
            expect(result.current).toEqual(["first", "second"]);
        });
    });

    it("still follows the GObject properties of the proxy", async () => {
        const { service, proxy } = await exportPlayer();
        const { result } = await renderHook(() => useProperty(proxy, "gNameOwner"));
        expect(result.current).toBe(service.getUniqueName());
        service.closeSync(null);

        await waitFor(() => {
            expect(result.current).toBeNull();
        });
    });

    it("types the value from the interface's XML", () => {
        const useStatus = (proxy: Player) => useProperty(proxy, "Status");
        const useOptionalTracks = (proxy: Player | null) => useProperty(proxy, "Tracks");
        const useNameOwner = (proxy: Player) => useProperty(proxy, "gNameOwner");
        const useUntyped = (proxy: Gio.DBusInterfaceProxy) => useProperty(proxy, "Status");
        expectTypeOf(useStatus).returns.toEqualTypeOf<string | null>();
        expectTypeOf(useOptionalTracks).returns.toEqualTypeOf<string[] | null | undefined>();
        expectTypeOf(useNameOwner).returns.toEqualTypeOf<string | null>();
        expectTypeOf(useUntyped).returns.toBeUnknown();
        expectTypeOf(useUnknownProperty).toBeFunction();
        expectTypeOf(useWriteOnlyProperty).toBeFunction();
        expectTypeOf(useMethod).toBeFunction();
    });
});

describe("useDBusObject", () => {
    it("reports the values that a commit changes in one signal", async () => {
        const service = await connect();

        const { rerender } = await renderHook(
            (values: Partial<Implementation>) => {
                useDBusObject(service, PATH, PLAYER_XML, PLAYER, createImplementation(values));
            },
            { initialProps: {} },
        );

        const proxy = await createProxy(service);
        const changes = recordChanges(proxy);
        expect([proxy.Status, proxy.CanSeek, proxy.Tracks]).toEqual(["Stopped", false, ["first"]]);
        await rerender({ Status: "Playing", CanSeek: true });
        await rerender({ Status: "Playing", CanSeek: true, Tracks: ["first"] });
        await rerender({ Status: "Paused", CanSeek: true, Tracks: ["first"] });

        await waitFor(() => {
            expect(proxy.Status).toBe("Paused");
        });

        expect(changes).toEqual([
            [{ Status: "Playing", CanSeek: true }, []],
            [{ Status: "Paused" }, []],
        ]);
    });

    it("runs each call on the state the previous call set", async () => {
        const service = await connect();

        const { result } = await renderHook(() => {
            const [position, setPosition] = useState(0);

            useDBusObject(
                service,
                PATH,
                PLAYER_XML,
                PLAYER,
                createImplementation({
                    Skip(count) {
                        setPosition(position + count);

                        return position + count;
                    },
                }),
            );

            return position;
        });

        const proxy = await createProxy(service);
        const calls = Promise.all([proxy.Skip(1), proxy.Skip(2), proxy.Skip(3)]);

        await waitFor(() => {
            expect(result.current).toBe(6);
        });

        await expect(calls).resolves.toEqual([1, 3, 6]);
    });

    it("reports a property that a client writes once its setter has changed the state", async () => {
        const service = await connect();

        await renderHook(() => {
            const [volume, setVolume] = useState(1);

            useDBusObject(service, PATH, PLAYER_XML, PLAYER, {
                ...createImplementation(),
                get Volume() {
                    return volume;
                },
                set Volume(value) {
                    setVolume(Math.min(value, 1));
                },
            });
        });

        const proxy = await createProxy(service);
        await act(() => proxy.setRemoteProperty("Volume", 0.5));

        await waitFor(() => {
            expect(proxy.Volume).toBe(0.5);
        });

        await act(() => proxy.setRemoteProperty("Volume", 7));

        await waitFor(() => {
            expect(proxy.Volume).toBe(1);
        });
    });

    it("exports the object at the path it is given last until it unmounts", async () => {
        const service = await connect();
        const initialProps: ExportProps = { connection: null, objectPath: "/a" };

        const { rerender, unmount } = await renderHook(
            ({ connection, objectPath }: ExportProps) => {
                useDBusObject(connection, objectPath, PLAYER_XML, PLAYER, createImplementation());
            },
            { initialProps },
        );

        const answers = async (objectPath: string): Promise<boolean> => {
            const proxy = await createProxy(service, objectPath);

            return proxy.Skip(1).then(
                () => true,
                () => false,
            );
        };

        await expect(answers("/a")).resolves.toBe(false);
        await rerender({ connection: service, objectPath: "/a" });
        await expect(answers("/a")).resolves.toBe(true);
        await rerender({ connection: service, objectPath: "/b" });
        await expect(Promise.all([answers("/a"), answers("/b")])).resolves.toEqual([false, true]);
        await unmount();
        await expect(answers("/b")).resolves.toBe(false);
    });

    it("calls the methods of an instance with private state", async () => {
        class PrivatePlayer {
            #position = 0;

            readonly Status = "Stopped";

            readonly CanSeek = false;

            readonly Tracks: string[] = [];

            Volume = 1;

            Secret = "";

            Skip(count: number): number {
                this.#position += count;

                return this.#position;
            }
        }

        const service = await connect();
        const player = new PrivatePlayer();

        await renderHook(() => {
            useDBusObject(service, PATH, PLAYER_XML, PLAYER, player);
        });

        const proxy = await createProxy(service);
        await expect(proxy.Skip(2)).resolves.toBe(2);
        await expect(proxy.Skip(2)).resolves.toBe(4);
    });

    it("throws for a value that does not fit its property's type", async () => {
        const service = await connect();
        const xml: string = PLAYER_XML;

        await expect(
            renderHook(() => {
                useDBusObject(service, PATH, xml, PLAYER, { ...createImplementation(), Status: 7 });
            }),
        ).rejects.toThrow(TypeError);
    });
});

describe("useDBusObject (writable properties)", () => {
    it("reads the value and runs the handler with what a client writes", async () => {
        const service = await connect();
        const onSecretChange = vi.fn();

        const { result } = await renderHook(() => {
            const [volume, setVolume] = useState(0.2);

            useDBusObject(service, PATH, PLAYER_XML, PLAYER, {
                ...createImplementation(),
                Volume: { value: volume, onChange: (value) => setVolume(Math.min(value, 1)) },
                Secret: { onChange: onSecretChange },
            });

            return volume;
        });

        const proxy = await createProxy(service);
        const changes = recordChanges(proxy);
        expect(proxy.Volume).toBe(0.2);
        await act(() => proxy.setRemoteProperty("Volume", 7));
        expect(result.current).toBe(1);

        await waitFor(() => {
            expect(changes).toEqual([[{ Volume: 1 }, []]]);
        });

        await act(() => proxy.setRemoteProperty("Secret", "hunter2"));
        expect(onSecretChange).toHaveBeenCalledExactlyOnceWith("hunter2");
    });

    it("takes a value of mapped tuples", async () => {
        const service = await connect();

        const { result } = await renderHook(() => {
            const [titles, setTitles] = useState(["first", "second"]);

            useDBusObject(service, PATH, PLAYLIST_XML, PLAYLIST, {
                Tracks: {
                    value: titles.map((title, index) => [index, title]),
                    onChange: (tracks) => {
                        expectTypeOf(tracks).toEqualTypeOf<[number, string][]>();
                        setTitles(tracks.map(([, title]) => title));
                    },
                },
                Current: {
                    value: ["Queue", titles.map((title, index) => [index, title])],
                    onChange: () => undefined,
                },
            });

            return titles;
        });

        const proxy = await Gio.createDBusProxy(await connect(), service.getUniqueName(), PATH, PLAYLIST_XML, PLAYLIST);

        const rows = [
            [0, "first"],
            [1, "second"],
        ];

        expect(proxy.Tracks).toEqual(rows);
        expect(proxy.Current).toEqual(["Queue", rows]);
        await act(() => proxy.setRemoteProperty("Tracks", [[0, "third"]]));
        expect(result.current).toEqual(["third"]);
    });

    it("refuses a write whose handler throws", async () => {
        const service = await connect();

        await renderHook(() =>
            useDBusObject(service, PATH, PLAYER_XML, PLAYER, {
                ...createImplementation(),
                Volume: {
                    value: 1,
                    onChange: () => {
                        throw new Error("The volume is locked");
                    },
                },
            }),
        );

        const proxy = await createProxy(service);
        await expect(proxy.setRemoteProperty("Volume", 0.5)).rejects.toThrow(GLib.Error);
    });

    it("gives the methods the value through this", async () => {
        const service = await connect();

        const { result } = await renderHook(() => {
            const [volume, setVolume] = useState(0.5);

            useDBusObject(service, PATH, PLAYER_XML, PLAYER, {
                ...createImplementation(),
                Skip(count) {
                    this.Volume += count;

                    return count;
                },
                Volume: { value: volume, onChange: setVolume },
            });

            return volume;
        });

        const proxy = await createProxy(service);
        await act(() => proxy.Skip(2));
        expect(result.current).toBe(2.5);
    });

    it("types the handler from the interface's XML", () => {
        type Controlled = Gio.DBusControlledProperties<typeof PLAYER_XML, typeof PLAYER>;
        expectTypeOf<keyof Controlled>().toEqualTypeOf<"Volume" | "Secret">();
        expectTypeOf<Controlled["Volume"]>().toMatchObjectType<{ value: number; onChange: (value: number) => void }>();
        expectTypeOf<Controlled["Secret"]>().toEqualTypeOf<{ onChange: (value: string) => void }>();
        expectTypeOf(useReadOnlyHandler).toBeFunction();
        expectTypeOf(useMismatchedHandler).toBeFunction();
        expectTypeOf(useMismatchedRows).toBeFunction();
        expectTypeOf(useComputedVolume).toBeFunction();
    });
});

describe("useDBusObject (reports)", () => {
    it("reads each property once when it mounts and reports the first change of a getter", async () => {
        const service = await connect();
        const onRead = vi.fn();

        const { rerender } = await renderHook(
            ({ title }: { title: string }) => {
                const titleRef = useRef(title);
                titleRef.current = title;

                useDBusObject(service, PATH, PLAYER_XML, PLAYER, {
                    ...createImplementation(),
                    get Status() {
                        onRead();

                        return titleRef.current;
                    },
                });
            },
            { initialProps: { title: "One" } },
        );

        expect(onRead).toHaveBeenCalledOnce();
        const proxy = await createProxy(service);
        await rerender({ title: "Two" });

        await waitFor(() => {
            expect(proxy.Status).toBe("Two");
        });
    });

    it("emits the interface's signals through one emitter while there is a connection", async () => {
        const service = await connect();
        const initialProps: { connection: Gio.DBusConnection | null } = { connection: null };
        const { result, rerender } = await renderHook(({ connection }) => usePlayer(connection), { initialProps });
        const player = result.current;
        player.emitSignal("Seeked", 1n);
        await rerender({ connection: service });
        const signals = recordSignals(await createProxy(service));
        expect(result.current).toBe(player);
        player.emitSignal("Seeked", 2n);

        await waitFor(() => {
            expect(signals).toEqual([["Seeked", [2n]]]);
        });

        expectTypeOf(player.emitSignal<"Seeked">).parameters.toEqualTypeOf<
            [name: "Seeked", position: number | bigint]
        >();

        expectTypeOf(emitMisspelledSignal).toBeFunction();
    });
});

describe("useBusName", () => {
    const ownName = (connection: Gio.DBusConnection, flags?: Gio.BusNameOwnerFlags) =>
        renderHook(() => useBusName(connection, NAME, flags), { wrapper: StrictMode });

    it("returns null until the bus answers, and then whether the app has the name", async () => {
        const [first, second] = await Promise.all([connect(), connect()]);
        const answers: (boolean | null)[] = [];

        const owner = await renderHook(() => {
            const isOwner = useBusName(first, NAME);
            answers.push(isOwner);

            return isOwner;
        });

        await waitFor(() => expect(owner.result.current).toBe(true));
        expect([...new Set(answers)]).toEqual([null, true]);
        const waiting = await ownName(second);
        await waitFor(() => expect(waiting.result.current).toBe(false));
        await owner.unmount();
        await waitFor(() => expect(waiting.result.current).toBe(true));
    });

    it("lets a client call the object as soon as the name appears", async () => {
        const [service, client] = await Promise.all([connect(), connect()]);
        const statuses: Promise<string>[] = [];

        const readStatus = async () =>
            (await Gio.createDBusProxy(client, NAME, PATH, PLAYER_XML, PLAYER)).getRemoteProperty("Status");

        const watch = Gio.busWatchNameOnConnection(
            client,
            NAME,
            Gio.BusNameWatcherFlags.NONE,
            () => {
                statuses.push(readStatus());
            },
            null,
        );

        const { result } = await renderHook(() => {
            const isOwner = useBusName(service, NAME);
            usePlayer(service);

            return isOwner;
        });

        await waitFor(() => expect(result.current).toBe(true));
        await waitFor(() => expect(statuses).toHaveLength(1));
        await expect(Promise.all(statuses)).resolves.toEqual(["Stopped"]);
        Gio.busUnwatchName(watch);
    });

    it("owns the name and the connection it is given last until it unmounts", async () => {
        const [service, client] = await Promise.all([connect(), connect()]);
        const other = `${NAME}.Other`;
        const initialProps: { connection: Gio.DBusConnection | null; name: string } = { connection: null, name: NAME };

        const { result, rerender, unmount } = await renderHook(
            ({ connection, name }: typeof initialProps) => useBusName(connection, name),
            { initialProps },
        );

        const readOwned = () => Promise.all([hasNameOwner(client, NAME), hasNameOwner(client, other)]);
        expect(result.current).toBeNull();
        await expect(readOwned()).resolves.toEqual([false, false]);
        await rerender({ connection: service, name: NAME });
        await waitFor(() => expect(result.current).toBe(true));
        await expect(readOwned()).resolves.toEqual([true, false]);
        await rerender({ connection: service, name: other });
        await waitFor(() => expect(result.current).toBe(true));
        await expect(readOwned()).resolves.toEqual([false, true]);
        await rerender({ connection: null, name: other });
        expect(result.current).toBeNull();
        await expect(readOwned()).resolves.toEqual([false, false]);
        await rerender({ connection: service, name: NAME });
        await waitFor(() => expect(result.current).toBe(true));
        await unmount();
        await expect(readOwned()).resolves.toEqual([false, false]);
    });

    it("takes the name from an app that allows it", async () => {
        const [first, second] = await Promise.all([connect(), connect()]);
        const owner = await ownName(first, Gio.BusNameOwnerFlags.ALLOW_REPLACEMENT);
        await waitFor(() => expect(owner.result.current).toBe(true));
        const next = await ownName(second, Gio.BusNameOwnerFlags.REPLACE);
        await waitFor(() => expect(next.result.current).toBe(true));
        await waitFor(() => expect(owner.result.current).toBe(false));
    });

    it("says that the app lost the name when the connection closes", async () => {
        const service = await connect();
        const { result } = await ownName(service);
        await waitFor(() => expect(result.current).toBe(true));
        service.closeSync(null);
        await waitFor(() => expect(result.current).toBe(false));
    });

    it("throws for a name that no app can own", async () => {
        const service = await connect();

        await Promise.all(
            ["not a name", service.getUniqueName() ?? ""].map((name) =>
                expect(renderHook(() => useBusName(service, name))).rejects.toThrow(TypeError),
            ),
        );
    });
});
