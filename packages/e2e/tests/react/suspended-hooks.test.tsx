import type * as Gtk from "@gtkx/gi/gtk";
import type { ReactNode } from "react";
import * as Gio from "@gtkx/gi/gio";
import { GtkBox, GtkLabel, GtkSwitch } from "@gtkx/jsx/gtk";
import {
    SettingsProvider,
    type SettingsSchema,
    useBindSetting,
    useBusName,
    useDBusObject,
    useParentWindow,
    useSignal,
    useTickCallback,
} from "@gtkx/react";
import { act, render, screen, waitFor } from "@gtkx/testing";
import { Activity, createRef, StrictMode, Suspense, use, useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { hasNameOwner, openConnection } from "../helpers/dbus.js";
import { resetSettingsKey } from "../helpers/settings.js";

type BoundaryProps = { isHidden: boolean; children?: ReactNode };
type Setup = { service: Gio.DBusConnection; client: Gio.DBusConnection };

const SCHEMA: SettingsSchema<{ enabled: "b" }> = {
    id: "com.gtkx.test.useSetting",
    path: null,
    keys: { enabled: "b" },
};

const PLAYER_XML = `<node>
  <interface name="com.example.Player">
    <property name="Title" type="s" access="read"/>
  </interface>
</node>`;

const PLAYER = "com.example.Player";
const PATH = "/com/example/Player";
const NAME = `com.example.Suspended${process.pid}`;
const pending = new Promise<never>(() => undefined);

const Pending = ({ isPending }: { isPending: boolean }) => {
    if (isPending) {
        use(pending);
    }

    return null;
};

const SuspenseBoundary = ({ isHidden, children }: BoundaryProps) => (
    <Suspense fallback={<GtkLabel label="Loading" />}>
        {children}
        <Pending isPending={isHidden} />
    </Suspense>
);

const ActivityBoundary = ({ isHidden, children }: BoundaryProps) => (
    <Activity mode={isHidden ? "hidden" : "visible"}>{children}</Activity>
);

const Listener = ({ action, onActivate }: { action: Gio.SimpleAction; onActivate: () => void }) => {
    useSignal(action, "activate", onActivate);

    return null;
};

const UnmapListener = ({ onUnmap }: { onUnmap: () => void }) => {
    const [label, setLabel] = useState<Gtk.Label | null>(null);
    useSignal(label, "unmap", onUnmap);

    return <GtkLabel ref={setLabel} label="Mapped" />;
};

const Ticker = ({ onTick }: { onTick: () => void }) => {
    useTickCallback(useParentWindow(), onTick);

    return null;
};

const Player = ({
    connection,
    path = PATH,
    title,
}: {
    connection: Gio.DBusConnection;
    path?: string;
    title: string;
}) => {
    useDBusObject(connection, path, PLAYER_XML, PLAYER, { Title: title });

    return null;
};

const NameOwner = ({ connection }: { connection: Gio.DBusConnection }) => (
    <GtkLabel label={`Owner: ${useBusName(connection, NAME)}`} />
);

const BoundSwitch = ({ target }: { target: Gtk.Switch | null }) => {
    useBindSetting({ schema: SCHEMA, key: "enabled", object: target, property: "active" });

    return null;
};

const OwnSwitch = () => {
    const [toggle, setToggle] = useState<Gtk.Switch | null>(null);
    useBindSetting({ schema: SCHEMA, key: "enabled", object: toggle, property: "active" });

    return <GtkSwitch name="toggle" ref={setToggle} />;
};

const connect = async (): Promise<Setup> => {
    const [service, client] = await Promise.all([openConnection(), openConnection()]);

    onTestFinished(() => {
        service.closeSync(null);
        client.closeSync(null);
    });

    return { service, client };
};

const createProxy = ({ service, client }: Setup, path = PATH) =>
    Gio.createDBusProxy(client, service.getUniqueName(), path, PLAYER_XML, PLAYER);

const readTitle = async (setup: Setup, path?: string): Promise<string | null> => (await createProxy(setup, path)).Title;

const mounted = <T,>(value: T | null): T => {
    if (value === null) {
        throw new Error("Expected the element to be mounted");
    }

    return value;
};

describe("hooks while their Suspense boundary shows its fallback", () => {
    it("runs a signal handler until the component unmounts", async () => {
        const action = Gio.SimpleAction.new("play", null);
        const onActivate = vi.fn<() => void>();

        const App = ({ isHidden }: { isHidden: boolean }) => (
            <SuspenseBoundary isHidden={isHidden}>
                <Listener action={action} onActivate={onActivate} />
            </SuspenseBoundary>
        );

        const { rerender, unmount } = await render(<App isHidden={false} />);
        await rerender(<App isHidden />);
        await act(() => action.activate(null));
        expect(onActivate).toHaveBeenCalledTimes(1);
        await rerender(<App isHidden={false} />);
        await act(() => action.activate(null));
        expect(onActivate).toHaveBeenCalledTimes(2);
        await rerender(<App isHidden />);
        await unmount();
        action.activate(null);
        expect(onActivate).toHaveBeenCalledTimes(2);
    });

    it("runs a tick callback", async () => {
        const onTick = vi.fn<() => void>();

        const App = ({ isHidden }: { isHidden: boolean }) => (
            <SuspenseBoundary isHidden={isHidden}>
                <Ticker onTick={onTick} />
            </SuspenseBoundary>
        );

        const { rerender } = await render(<App isHidden={false} />);
        await rerender(<App isHidden />);
        onTick.mockClear();

        await waitFor(() => {
            expect(onTick.mock.calls.length).toBeGreaterThanOrEqual(3);
        });
    });

    it("answers D-Bus clients and reports what changed once the content is back", async () => {
        const setup = await connect();

        const App = ({ isHidden, title }: { isHidden: boolean; title: string }) => (
            <SuspenseBoundary isHidden={isHidden}>
                <Player connection={setup.service} title={title} />
            </SuspenseBoundary>
        );

        const { rerender } = await render(<App isHidden={false} title="One" />);
        const proxy = await createProxy(setup);
        await rerender(<App isHidden title="Two" />);
        await expect(readTitle(setup)).resolves.toBe("One");
        await rerender(<App isHidden={false} title="Two" />);

        await waitFor(() => {
            expect(proxy.Title).toBe("Two");
        });
    });

    it("keeps the bus name until the component unmounts", async () => {
        const { service, client } = await connect();

        const App = ({ isHidden }: { isHidden: boolean }) => (
            <SuspenseBoundary isHidden={isHidden}>
                <NameOwner connection={service} />
            </SuspenseBoundary>
        );

        const { rerender, unmount } = await render(<App isHidden={false} />);
        await screen.findByText("Owner: true");
        await rerender(<App isHidden />);
        await expect(hasNameOwner(client, NAME)).resolves.toBe(true);
        await unmount();
        await expect(hasNameOwner(client, NAME)).resolves.toBe(false);
    });

    it.each([
        { target: "of the boundary's content", isOwn: true },
        { target: "outside the boundary", isOwn: false },
    ])("keeps a setting bound to a widget $target", async ({ isOwn }) => {
        await resetSettingsKey(SCHEMA.id, "enabled");
        const settings = createRef<Gio.Settings>();
        const outer = createRef<Gtk.Switch>();
        await render(<GtkSwitch ref={outer} />);

        const App = ({ isHidden }: { isHidden: boolean }) => (
            <SettingsProvider ref={settings} schema={SCHEMA}>
                <SuspenseBoundary isHidden={isHidden}>
                    {isOwn ? <OwnSwitch /> : <BoundSwitch target={outer.current} />}
                </SuspenseBoundary>
            </SettingsProvider>
        );

        const { rerender } = await render(<App isHidden={false} />);
        const toggle = isOwn ? screen.getByName<Gtk.Switch>("toggle") : mounted(outer.current);
        await rerender(<App isHidden />);
        await act(() => toggle.setActive(true));
        expect(mounted(settings.current).getBoolean("enabled")).toBe(true);
        await rerender(<App isHidden={false} />);
        expect(toggle.getActive()).toBe(true);
        await resetSettingsKey(SCHEMA.id, "enabled");
    });
});

describe("hooks in a hidden Activity", () => {
    it("stops a signal handler and takes the object off the bus until the content is shown", async () => {
        const setup = await connect();
        const action = Gio.SimpleAction.new("play", null);
        const onActivate = vi.fn<() => void>();

        const App = ({ isHidden }: { isHidden: boolean }) => (
            <ActivityBoundary isHidden={isHidden}>
                <Listener action={action} onActivate={onActivate} />
                <Player connection={setup.service} title="Song" />
            </ActivityBoundary>
        );

        const { rerender } = await render(<App isHidden={false} />);
        await rerender(<App isHidden />);
        await act(() => action.activate(null));
        expect(onActivate).not.toHaveBeenCalled();
        await expect(readTitle(setup)).resolves.toBeNull();
        await rerender(<App isHidden={false} />);
        await act(() => action.activate(null));
        expect(onActivate).toHaveBeenCalledOnce();
        await expect(readTitle(setup)).resolves.toBe("Song");
    });

    it("releases the bus name until the content is shown", async () => {
        const { service, client } = await connect();

        const App = ({ isHidden }: { isHidden: boolean }) => (
            <ActivityBoundary isHidden={isHidden}>
                <NameOwner connection={service} />
            </ActivityBoundary>
        );

        const { rerender } = await render(<App isHidden={false} />);
        await screen.findByText("Owner: true");
        await rerender(<App isHidden />);
        await expect(hasNameOwner(client, NAME)).resolves.toBe(false);
        await rerender(<App isHidden={false} />);
        await screen.findByText("Owner: true");
        await expect(hasNameOwner(client, NAME)).resolves.toBe(true);
    });
});

describe("hooks whose targets change in one commit", () => {
    it("exchanges the paths of two D-Bus objects", async () => {
        const setup = await connect();

        const App = ({ paths: [first, second] }: { paths: [string, string] }) => (
            <StrictMode>
                <Player connection={setup.service} path={first} title="First" />
                <Player connection={setup.service} path={second} title="Second" />
            </StrictMode>
        );

        const { rerender } = await render(<App paths={["/a", "/b"]} />);

        await expect(Promise.all([readTitle(setup, "/a"), readTitle(setup, "/b")])).resolves.toEqual([
            "First",
            "Second",
        ]);

        await rerender(<App paths={["/b", "/a"]} />);

        await expect(Promise.all([readTitle(setup, "/a"), readTitle(setup, "/b")])).resolves.toEqual([
            "Second",
            "First",
        ]);
    });

    it("exchanges the widgets of two bound settings", async () => {
        await resetSettingsKey(SCHEMA.id, "enabled");
        const settings = createRef<Gio.Settings>();
        const [first, second] = [createRef<Gtk.Switch>(), createRef<Gtk.Switch>()];

        await render(
            <GtkBox>
                <GtkSwitch ref={first} />
                <GtkSwitch ref={second} />
            </GtkBox>,
        );

        const App = ({ targets }: { targets: (Gtk.Switch | null)[] }) => (
            <SettingsProvider ref={settings} schema={SCHEMA}>
                <BoundSwitch target={targets[0] ?? null} />
                <BoundSwitch target={targets[1] ?? null} />
            </SettingsProvider>
        );

        const { rerender } = await render(<App targets={[first.current, second.current]} />);
        await rerender(<App targets={[second.current, first.current]} />);
        await act(() => mounted(settings.current).setBoolean("enabled", true));

        await waitFor(() => {
            expect([first.current?.getActive(), second.current?.getActive()]).toEqual([true, true]);
        });

        await resetSettingsKey(SCHEMA.id, "enabled");
    });

    it("runs no signal handler for what the removal of its component emits", async () => {
        const onUnmap = vi.fn<() => void>();
        const { rerender } = await render(<UnmapListener onUnmap={onUnmap} />);
        await rerender(<GtkLabel label="Other" />);
        expect(onUnmap).not.toHaveBeenCalled();
    });
});
