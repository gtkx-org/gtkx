import type { DeployFileAssociation, DeploySettings } from "../types.js";
import { element, renderDocument, text, type XmlNode } from "./xml.js";

const MIME_INFO_NAMESPACE = "http://www.freedesktop.org/standards/shared-mime-info";

const mimeTypeNode = (association: DeployFileAssociation): XmlNode =>
    element("mime-type", { type: association.mimeType }, [
        ...(association.description === null ? [] : [text("comment", association.description)]),
        ...(association.icon === null ? [] : [{ tag: "icon", attributes: { name: association.icon } }]),
        { tag: "glob", attributes: { pattern: `*.${association.extension}` } },
    ]);

const renderMimePackage = (settings: DeploySettings): string | null => {
    if (settings.fileAssociations.length === 0) {
        return null;
    }

    return renderDocument(
        element("mime-info", { xmlns: MIME_INFO_NAMESPACE }, settings.fileAssociations.map(mimeTypeNode)),
    );
};

export { renderMimePackage };
