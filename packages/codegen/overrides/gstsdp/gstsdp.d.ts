import type { ReadonlyView } from "@gtkx/runtime";

declare enum MIKEYPayloadType {
    SP,
}

declare enum SDPResult {
    OK,
    EINVAL,
}

declare class MIKEYPayloadSPParam {
    readonly type: number;
    readonly len: number;
}

declare class MIKEYPayload {
    constructor(type: MIKEYPayloadType);
    spAddParam: (type: number, val: Uint8Array) => boolean;
    spGetParam: (idx: number) => ReadonlyView<MIKEYPayloadSPParam> | null;
    spSet: (policy: number, proto: number) => boolean;
}

declare class SDPAttribute {
    readonly key: string | null;
    readonly value: string | null;
}

declare class SDPBandwidth {
    readonly bwtype: string | null;
    readonly bandwidth: number;
}

declare class SDPConnection {
    readonly nettype: string | null;
    readonly addrtype: string | null;
    readonly address: string | null;
    readonly ttl: number;
    readonly addrNumber: number;
}

declare class SDPTime {
    readonly start: string | null;
    readonly stop: string | null;
}

declare class SDPZone {
    readonly time: string | null;
    readonly typedTime: string | null;
}

declare class SDPMedia {
    static init: () => [SDPResult, SDPMedia];
    addAttribute: (key: string, value: string | null) => SDPResult;
    addBandwidth: (bwtype: string, bandwidth: number) => SDPResult;
    addConnection: (nettype: string, addrtype: string, address: string, ttl: number, addrNumber: number) => SDPResult;
    attributesLen: () => number;
    bandwidthsLen: () => number;
    connectionsLen: () => number;
    formatsLen: () => number;
    getAttribute: (idx: number) => ReadonlyView<SDPAttribute>;
    getBandwidth: (idx: number) => ReadonlyView<SDPBandwidth>;
    getConnection: (idx: number) => ReadonlyView<SDPConnection>;
}

declare class SDPMessage {
    static new: () => [SDPResult, SDPMessage];
    addMedia: (media: SDPMedia) => SDPResult;
    addTime: (start: string, stop: string, repeat: readonly string[]) => SDPResult;
    addZone: (adjTime: string, typedTime: string) => SDPResult;
    attributesLen: () => number;
    bandwidthsLen: () => number;
    emailsLen: () => number;
    getAttribute: (idx: number) => ReadonlyView<SDPAttribute>;
    getBandwidth: (idx: number) => ReadonlyView<SDPBandwidth>;
    getEmail: (idx: number) => string;
    getMedia: (idx: number) => ReadonlyView<SDPMedia>;
    getPhone: (idx: number) => string;
    getTime: (idx: number) => ReadonlyView<SDPTime>;
    getZone: (idx: number) => ReadonlyView<SDPZone>;
    mediasLen: () => number;
    phonesLen: () => number;
    removeAttribute: (idx: number) => SDPResult;
    removeBandwidth: (idx: number) => SDPResult;
    removeEmail: (idx: number) => SDPResult;
    removeMedia: (idx: number) => SDPResult;
    removePhone: (idx: number) => SDPResult;
    removeTime: (idx: number) => SDPResult;
    removeZone: (idx: number) => SDPResult;
    replaceEmail: (idx: number, email: string) => SDPResult;
    replacePhone: (idx: number, phone: string) => SDPResult;
    timesLen: () => number;
    zonesLen: () => number;
}

export {
    MIKEYPayload,
    MIKEYPayloadSPParam,
    MIKEYPayloadType,
    SDPAttribute,
    SDPBandwidth,
    SDPConnection,
    SDPMedia,
    SDPMessage,
    SDPResult,
    SDPTime,
    SDPZone,
};
