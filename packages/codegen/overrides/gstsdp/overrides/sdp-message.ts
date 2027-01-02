import { t } from "@gtkx/runtime/internal";
import { SDPMedia, SDPMessage, type SDPResult } from "../gstsdp.js";

const LIBRARY = "libgstsdp-1.0.so.0";
const MEDIA = "GstSDPMedia";

const copyMedia = t.fn(LIBRARY, "gst_sdp_media_copy", () => ({
    args: [
        { type: t.struct("borrowed", { typeName: MEDIA, isConst: true }), isRequired: true },
        {
            type: t.struct("full", {
                typeName: MEDIA,
                wrapperClass: SDPMedia,
                sharedLibrary: LIBRARY,
                freeFnName: "gst_sdp_media_free",
            }),
            direction: "out",
        },
    ],
    returns: t.void,
}));

const addTime = t.fn(LIBRARY, "gst_sdp_message_add_time", () => ({
    args: [
        {
            type: t.boxed("GstSDPMessage", {
                ownership: "borrowed",
                sharedLibrary: LIBRARY,
                getTypeFnName: "gst_sdp_message_get_type",
            }),
            isRequired: true,
        },
        { type: t.string("borrowed"), isRequired: true, name: "start" },
        { type: t.string("borrowed"), isRequired: true, name: "stop" },
        { type: t.array(t.string("borrowed"), "array", "borrowed"), name: "repeat" },
    ],
    returns: t.int32,
})) as (message: SDPMessage, start: string, stop: string, repeat: readonly string[] | null) => SDPResult;

const methods: Pick<SDPMessage, "addMedia" | "addTime"> = SDPMessage.prototype;
const { addMedia } = methods;

/* TODO: Give the message a copy of the media, because it takes the contents and leaves a media that ends the process when
 * it is read. Remove once GTKX requires a GStreamer release that keeps an added media readable.
 * https://github.com/gtkx-org/gtkx/issues/4230
 */
methods.addMedia = function (this: SDPMessage, media) {
    return addMedia.call(this, copyMedia(media) as SDPMedia);
};

/* TODO: Give the message no list for a time without repeats, because GStreamer reads the first repeat of an empty list,
 * which ends the process when the message is written as text. Remove once every GStreamer release that GTKX supports
 * writes a message whose time has an empty list of repeats.
 * https://github.com/gtkx-org/gtkx/issues/4288
 */
methods.addTime = function (this: SDPMessage, start, stop, repeat) {
    return addTime(this, start, stop, repeat.length === 0 ? null : repeat);
};
