import * as GIMarshallingTests from "@gtkx/gi/gimarshallingtests";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Regress from "@gtkx/gi/regress";
import { registerClass } from "@gtkx/runtime";
import { t } from "@gtkx/runtime/internal";
import { fork } from "node:child_process";
import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { assert, expect, onTestFinished, test, vi } from "vitest";
import { createTypeNameFactory } from "../helpers/unique-name.js";
import { workspaceLoader } from "./helpers/fixture-process.js";
import { collectLogMessages } from "./helpers/log.js";

const uniqueName = createTypeNameFactory("Errors");

const initIgnoringErrors = t.fn("libgio-2.0.so.0", "g_initable_init", {
    args: [{ type: t.object("borrowed") }, { type: t.object("borrowed") }, { type: t.object("borrowed") }],
    returns: t.boolean,
});

const marshallingDomain = () => GLib.quarkFromString(GIMarshallingTests.CONSTANT_GERROR_DOMAIN);
const ioDomain = () => GLib.quarkFromString("g-io-error-quark");

const thrownBy = (run: () => unknown): unknown => {
    try {
        run();
    } catch (error) {
        return error;
    }

    return undefined;
};

const createFailing = (vfuncInit: () => boolean) => {
    class Failing extends GObject.Object {}
    Object.assign(Failing.prototype, { vfuncInit });
    const Registered = registerClass(Failing, { typeName: uniqueName("Failing"), implements: [Gio.Initable] });

    return new Registered();
};

const errorAndOutput = (run: () => unknown): { error: unknown; output: string } => {
    const write = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        write.mockRestore();
    });

    const error = thrownBy(run);

    return { error, output: write.mock.calls.map(([chunk]) => String(chunk)).join("") };
};

test("an exception a virtual function reports as a GError is printed with its stack", () => {
    const readMissing = (): boolean => {
        throw new TypeError("missing");
    };

    const { error, output } = errorAndOutput(() => createFailing(readMissing).init(null));
    expect(error).toBeInstanceOf(GLib.Error);
    expect(output).toContain("readMissing");
});

test("a virtual function result its native caller cannot take is printed", () => {
    const returnNothing: () => unknown = () => undefined;
    const { error, output } = errorAndOutput(() => createFailing(returnNothing as () => boolean).init(null));
    expect(error).toBeInstanceOf(GLib.Error);
    expect(output).not.toBe("");
});

test("a GLib.Error a virtual function throws is not printed", () => {
    const refuse = (): boolean => {
        throw new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED, "read-only");
    };

    const { error, output } = errorAndOutput(() => createFailing(refuse).init(null));
    expect(error).toBeInstanceOf(GLib.Error);
    expect(output).toBe("");
});

test("an exception a virtual function throws to a native caller that takes no GError is not printed", () => {
    const missing = new TypeError("missing");

    const { error, output } = errorAndOutput(() =>
        initIgnoringErrors(
            createFailing(() => {
                throw missing;
            }),
            null,
            null,
        ),
    );

    expect(error).toBe(missing);
    expect(output).toBe("");
});

test("a failing call throws", () => {
    expect(() => {
        GIMarshallingTests.gerror();
    }).toThrow();
});

test("a call that throws after marshalling its array reports the same error", () => {
    expect(() => {
        GIMarshallingTests.gerrorArrayIn([-1, 0, 1, 2]);
    }).toThrow();

    expect(() => {
        GIMarshallingTests.gerrorArrayIn([]);
    }).toThrow();
});

test("a gerror declared as an out parameter is returned instead of thrown", () => {
    const [error, debug] = GIMarshallingTests.gerrorOut();
    expect(error instanceof GLib.Error).toBeTruthy();
    expect(error.domain).toBe(marshallingDomain());
    expect(error.code).toBe(GIMarshallingTests.CONSTANT_GERROR_CODE);
    expect(error.message).toBe(GIMarshallingTests.CONSTANT_GERROR_MESSAGE);
    expect(debug).toBe(GIMarshallingTests.CONSTANT_GERROR_DEBUG_MESSAGE);
    const [other] = GIMarshallingTests.gerrorOut();
    expect(other).not.toBe(error);
    error.code = 7;
    expect(other.code).toBe(GIMarshallingTests.CONSTANT_GERROR_CODE);
    expect(GIMarshallingTests.gerrorOut()[0].code).toBe(GIMarshallingTests.CONSTANT_GERROR_CODE);
});

