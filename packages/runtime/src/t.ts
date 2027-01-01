import { bind } from "./bind.js";
import * as helpers from "./descriptors.js";
import { field, fieldAt } from "./field.js";
import { fn } from "./fn.js";

type T = {
    bind: typeof bind;
    int8: typeof helpers.int8T;
    uint8: typeof helpers.uint8T;
    int16: typeof helpers.int16T;
    uint16: typeof helpers.uint16T;
    int32: typeof helpers.int32T;
    uint32: typeof helpers.uint32T;
    int64: typeof helpers.int64T;
    uint64: typeof helpers.uint64T;
    sizeOrAll: typeof helpers.sizeOrAllT;
    headRoom: typeof helpers.headRoomT;
    bigint64: typeof helpers.bigint64T;
    biguint64: typeof helpers.biguint64T;
    gtype: typeof helpers.gtypeT;
    float32: typeof helpers.float32T;
    float64: typeof helpers.float64T;
    boolean: typeof helpers.booleanT;
    void: typeof helpers.voidT;
    unichar: typeof helpers.unicharT;
    buffer: typeof helpers.bufferT;
    transferredBuffer: typeof helpers.transferredBufferT;
    string: typeof helpers.stringT;
    object: typeof helpers.objectT;
    boxed: typeof helpers.boxedT;
    matchInfo: typeof helpers.matchInfoT;
    struct: typeof helpers.structT;
    fundamental: typeof helpers.fundamentalT;
    ref: typeof helpers.refT;
    indirect: typeof helpers.indirectT;
    pointerValue: typeof helpers.pointerValueT;
    hashTable: typeof helpers.hashTableT;
    enum: typeof helpers.enumT;
    flags: typeof helpers.flagsT;
    array: typeof helpers.arrayT;
    list: typeof helpers.listT;
    slist: typeof helpers.slistT;
    ptrArray: typeof helpers.ptrArrayT;
    gArray: typeof helpers.gArrayT;
    byteArray: typeof helpers.byteArrayT;
    sizedArray: typeof helpers.sizedArrayT;
    fixedArray: typeof helpers.fixedArrayT;
    cursorArray: typeof helpers.cursorArrayT;
    callback: typeof helpers.callbackT;
    fn: typeof fn;
    field: typeof field;
    fieldAt: typeof fieldAt;
};

const t: T = {
    bind,
    int8: helpers.int8T,
    uint8: helpers.uint8T,
    int16: helpers.int16T,
    uint16: helpers.uint16T,
    int32: helpers.int32T,
    uint32: helpers.uint32T,
    int64: helpers.int64T,
    uint64: helpers.uint64T,
    sizeOrAll: helpers.sizeOrAllT,
    headRoom: helpers.headRoomT,
    bigint64: helpers.bigint64T,
    biguint64: helpers.biguint64T,
    gtype: helpers.gtypeT,
    float32: helpers.float32T,
    float64: helpers.float64T,
    boolean: helpers.booleanT,
    void: helpers.voidT,
    unichar: helpers.unicharT,
    buffer: helpers.bufferT,
    transferredBuffer: helpers.transferredBufferT,
    string: helpers.stringT,
    object: helpers.objectT,
    boxed: helpers.boxedT,
    matchInfo: helpers.matchInfoT,
    struct: helpers.structT,
    fundamental: helpers.fundamentalT,
    ref: helpers.refT,
    indirect: helpers.indirectT,
    pointerValue: helpers.pointerValueT,
    hashTable: helpers.hashTableT,
    enum: helpers.enumT,
    flags: helpers.flagsT,
    array: helpers.arrayT,
    list: helpers.listT,
    slist: helpers.slistT,
    ptrArray: helpers.ptrArrayT,
    gArray: helpers.gArrayT,
    byteArray: helpers.byteArrayT,
    sizedArray: helpers.sizedArrayT,
    fixedArray: helpers.fixedArrayT,
    cursorArray: helpers.cursorArrayT,
    callback: helpers.callbackT,
    fn,
    field,
    fieldAt,
};

export { t };
