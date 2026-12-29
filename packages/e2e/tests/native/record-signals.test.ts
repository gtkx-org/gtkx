import * as GObject from "@gtkx/gi/gobject";
import { disconnectSignal } from "@gtkx/runtime";
import {
    alloc,
    connectSignal,
    type Descriptor,
    emitSignal,
    getHandle,
    getVfuncRegistry,
    readPointerField,
    registerWrapperClass,
    setHandle,
    setProperty,
    t,
    writePointerField,
} from "@gtkx/runtime/internal";
import { resolveExecutable } from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { didSettle } from "./helpers/memory.js";

const directory = mkdtempSync(join(tmpdir(), "gtkx-record-signals-"));
const library = join(directory, "libgtkx-record-signals.so");

const compileFlags = execFileSync(resolveExecutable("pkg-config"), ["--cflags", "--libs", "gobject-2.0"], {
    encoding: "utf8",
})
    .trim()
    .split(/\s+/);

const RECORD_SIZE = 8;

const boxedRecord = (ownership: "borrowed" | "full" = "borrowed") =>
    t.boxed("GtkxSignalRecord", {
        ownership,
        sharedLibrary: library,
        getTypeFnName: "gtkx_signal_record_get_type",
        size: RECORD_SIZE,
    });

const readRecord = (record: object): [number, number] => [
    readPointerField(getHandle(record), t.int32, 0) as number,
    readPointerField(getHandle(record), t.int32, 4) as number,
];

const writeValue = (record: object, value: number): void => {
    writePointerField(getHandle(record), t.int32, 0, value);
};

const emitRecord = (emitter: RecordEmitter, signal: string, type: Descriptor, record: object): void => {
    emitSignal(emitter, signal, [{ type, value: record }]);
};

const connectRecordHandler = (
    emitter: RecordEmitter,
    signal: string,
    type: Descriptor,
    handler: (record: object) => void,
): bigint =>
    connectSignal(emitter, signal, {
        callback: t.callback([t.object("borrowed"), type, t.void], t.void, {
            hasDestroy: true,
            destroyKind: "closureNotify",
            hasUserData: true,
            userDataIndex: 2,
        }),
        handler: (record) => {
            if (typeof record !== "object" || record === null) {
                throw new TypeError("The handler received no record");
            }

            handler(record);
        },
        isAfter: false,
    });

class SignalRecord {}

class PlainRecord {
    constructor(value: number) {
        const handle = alloc(RECORD_SIZE);
        writePointerField(handle, t.int32, 0, value);
        setHandle(this, handle);
    }
}

class RecordEmitter extends GObject.Object {}

execFileSync(resolveExecutable("gcc"), [
    "-shared",
    "-fPIC",
    "-fsanitize=address",
    "-Wall",
    "-Wextra",
    "-Werror",
    join(import.meta.dirname, "fixtures/record-signals.c"),
    "-o",
    library,
    ...compileFlags,
]);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const plainRecord = t.struct("borrowed", { size: RECORD_SIZE, wrapperClass: PlainRecord });

const newRecord = t.fn(library, "gtkx_signal_record_new", {
    args: [{ type: t.int32 }],
    returns: boxedRecord("full"),
}) as (value: number) => SignalRecord;

const connectWriter = t.bind(
    library,
    "gtkx_record_emitter_connect_writer",
    [t.object(), t.string("borrowed"), t.int32],
    t.void,
);

const recordsFreed = t.bind(library, "gtkx_signal_records_freed", [], t.int32) as () => number;

registerWrapperClass(
    SignalRecord,
    t.bind(library, "gtkx_signal_record_get_type", [], t.biguint64)() as bigint,
    boxedRecord(),
);

registerWrapperClass(
    RecordEmitter,
    t.bind(library, "gtkx_record_emitter_get_type", [], t.biguint64)() as bigint,
    getVfuncRegistry(GObject.Object),
);