test("a transfer none gerror out parameter decodes as an independent copy", () => {
    const [error, debug] = GIMarshallingTests.gerrorOutTransferNone();
    expect(error instanceof GLib.Error).toBeTruthy();
    expect(error.domain).toBe(marshallingDomain());
    expect(error.code).toBe(GIMarshallingTests.CONSTANT_GERROR_CODE);
    expect(error.message).toBe(GIMarshallingTests.CONSTANT_GERROR_MESSAGE);
    expect(debug).toBe(GIMarshallingTests.CONSTANT_GERROR_DEBUG_MESSAGE);
    error.code = 99;
    const [second, secondDebug] = GIMarshallingTests.gerrorOutTransferNone();
    expect(second).not.toBe(error);
    expect(second.code).toBe(GIMarshallingTests.CONSTANT_GERROR_CODE);
    expect(secondDebug).toBe(GIMarshallingTests.CONSTANT_GERROR_DEBUG_MESSAGE);
});

test("uninitialized gerror out parameters report failure with nulls", () => {
    expect(GIMarshallingTests.gerrorOutUninitialized()).toEqual([false, null, null]);
    expect(GIMarshallingTests.gerrorOutTransferNoneUninitialized()).toEqual([false, null, null]);
});

test("a returned gerror is an owned value with working error methods", () => {
    const error = GIMarshallingTests.gerrorReturn();
    expect(error instanceof GLib.Error).toBeTruthy();
    expect(error instanceof Error).toBeTruthy();
    expect(error.domain).toBe(marshallingDomain());
    expect(error.code).toBe(GIMarshallingTests.CONSTANT_GERROR_CODE);
    expect(error.message).toBe(GIMarshallingTests.CONSTANT_GERROR_MESSAGE);
    expect(error.matches(marshallingDomain(), GIMarshallingTests.CONSTANT_GERROR_CODE)).toBe(true);
    expect(error.matches(marshallingDomain(), 6)).toBe(false);
    expect(error.matches(ioDomain(), GIMarshallingTests.CONSTANT_GERROR_CODE)).toBe(false);
    expect(error.matches(Gio.IOErrorEnum, GIMarshallingTests.CONSTANT_GERROR_CODE)).toBe(false);

    expect(
        GLib.Error.newLiteral(ioDomain(), Gio.IOErrorEnum.FAILED, "boom").matches(
            Gio.IOErrorEnum,
            Gio.IOErrorEnum.FAILED,
        ),
    ).toBe(true);

    const copy = error.copy();
    expect(copy.code).toBe(GIMarshallingTests.CONSTANT_GERROR_CODE);
    expect(copy.message).toBe(GIMarshallingTests.CONSTANT_GERROR_MESSAGE);
    copy.code = 11;
    expect(error.code).toBe(GIMarshallingTests.CONSTANT_GERROR_CODE);
    expect(GIMarshallingTests.gerrorReturn()).not.toBe(error);
});

test("new GLib.Error and newLiteral build an error from a domain or its quark", () => {
    const missing = new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND, "missing");
    expect(missing instanceof GLib.Error).toBeTruthy();
    expect(missing instanceof Gio.IOErrorEnum).toBeTruthy();
    expect(missing instanceof Error).toBeTruthy();
    expect([missing.domain, missing.code, missing.message]).toEqual([ioDomain(), Gio.IOErrorEnum.NOT_FOUND, "missing"]);
    const fromQuark = new GLib.Error(marshallingDomain(), GIMarshallingTests.CONSTANT_GERROR_CODE, "quark");
    expect(fromQuark.matches(marshallingDomain(), GIMarshallingTests.CONSTANT_GERROR_CODE)).toBe(true);
    expect(fromQuark.message).toBe("quark");
    const literal = GLib.Error.newLiteral(Gio.IOErrorEnum, Gio.IOErrorEnum.FAILED, "boom");
    expect(literal.matches(ioDomain(), Gio.IOErrorEnum.FAILED)).toBe(true);
    expect(GIMarshallingTests.nullableGerror(missing)).toBe(true);
});

