import * as GLib from "@gtkx/gi/glib";

import * as Regress from "@gtkx/gi/regress";

import { createHash } from "node:crypto";

import { expect, test } from "vitest";

type View = Uint8Array | Int32Array | Uint32Array;
type ViewSubclass<T extends View> = {
    new (buffer: ArrayBufferLike, byteOffset: number, length: number): T;
    prototype: T;
};
type Misreport = <T extends View>(view: T, claimed: number, Subclass: ViewSubclass<T>) => T;

class ClaimingUint8Array extends Uint8Array {}
class ClaimingInt32Array extends Int32Array {}
class ClaimingUint32Array extends Uint32Array {}

const claimLength: Misreport = (view, claimed) => Object.defineProperty(view, "length", { value: claimed });

const claimThroughSubclass: Misreport = (view, claimed, Subclass) => {
    Object.defineProperty(Subclass.prototype, "length", { get: () => claimed, configurable: true });

    return new Subclass(view.buffer, view.byteOffset, view.length);
};

const claimThroughPrototype: Misreport = (view, claimed) => {
    const claiming = {
        get length(): number {
            return claimed;
        },
    };
    Reflect.setPrototypeOf(claiming, Reflect.getPrototypeOf(view));
    Reflect.setPrototypeOf(view, claiming);

    return view;
};

const MISREPORTS: [string, Misreport][] = [
    ["its own length property", claimLength],
    ["a subclass getter", claimThroughSubclass],
    ["a replaced prototype", claimThroughPrototype],
];

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

test.each(MISREPORTS)("C reads only the bytes a view holds when %s claims more", (_, misreport) => {
    const backing = Uint8Array.from({ length: 64 }, (_, index) => index);
    const view = misreport(backing.subarray(0, 4), backing.length, ClaimingUint8Array);

    expect(GLib.computeChecksumForData(GLib.ChecksumType.SHA256, view)).toBe(sha256(backing.subarray(0, 4)));
});

test.each(MISREPORTS)("C counts the elements a view holds when %s claims more", (_, misreport) => {
    const backing = new Int32Array(16).fill(1);
    const view = misreport(backing.subarray(0, 2), backing.length, ClaimingInt32Array);

    expect(Regress.testArrayIntIn(view)).toBe(2);
});

test.each(MISREPORTS)("C writes only into the elements a view holds when %s claims more", (_, misreport) => {
    const acute = 0x301;
    const graveBelow = 0x316;
    const backing = Uint32Array.of(0x61, acute, graveBelow, 0x61, acute, graveBelow);
    const view = misreport(backing.subarray(0, 3), backing.length, ClaimingUint32Array);

    GLib.unicodeCanonicalOrdering(view);

    expect([...backing]).toEqual([0x61, graveBelow, acute, 0x61, acute, graveBelow]);
});

test("arrays and views that report their length truthfully pass it unchanged", () => {
    const bytes = [1, 2, 3, 4];
    const acute = 0x301;
    const graveBelow = 0x316;
    const marks = Uint32Array.of(0x61, acute, graveBelow);

    expect(GLib.computeChecksumForData(GLib.ChecksumType.SHA256, bytes)).toBe(sha256(Uint8Array.from(bytes)));
    expect(GLib.computeChecksumForData(GLib.ChecksumType.SHA256, Uint8Array.from(bytes))).toBe(
        sha256(Uint8Array.from(bytes)),
    );
    expect(GLib.computeChecksumForData(GLib.ChecksumType.SHA256, new Uint8Array())).toBe(sha256(new Uint8Array()));
    expect(Regress.testArrayIntIn([1, 2, 3, 4])).toBe(10);
    expect(Regress.testArrayIntIn(Int32Array.of(5, 6))).toBe(11);
    expect(Regress.testArrayIntIn([])).toBe(0);

    GLib.unicodeCanonicalOrdering(marks);

    expect([...marks]).toEqual([0x61, graveBelow, acute]);
});