describe.each([
    { signal: "boxed-record", type: boxedRecord(), create: newRecord },
    { signal: "plain-record", type: plainRecord, create: (value: number) => new PlainRecord(value) },
])("emit of $signal", ({ signal, type, create }) => {
    test("the default handler changes the caller's record", () => {
        const emitter = new RecordEmitter();
        const record = create(1);
        emitRecord(emitter, signal, type, record);
        expect(readRecord(record)).toEqual([101, 1]);
    });

    test("a connected C handler changes the caller's record before the default handler", () => {
        const emitter = new RecordEmitter();
        connectWriter(getHandle(emitter), signal, 7);
        const record = create(1);
        emitRecord(emitter, signal, type, record);
        expect(readRecord(record)).toEqual([107, 1]);
    });

    test("a JavaScript handler reads the caller's record in place and cannot change it", () => {
        const emitter = new RecordEmitter();
        const seen: number[] = [];

        const handlerId = connectRecordHandler(emitter, signal, type, (received) => {
            seen.push(readRecord(received)[0]);
            writeValue(received, 5);
        });

        const record = create(1);

        expect(() => {
            emitRecord(emitter, signal, type, record);
        }).toThrow();

        expect(seen).toEqual([1]);
        expect(readRecord(record)).toEqual([101, 1]);
        disconnectSignal(emitter, handlerId);
    });
});

test("an emission a handler starts with the boxed record it received changes the caller's record", () => {
    const emitter = new RecordEmitter();
    let depth = 0;

    const handlerId = connectRecordHandler(emitter, "boxed-record", boxedRecord(), (received) => {
        depth += 1;

        if (depth === 1) {
            emitRecord(emitter, "boxed-record", boxedRecord(), received);
        }
    });

    const record = newRecord(1);
    emitRecord(emitter, "boxed-record", boxedRecord(), record);
    expect(readRecord(record)).toEqual([201, 2]);
    disconnectSignal(emitter, handlerId);
});

test("emit gives the handlers of a signal without static scope a read-only copy of a boxed record", () => {
    const emitter = new RecordEmitter();
    const seen: number[] = [];

    const handlerId = connectRecordHandler(emitter, "copied-record", boxedRecord(), (received) => {
        seen.push(readRecord(received)[0]);
        writeValue(received, 5);
    });

    const record = newRecord(1);

    expect(() => {
        emitRecord(emitter, "copied-record", boxedRecord(), record);
    }).toThrow();

    expect(seen).toEqual([1]);
    expect(readRecord(record)).toEqual([1, 0]);
    disconnectSignal(emitter, handlerId);
});

test.each([
    { signal: "boxed-record", expected: [107, 1] },
    { signal: "copied-record", expected: [1, 0] },
])(
    "emit of $signal by a name no class declares gives the handlers what the typed emit gives",
    ({ signal, expected }) => {
        const emitter = new RecordEmitter();
        connectWriter(getHandle(emitter), signal, 7);
        const record = newRecord(1);
        emitter.emit(GObject.undeclared(signal), record);
        expect(readRecord(record)).toEqual(expected);
    },
);

