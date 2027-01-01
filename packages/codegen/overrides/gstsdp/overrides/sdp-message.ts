import { t } from "@gtkx/runtime/internal";
import { SDPMedia, SDPMessage } from "../gstsdp.js";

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

const methods: { addMedia: SDPMessage["addMedia"] } = SDPMessage.prototype;
const { addMedia } = methods;

/* TODO: Give the message a copy of the media, because it takes the contents and leaves a media that ends the process when
 * it is read. Remove once GTKX requires a GStreamer release that keeps an added media readable.
 * https://github.com/gtkx-org/gtkx/issues/4230
 */
methods.addMedia = function (this: SDPMessage, media) {
    return addMedia.call(this, copyMedia(media) as SDPMedia);
};
