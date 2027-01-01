import { Bytes } from "@gtkx/gi/glib";
import * as Gtk from "../gtk.js";

const IMAGE_TAG = /<image(?=[\s/>])(?:\s*[^\s=/>"'<]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*(\s*\/?>)?/g;
const LINK = /\bhref\s*=\s*["'](?!data:|resource:)/g;
const LINK_ANIMATION = /\battributeName(?=\s*=\s*["'][^"']*(?:href|&))/g;

const withoutLinkedImages = (source: string): string =>
    source
        .replace(IMAGE_TAG, (tag: string, end?: string) =>
            end === undefined ? tag.replace("<image", "<unread-image") : tag.replace(LINK, "$&data:"),
        )
        .replace(LINK_ANIMATION, "unread-attributeName");

/* TODO: GTK 4.22 ends the process when it loads an SVG with a picture from outside the document while external resources
 * are off. Make each such link an invalid data URL, which GTK reports with the `error` signal, as GTK 4.24 does for the
 * link. An `image` tag that is not valid XML, and an animation of a link, which GTK loads as well, are made unknown to
 * it. Remove once GTKX requires GTK 4.24.
 * https://github.com/gtkx-org/gtkx/issues/3741
 */
if (Gtk.checkVersion(4, 22, 0) === null && Gtk.checkVersion(4, 24, 0) !== null) {
    const methods: { loadFromBytes: Gtk.Svg["loadFromBytes"] } = Gtk.Svg.prototype;
    const { loadFromBytes } = methods;

    methods.loadFromBytes = function (this: Gtk.Svg, bytes): void {
        const source = Buffer.from(bytes instanceof Bytes ? (bytes.getData() ?? []) : bytes);
        const isGuarded = (this.getFeatures() & Gtk.SvgFeatures.EXTERNAL_RESOURCES) === 0 && source.includes("<image");

        loadFromBytes.call(
            this,
            isGuarded ? Buffer.from(withoutLinkedImages(source.toString("latin1")), "latin1") : bytes,
        );
    };
}