describe("a handler of a signal that passes a record as a pointer", () => {
    const passOn = (emitter: RecordEmitter, emissions: number): (() => void) => {
        let depth = 0;

        const handlerId = connectRecordHandler(emitter, "plain-record", plainRecord, (received) => {
            depth += 1;

            if (depth === 1) {
                for (let emission = 0; emission < emissions; emission++) {
                    emitRecord(emitter, "plain-record", plainRecord, received);
                }
            }
        });

        return () => disconnectSignal(emitter, handlerId);
    };

    test.each([
        { emissions: 1, expected: [201, 2] },
        { emissions: 2, expected: [301, 3] },
    ])("passes the record it received on to $emissions emissions it starts", ({ emissions, expected }) => {
        const emitter = new RecordEmitter();
        const disconnect = passOn(emitter, emissions);
        const record = new PlainRecord(1);
        emitRecord(emitter, "plain-record", plainRecord, record);
        expect(readRecord(record)).toEqual(expected);
        disconnect();
    });

    test("cannot pass on a record it kept once it has returned", () => {
        const emitter = new RecordEmitter();
        const kept: object[] = [];

        const handlerId = connectRecordHandler(emitter, "plain-record", plainRecord, (received) => {
            kept.push(received);
        });

        const record = new PlainRecord(1);
        emitRecord(emitter, "plain-record", plainRecord, record);
        disconnectSignal(emitter, handlerId);
        expect(kept).toHaveLength(1);

        for (const received of kept) {
            expect(() => {
                emitRecord(emitter, "plain-record", plainRecord, received);
            }).toThrow();
        }

        expect(readRecord(record)).toEqual([101, 1]);
    });

    test("cannot store the record it received in a pointer property", () => {
        const emitter = new RecordEmitter();
        const stored: boolean[] = [];

        const handlerId = connectRecordHandler(emitter, "plain-record", plainRecord, (received) => {
            try {
                setProperty(emitter, "record", plainRecord, received);
                stored.push(true);
            } catch {
                stored.push(false);
            }
        });

        emitRecord(emitter, "plain-record", plainRecord, new PlainRecord(1));
        disconnectSignal(emitter, handlerId);
        expect(stored).toEqual([false]);
    });
});

describe("a handler connected by a name no class declares", () => {
    const connectUndeclared = (emitter: RecordEmitter, signal: string, handler: (record: object) => void): void => {
        emitter.connect(GObject.undeclared(signal), (received: unknown) => {
            if (!(received instanceof SignalRecord)) {
                throw new TypeError("The handler received no record");
            }

            handler(received);
        });
    };

    test("reads the caller's record in place and cannot change it when its signal passes the record by reference", () => {
        const emitter = new RecordEmitter();
        const seen: number[] = [];

        connectUndeclared(emitter, "boxed-record", (received) => {
            seen.push(readRecord(received)[0]);
            writeValue(received, 5);
        });

        const record = newRecord(1);
        expect(() => emitter.emit(GObject.undeclared("boxed-record"), record)).toThrow();
        expect(seen).toEqual([1]);
        expect(readRecord(record)).toEqual([101, 1]);
    });

    test("gets a copy of the record when its signal passes the record as a copy", () => {
        const emitter = new RecordEmitter();

        connectUndeclared(emitter, "copied-record", (received) => {
            writeValue(received, 5);
        });

        const record = newRecord(1);
        emitter.emit(GObject.undeclared("copied-record"), record);
        expect(readRecord(record)).toEqual([1, 0]);
    });

    test("changes the caller's record through an emission it starts with the record it received", () => {
        const emitter = new RecordEmitter();
        let depth = 0;

        connectUndeclared(emitter, "boxed-record", (received) => {
            depth += 1;

            if (depth === 1) {
                emitter.emit(GObject.undeclared("boxed-record"), received);
            }
        });

        const record = newRecord(1);
        emitter.emit(GObject.undeclared("boxed-record"), record);
        expect(readRecord(record)).toEqual([201, 2]);
    });

    test("cannot use a record its signal passed by reference once it returns", () => {
        const emitter = new RecordEmitter();
        const kept: object[] = [];

        connectUndeclared(emitter, "boxed-record", (received) => {
            kept.push(received);
        });

        const record = newRecord(1);
        emitter.emit(GObject.undeclared("boxed-record"), record);
        expect(kept).toHaveLength(1);

        for (const received of kept) {
            expect(() => readRecord(received)).toThrow();
        }

        expect(readRecord(record)).toEqual([101, 1]);
    });
});

test("records emitted to a signal with static scope are freed once JavaScript drops them", async () => {
    const emissions = 200;
    const before = recordsFreed();

    (() => {
        const emitter = new RecordEmitter();

        for (let index = 0; index < emissions; index++) {
            emitRecord(emitter, "boxed-record", boxedRecord(), newRecord(index));
        }
    })();

    expect(await didSettle(() => recordsFreed() - before === emissions)).toBe(true);
});
