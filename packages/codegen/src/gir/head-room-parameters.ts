const HEAD_ROOM_DOC = "the head room of the buffer, in bytes. The library always receives 0 from JavaScript";

const HEAD_ROOM_PARAMETERS: ReadonlySet<string> = new Set([
    "camel_mime_filter_complete:prespace",
    "camel_mime_filter_filter:prespace",
    "CamelMimeFilterClass.complete:outprespace",
    "CamelMimeFilterClass.complete:prespace",
    "CamelMimeFilterClass.filter:outprespace",
    "CamelMimeFilterClass.filter:prespace",
    "g_mime_filter_complete:prespace",
    "g_mime_filter_filter:prespace",
    "GMimeFilterClass.complete:outprespace",
    "GMimeFilterClass.complete:prespace",
    "GMimeFilterClass.filter:outprespace",
    "GMimeFilterClass.filter:prespace",
]);

export { HEAD_ROOM_DOC, HEAD_ROOM_PARAMETERS };