test("a native error is an Error that keeps its message when it is cloned or posted to a worker", async () => {
    const thrown = thrownBy(() => GLib.fileGetContents("/missing"));
    assert(thrown instanceof GLib.Error);
    const errors = [thrown, new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.FAILED, "boom")];

    const worker = new Worker(
        `const { parentPort } = require("node:worker_threads");
         parentPort.on("message", (error) => parentPort.postMessage([Error.isError(error), error.message]));`,
        { eval: true },
    );

    onTestFinished(async () => {
        await worker.terminate();
    });

    for (const error of errors) {
        const clone = structuredClone(error);
        expect(Error.isError(error)).toBe(true);
        expect(error.message).not.toBe("");
        expect(clone).toBeInstanceOf(Error);
        expect(clone.message).toBe(error.message);
        worker.postMessage(error);
        const [received] = (await once(worker, "message")) as [unknown];
        expect(received).toEqual([true, error.message]);
    }
});

test.each([
    ["Gio.DBusError.stripRemoteError", Gio.DBusError.stripRemoteError],
    ["Gio.dbusErrorStripRemoteError", Gio.dbusErrorStripRemoteError],
])("%s removes the D-Bus error name from the message of an error", (_name, strip) => {
    const error = Gio.DBusError.newForDbusError("org.freedesktop.DBus.Error.InvalidArgs", "Invalid name");
    expect(error.message).not.toBe("Invalid name");
    expect(strip(error)).toBe(true);
    expect(error.message).toBe("Invalid name");
    expect(structuredClone(error).message).toBe("Invalid name");
    expect(strip(error)).toBe(false);
    expect(error.message).toBe("Invalid name");
});

test("a native error a child process sends arrives as an Error with its message", async () => {
    const child = fork(new URL("fixtures/sent-error.ts", import.meta.url), {
        execArgv: ["--import", workspaceLoader],
        serialization: "advanced",
    });

    const [error] = (await once(child, "message")) as [unknown];
    assert(error instanceof Error);
    expect(error.message).toBe((thrownBy(() => GLib.fileGetContents("/missing")) as Error).message);
});

test("an error built with new GLib.Error reaches the task's callback", async () => {
    const result = await new Promise<Gio.AsyncResult>((resolve) => {
        const task = Gio.Task.new(null, null, (_source, asyncResult) => {
            resolve(asyncResult);
        });

        task.returnError(new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, "stopped"));
    });

    assert(result instanceof Gio.Task);
    const error = thrownBy(() => result.propagateBoolean());
    assert(error instanceof Gio.IOErrorEnum);
    expect([error.code, error.message]).toEqual([Gio.IOErrorEnum.CANCELLED, "stopped"]);
});

test("a constructor that fails throws instead of returning an instance", () => {
    expect(() => GIMarshallingTests.Object.newFail(42)).toThrow(GLib.Error);
    expect(GIMarshallingTests.Object.new(42).int).toBe(42);
});

test("a constructor that returns NULL after a failed precondition throws instead of returning null", () => {
    collectLogMessages("GLib", GLib.LogLevelFlags.LEVEL_CRITICAL, () => {
        expect(() => GLib.Variant.newObjectPath("not a path")).toThrow(Error);
        expect(() => GLib.Variant.newSignature("not a signature")).toThrow(Error);
    });

    expect(GLib.Variant.newObjectPath("/org/gtkx").getString()).toEqual(["/org/gtkx", 9]);
});

test("a constructor declared nullable returns null when it builds nothing", () => {
    expect(GLib.DateTime.newUtc(10000, 1, 1, 0, 0, 0)).toBeNull();
    expect(GLib.DateTime.newUtc(2026, 1, 1, 0, 0, 0)?.getYear()).toBe(2026);
});

test("a nullable gerror argument accepts null and an owned error", () => {
    expect(GIMarshallingTests.nullableGerror(null)).toBe(false);
    expect(GIMarshallingTests.nullableGerror(GIMarshallingTests.gerrorReturn())).toBe(true);
    const boom = GLib.Error.newLiteral(ioDomain(), Gio.IOErrorEnum.FAILED, "boom");
    expect(GIMarshallingTests.nullableGerror(boom)).toBe(true);
});

