import type { ReadonlyView } from "@gtkx/runtime";
import {
    MIKEYPayload,
    type MIKEYPayloadSPParam,
    MIKEYPayloadType,
    type SDPAttribute,
    type SDPBandwidth,
    type SDPConnection,
    SDPMedia,
    SDPMessage,
    SDPResult,
    type SDPTime,
    type SDPZone,
} from "../gstsdp.js";

type Getters<Owner, Names extends keyof Owner> = {
    [Name in Names]: Owner[Name] extends (idx: number) => infer Element ? (idx: number) => Element | null : never;
};

type MessageGetter = "getMedia" | "getAttribute" | "getBandwidth" | "getTime" | "getZone" | "getEmail" | "getPhone";

const message: SDPMessage = SDPMessage.prototype;
const media: SDPMedia = SDPMedia.prototype;
const payload: MIKEYPayload = MIKEYPayload.prototype;
const messageGetters: Getters<SDPMessage, MessageGetter> = message;
const mediaGetters: Getters<SDPMedia, "getAttribute" | "getBandwidth" | "getConnection"> = media;
const { getMedia, getTime, getZone } = messageGetters;
const { getAttribute, getBandwidth, getConnection } = mediaGetters;
const { spGetParam } = payload;

const copyMedia = (element: ReadonlyView<SDPMedia>): ReadonlyView<SDPMedia> | null => {
    const [, owner] = SDPMessage.new();
    owner.addMedia(element);

    return getMedia.call(owner, 0);
};

const copyAttribute = ({ key, value }: ReadonlyView<SDPAttribute>): ReadonlyView<SDPAttribute> | null => {
    const [, owner] = SDPMedia.init();
    owner.addAttribute(key ?? "", value);

    return getAttribute.call(owner, 0);
};

const copyBandwidth = ({ bwtype, bandwidth }: ReadonlyView<SDPBandwidth>): ReadonlyView<SDPBandwidth> | null => {
    const [, owner] = SDPMedia.init();
    owner.addBandwidth(bwtype ?? "", bandwidth);

    return getBandwidth.call(owner, 0);
};

const copyConnection = (element: ReadonlyView<SDPConnection>): ReadonlyView<SDPConnection> | null => {
    const { nettype, addrtype, address, ttl, addrNumber } = element;
    const [, owner] = SDPMedia.init();
    owner.addConnection(nettype ?? "", addrtype ?? "", address ?? "", ttl, addrNumber);

    return getConnection.call(owner, 0);
};

const copyTime = ({ start, stop }: ReadonlyView<SDPTime>): ReadonlyView<SDPTime> | null => {
    const [, owner] = SDPMessage.new();
    owner.addTime(start ?? "", stop ?? "", []);

    return getTime.call(owner, 0);
};

const copyZone = ({ time, typedTime }: ReadonlyView<SDPZone>): ReadonlyView<SDPZone> | null => {
    const [, owner] = SDPMessage.new();
    owner.addZone(time ?? "", typedTime ?? "");

    return getZone.call(owner, 0);
};

const copyParameter = ({ type, len }: ReadonlyView<MIKEYPayloadSPParam>): ReadonlyView<MIKEYPayloadSPParam> | null => {
    const owner = new MIKEYPayload(MIKEYPayloadType.SP);
    owner.spSet(0, 0);
    owner.spAddParam(type, new Uint8Array(len));

    return spGetParam.call(owner, 0);
};

const inRange = <Owner, Args extends unknown[], Result, Missing>(
    call: (this: Owner, idx: number, ...args: Args) => Result,
    length: (this: Owner) => number,
    missing: Missing,
) =>
    function (this: Owner, idx: number, ...args: Args): Result | Missing {
        return idx >= length.call(this) ? missing : call.call(this, idx, ...args);
    };

const copied = <Owner, Element>(
    get: (this: Owner, idx: number) => Element | null,
    copy: (element: Element) => Element | null,
) =>
    function (this: Owner, idx: number): Element | null {
        const element = get.call(this, idx);

        return element === null ? null : copy(element);
    };

messageGetters.getMedia = copied(inRange(getMedia, message.mediasLen, null), copyMedia);
messageGetters.getAttribute = copied(inRange(messageGetters.getAttribute, message.attributesLen, null), copyAttribute);
messageGetters.getBandwidth = copied(inRange(messageGetters.getBandwidth, message.bandwidthsLen, null), copyBandwidth);
messageGetters.getTime = copied(inRange(getTime, message.timesLen, null), copyTime);
messageGetters.getZone = copied(inRange(getZone, message.zonesLen, null), copyZone);
messageGetters.getEmail = inRange(messageGetters.getEmail, message.emailsLen, null);
messageGetters.getPhone = inRange(messageGetters.getPhone, message.phonesLen, null);
mediaGetters.getAttribute = copied(inRange(getAttribute, media.attributesLen, null), copyAttribute);
mediaGetters.getBandwidth = copied(inRange(getBandwidth, media.bandwidthsLen, null), copyBandwidth);
mediaGetters.getConnection = copied(inRange(getConnection, media.connectionsLen, null), copyConnection);
payload.spGetParam = copied(spGetParam, copyParameter);
message.removeMedia = inRange(message.removeMedia, message.mediasLen, SDPResult.EINVAL);
message.removeAttribute = inRange(message.removeAttribute, message.attributesLen, SDPResult.EINVAL);
message.removeBandwidth = inRange(message.removeBandwidth, message.bandwidthsLen, SDPResult.EINVAL);
message.removeTime = inRange(message.removeTime, message.timesLen, SDPResult.EINVAL);
message.removeZone = inRange(message.removeZone, message.zonesLen, SDPResult.EINVAL);
message.removeEmail = inRange(message.removeEmail, message.emailsLen, SDPResult.EINVAL);
message.removePhone = inRange(message.removePhone, message.phonesLen, SDPResult.EINVAL);
message.replaceEmail = inRange(message.replaceEmail, message.emailsLen, SDPResult.EINVAL);
message.replacePhone = inRange(message.replacePhone, message.phonesLen, SDPResult.EINVAL);
