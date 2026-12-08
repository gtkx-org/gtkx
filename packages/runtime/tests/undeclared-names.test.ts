import * as GObject from "@gtkx/gi/gobject";
import { getHandle, getProperty, setProperty, t } from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, expectTypeOf, it } from "vitest";

const directory = mkdtempSync(join(tmpdir(), "gtkx-undeclared-names-"));
const library = join(directory, "libgtkx-undeclared-names.so");
execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/undeclared-names.c"),
    "-o",
    library,
    ...execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gobject-2.0"], { encoding: "utf8" })
        .trim()
        .split(/\s+/),
]);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const newPlayer = t.fn(library, "gtkx_undeclared_player_new", { args: [], returns: t.object("full") });
const playNative = t.fn(library, "gtkx_undeclared_player_play", {
    args: [{ type: t.object("borrowed") }],
    returns: t.void,
});
const play = (player: GObject.Object): void => {
    playNative(getHandle(player));
};

const createPlayer = (): GObject.Object => {
    const player = newPlayer();

    if (!(player instanceof GObject.Object)) {
        throw new TypeError("gtkx_undeclared_player_new returned no object");
    }

    return player;
};

describe("signals no GIR declares", () => {
    it("connect by name and receive their arguments", () => {
        const player = createPlayer();
        const sources: unknown[] = [];
        GObject.signalConnect(player, GObject.undeclared("source-setup"), (source) => sources.push(source));
        player.on(GObject.undeclared("source-setup"), (source) => sources.push(source));

        play(player);

        expect(sources).toHaveLength(2);
        expect(sources[0]).toBeInstanceOf(GObject.Object);
        expect(sources[1]).toBe(sources[0]);
        expect(sources[0]).toBe(GObject.getProperty(player, GObject.undeclared("source")));
    });

    it("disconnect a handler connected by name", () => {
        const player = createPlayer();
        let calls = 0;
        const count = (): void => {
            calls += 1;
        };
        player.once(GObject.undeclared("source-setup"), count);
        player.on(GObject.undeclared("source-setup"), count);
        play(player);
        player.off(GObject.undeclared("source-setup"), count);
        play(player);

        expect(calls).toBe(2);
    });

    it("emit by name with their arguments and return what the handlers return", () => {
        const player = createPlayer();
        const countTags = GObject.undeclared("count-tags");
        player.setProperty("tags", ["live", "lossless"]);

        expect(player.emit(countTags, 1)).toBe(3);
        expect(GObject.signalEmit(player, countTags, 0)).toBe(2);
        expectTypeOf(player.emit(countTags, 1)).toBeUnknown();
        expect(() => player.emit(countTags)).toThrow(TypeError);
    });

    it("refuse a name the type does not register", () => {
        const player = createPlayer();
        const missing = GObject.undeclared("no-such-signal");

        expect(() => player.on(missing, () => undefined)).toThrow(TypeError);
        expect(() => player.emit(missing)).toThrow(TypeError);
    });

    it("stay type errors when not marked", () => {
        const connect = (player: GObject.Object): void => {
            // @ts-expect-error source-setup is not a signal GObject.Object declares
            player.on("source-setup", () => undefined);
            // @ts-expect-error notifyy is a misspelling of a declared signal
            GObject.signalConnect(player, "notifyy", () => undefined);
            // @ts-expect-error count-tags is not a signal GObject.Object declares
            player.emit("count-tags", 1);
            player.on(GObject.undeclared("source-setup"), (source) => expectTypeOf(source).toBeUnknown());
        };

        expectTypeOf(connect).toBeFunction();
    });
});

describe("properties no GIR declares", () => {
    it("read as their ParamSpec types them", () => {
        const player = createPlayer();
        player.setProperty("volume", 0.25);
        player.setProperty("tags", ["live"]);

        expect(GObject.getProperty(player, GObject.undeclared("volume"))).toBe(0.25);
        expect(GObject.getProperty(player, GObject.undeclared("tags"))).toEqual(["live"]);
        expect(GObject.getProperty(player, GObject.undeclared("source"))).toBeNull();
        expectTypeOf(GObject.getProperty(player, GObject.undeclared("volume"))).toBeUnknown();
    });

    it("stay type errors when not marked", () => {
        const read = (player: GObject.Object): unknown => {
            // @ts-expect-error volume is not a property GObject.Object declares
            return GObject.getProperty(player, "volume");
        };

        expectTypeOf(read).toBeFunction();
    });

    it("refuse containers whose element type GObject does not record", () => {
        const player = createPlayer();
        const items = GObject.undeclared("items");
        const options = GObject.undeclared("options");

        expect(() => GObject.getProperty(player, items)).toThrow(TypeError);
        expect(() => GObject.getProperty(player, options)).toThrow(TypeError);
    });

    it("read containers through a descriptor that names their elements", () => {
        const player = createPlayer();
        const items = getProperty(player, "items", t.ptrArray(t.object("borrowed")));
        const options = getProperty(player, "options", t.hashTable(t.string("borrowed"), t.string("borrowed")));

        expect(items).toEqual([expect.any(GObject.Object), expect.any(GObject.Object)]);
        expect(options).toEqual(new Map([["mode", "gapless"]]));
    });

    it("ignore a descriptor given to GObject.getProperty or GObject.setProperty", () => {
        const player = createPlayer();
        player.setProperty("volume", 0.25);

        expect(() => {
            Reflect.apply(GObject.getProperty, undefined, [player, "items", t.ptrArray(t.object("borrowed"))]);
        }).toThrow(TypeError);
        expect(() => {
            Reflect.apply(GObject.setProperty, undefined, [player, "volume", t.float64, 0.5]);
        }).toThrow(TypeError);
        expect(GObject.getProperty(player, GObject.undeclared("volume"))).toBe(0.25);
    });

    it("name the object's type in their errors", () => {
        const player = createPlayer();

        expect(() => getProperty(player, "volumee", t.float64)).toThrow(/GtkxUndeclaredPlayer/);
        expect(() => setProperty(player, "volumee", t.float64, 1)).toThrow(/GtkxUndeclaredPlayer/);
    });
});