test("errors travel through gvalues as boxed payloads", () => {
    const boxedError = () => {
        const value = new GObject.Value();
        value.init(GLib.Error);
        value.setBoxed(GIMarshallingTests.gerrorReturn());

        return value;
    };

    const value = boxedError();
    const back = value.getBoxed<GLib.Error>();
    expect(back instanceof GLib.Error).toBeTruthy();
    expect(back.domain).toBe(marshallingDomain());
    expect(back.code).toBe(GIMarshallingTests.CONSTANT_GERROR_CODE);
    expect(back.message).toBe(GIMarshallingTests.CONSTANT_GERROR_MESSAGE);
    GIMarshallingTests.compareTwoGerrorsInGvalue(value, boxedError());
});

test("regress calls with a trailing gerror return their values when they succeed", () => {
    expect(Regress.testTortureSignature1(42, "foo", 6)).toEqual([true, 42, 84, 9]);
    const obj = new Regress.TestObj({});
    expect(obj.skipParam(1, 2.5, 3, 4, 5)).toEqual([true, 2, 4, 54]);
    expect(obj.skipOutParam(1, 2.5, 3, 4, 5)).toEqual([true, 2, 4, 54]);
    expect(obj.skipInoutParam(1, 2.5, 3, 4, 5)).toEqual([true, 2, 4, 54]);
    expect(obj.skipReturnVal(1, 2.5, 3, 4, 5)).toEqual([2, 4, 54]);
    const skipReturnValNoOut: (a: number) => unknown = obj.skipReturnValNoOut.bind(obj);
    expect(skipReturnValNoOut(1)).toBeUndefined();
    const fromFile = Regress.TestObj.newFromFile("/anything");
    expect(fromFile instanceof Regress.TestObj).toBeTruthy();
    expect(fromFile.int).toBe(0);
});

test("regress calls with a trailing gerror throw the io error they set", () => {
    expect(() => Regress.testTortureSignature1(42, "foo", 7)).toThrow();

    expect(() => {
        new Regress.TestObj({}).skipReturnValNoOut(0);
    }).toThrow();
});

test("constructing an abstract class throws", () => {
    const abstractClasses: (new (props?: object) => object)[] = [
        // @ts-expect-error TestInheritDrawable is abstract
        Regress.TestInheritDrawable,
        // @ts-expect-error InputStream is abstract
        Gio.InputStream,
    ];

    for (const AbstractClass of abstractClasses) {
        expect(() => new AbstractClass({})).toThrow();
    }
});

test("gerror arguments reject values of the wrong type", () => {
    // @ts-expect-error a plain object is not a GLib.Error
    expect(() => GIMarshallingTests.nullableGerror({})).toThrow();
    // @ts-expect-error a string is not a GLib.Error
    expect(() => GIMarshallingTests.nullableGerror("nope")).toThrow();
    // @ts-expect-error a number is not a GLib.Error
    expect(() => GIMarshallingTests.nullableGerror(42)).toThrow();
    // @ts-expect-error a symbol is not a GLib.Error
    expect(() => GIMarshallingTests.nullableGerror(Symbol("nope"))).toThrow();

    expect(() => {
        GIMarshallingTests.gerrorArrayIn([1.5]);
    }).toThrow();

    expect(() => {
        // @ts-expect-error a plain object is not a GValue
        GIMarshallingTests.compareTwoGerrorsInGvalue({}, {});
    }).toThrow();
});

test("a callee that rejects its argument logs a critical and returns its fallback value", () => {
    const text = new GObject.Value();
    text.init(GObject.typeFromName("gchararray"));

    const criticals = collectLogMessages("GLib-GObject", GLib.LogLevelFlags.LEVEL_CRITICAL, () => {
        expect(Regress.testIntValueArg(42n)).toBe(0);
        expect(text.getInt()).toBe(0);
    });

    expect(criticals).toHaveLength(2);
});

test("a rejected call leaves the binding usable", () => {
    const criticals = collectLogMessages("GLib-GObject", GLib.LogLevelFlags.LEVEL_CRITICAL, () => {
        expect(Regress.testIntValueArg(42n)).toBe(0);
    });

    expect(criticals).toHaveLength(1);
    const value = new GObject.Value();
    value.init(GObject.typeFromName("gint"));
    value.setInt(42);
    expect(Regress.testIntValueArg(value)).toBe(42);
    expect(Regress.testIntValueArg(42)).toBe(42);
});
