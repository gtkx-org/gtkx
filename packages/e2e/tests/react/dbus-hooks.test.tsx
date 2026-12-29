import * as Gio from "@gtkx/gi/gio";
import { useDBusObject, useProperty } from "@gtkx/react";
import { act, renderHook, waitFor } from "@gtkx/testing";
import { useState } from "react";
import { describe, expect, expectTypeOf, it, onTestFinished } from "vitest";
import { openConnection } from "../helpers/dbus.js";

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
  </interface>
</node>`;

const PLAYER = "com.example.Player";
const PATH = "/com/example/Player";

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
