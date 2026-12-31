import * as Gio from "@gtkx/gi/gio";
import { describe, expect, it } from "vitest";
import schema from "../fixtures/com.gtkx.test.useSetting.gschema.xml";
import { TextBackend } from "../helpers/settings-backend.js";

const PATH = "/com/gtkx/test/useSetting/";

const createSettings = () => {
    const backend = new TextBackend();
    const settings = Gio.Settings.newWithBackend(schema.id, backend);
    const changed: string[] = [];
    settings.on("changed", (key) => changed.push(`${key}: ${settings.getValue(key).print(false)}`));

    return { backend, settings, changed };
};

describe("a Gio.SettingsBackend written in JavaScript", () => {
    it("stores a value that settings write, and announces it to their handlers", () => {
        const { backend, settings, changed } = createSettings();
        settings.setInt("count", 7);
        expect(backend.stored.get(`${PATH}count`)).toBe("7");
        expect(settings.getInt("count")).toBe(7);
        expect(changed).toEqual(["count: 7"]);
    });

    it("drops the value of a key that settings reset, which reads its default again", () => {
        const { backend, settings, changed } = createSettings();
        settings.setInt("count", 7);
        settings.reset("count");
        expect(backend.stored.size).toBe(0);
        expect(settings.getInt("count")).toBe(0);
        expect(changed).toEqual(["count: 7", "count: 0"]);
    });

    it("stores delayed changes in one write, a reset among them, for handlers that read the values", () => {
        const { backend, settings, changed } = createSettings();
        settings.setBoolean("enabled", true);
        changed.length = 0;
        const delayed = Gio.Settings.newWithBackend(schema.id, backend);
        const applied: string[] = [];
        delayed.delay();
        delayed.setInt("count", 3);
        delayed.reset("enabled");
        delayed.setString("label", "applied");
        delayed.on("changed", (key) => applied.push(`${key}: ${delayed.getValue(key).print(false)}`));
        delayed.apply();
        expect(applied).toEqual([]);
        expect(backend.stored.keys().toArray().toSorted()).toEqual([`${PATH}count`, `${PATH}label`]);
        expect(changed.toSorted()).toEqual(["count: 3", "enabled: false", "label: 'applied'"]);
        expect(delayed.getHasUnapplied()).toBe(false);
    });

    it("announces changes made outside GTKX by key, keys and path", () => {
        const { backend, changed } = createSettings();
        backend.stored.set(`${PATH}count`, "5");
        backend.changed(`${PATH}count`, null);
        backend.keysChanged(PATH, ["count"], null);
        backend.pathChanged(PATH, null);
        expect(changed.filter((entry) => entry === "count: 5")).toHaveLength(3);
    });
});
