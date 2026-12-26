import { camelCase } from "@gtkx/utils";
import { enumMemberKey } from "../gir/enum.js";

/** How the documentation of one namespace renders the links it holds. */
type DocLinks = {
    /**
     * The name to show for the function, method, constructor or virtual method a `func`, `method`, `ctor`, `vfunc`
     * or `id` link points at: the member the bindings generate for it, otherwise its C name.
     */
    callable: (kind: string, target: string) => string;
    /**
     * The name the bindings generate for a C symbol, such as `gtk_widget_show`, `GtkWidget` or `GTK_ALIGN_START`, when
     * they declare it.
     */
    symbol: (cName: string) => string | undefined;
    /** The name to show for a signal of a type: the one the documentation's reader listens to it by. */
    signal: (owner: string, signal: string) => string;
    /** The URL of the manual the namespace's relative links and images point into, when it is known. */
    manual: string | undefined;
};

const CONSTANT_MAP: Record<string, string> = { TRUE: "true", FALSE: "false", NULL: "null" };

const CALLABLE_LINK_KINDS: Set<string> = new Set(["method", "func", "ctor", "vfunc", "id"]);
const MEMBER_LINK_KINDS: Set<string> = new Set(["enum", "flags", "error"]);
const SENTINEL = String.fromCodePoint(0xe0_00);
const SIGNAL_SEPARATOR = String.fromCodePoint(0xe0_03);
const CODE_BLOCK_OPEN = "|[";
const CODE_BLOCK_CLOSE = "]|";
const CODE_LANGUAGE_PATTERN = /^\s*<!--\s*language="([^"]*)"\s*-->/;
const FENCED_BLOCK_PATTERN = /```[\s\S]*?```/g;
const INLINE_CODE_PATTERN = /`[^`\n]*`/g;
const LINK_PATTERN = /\[(\w+)@([\w.:%#-]+)\]/g;
const MARKDOWN_LINK_PATTERN = /(!?)\[([^\]\n]*)\]\(([^()\s]+)\)/g;
const URL_SCHEME_PATTERN = /^[a-z][a-z\d+.-]*:/i;
const CONSTANT_PATTERN = /(?<![\w\\])%(\w+)/g;
const ESCAPED_CONSTANT_PATTERN = /\\%/g;
const URL_PATTERN = /\bhttps?:\/\/(?:[^\s()<>]|\([^\s()]*\))+/g;
const TYPE_REF_PATTERN = /(?<!\w)#(\w+)((?:::[\w-]+)+|:[\w-]+)?/g;
const PARAM_REF_PATTERN = /(?<!\w)@(\w+)/g;
const FUNCTION_CODE_PATTERN = /`([a-z_][a-z0-9_]*\(\))`/g;
const FUNCTION_REF_PATTERN = /\b([a-z_][a-z0-9_]*)\(\)/g;
const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;
const DOCBOOK_TAG_PATTERN = /<\/?(?:itemizedlist|listitem|para|literal|link|informalexample|programlisting)[\s>]/;
const DOCBOOK_LISTING_OPEN = "<programlisting>";
const DOCBOOK_LISTING_CLOSE = "</programlisting>";
const DOCBOOK_EXAMPLE_PATTERN = /<\/?informalexample>\s*/g;
const DOCBOOK_ITEM_OPEN_PATTERN = /<listitem>\s*(?:<para>\s*)?/g;
const DOCBOOK_ITEM_CLOSE_PATTERN = /(?:<\/para>\s*)?<\/listitem>\s*/g;
const DOCBOOK_LINK_PATTERN = /<link\s+linkend="[^"]*">([\s\S]*?)<\/link>/g;
const DOCBOOK_LITERAL_PATTERN = /<literal>([\s\S]*?)<\/literal>/g;
const DOCBOOK_LIST_PATTERN = /<\/?itemizedlist>\s*/g;
const DOCBOOK_PARA_PATTERN = /<\/?para>\s*/g;
const BLANK_LINE_RUN_PATTERN = /\n{3,}/g;

const renderMemberLink = (kind: string, target: string): string => {
    const segments = target.split(/[.:]/);
    const lastIndex = segments.length - 1;

    if (kind === "property") {
        segments[lastIndex] = camelCase(segments[lastIndex] ?? "");
    } else if (MEMBER_LINK_KINDS.has(kind) && segments.length === 3) {
        segments[lastIndex] = enumMemberKey(segments[lastIndex] ?? "");
    }

    return `\`${segments.join(".")}\``;
};

const renderLink = (kind: string, target: string, links: DocLinks): string =>
    CALLABLE_LINK_KINDS.has(kind) ? `\`${links.callable(kind, target)}()\`` : renderMemberLink(kind, target);

const renderSignal = (target: string): string => `\`${target.replaceAll("::", SIGNAL_SEPARATOR)}\``;

const nameSignal = (target: string, links: DocLinks): string => {
    const [owner = "", ...signal] = target.split("::");

    return `\`${links.signal(owner, signal.join("::"))}\``;
};

/**
 * Resolves a relative link or image of a library's documentation against its manual, or keeps only the link's text or the
 * image's alternative text when the manual is unknown or the link leads to a section of the page the documentation came
 * from.
 */
const renderMarkdownLink = (image: string, text: string, href: string, manual: string | undefined): string => {
    if (URL_SCHEME_PATTERN.test(href)) {
        return `${image}[${text}](${href})`;
    }

    return manual === undefined || href.startsWith("#") ? text : `${image}[${text}](${new URL(href, manual).href})`;
};

const renderTypeRef = (name: string, member: string | undefined): string => {
    if (member === undefined) {
        return `\`${name}\``;
    }

    const target = `${name}${member}`;

    return member.startsWith("::") ? renderSignal(target) : renderMemberLink("property", target);
};

/** Names the type a reference spells, which can be a plural such as `GValues`, or the member of it. */
const nameTypeRef = (name: string, member: string | undefined, links: DocLinks): string => {
    const type = links.symbol(name);

    if (member !== undefined) {
        const target = `${type ?? name}${member}`;

        return member.startsWith("::") ? nameSignal(target, links) : renderMemberLink("property", target);
    }

    const singular = type === undefined && name.endsWith("s") ? links.symbol(name.slice(0, -1)) : undefined;

    return singular === undefined ? `\`${type ?? name}\`` : `\`${singular}\`s`;
};

const renderParamRef = (name: string, identifiers: Map<string, string> | undefined): string =>
    `\`${identifiers?.get(name) ?? name}\``;

const trimTrailingNewlines = (value: string): string => {
    let end = value.length;

    while (end > 0 && value[end - 1] === "\n") {
        end -= 1;
    }

    return value.slice(0, end);
};

const renderCodeFence = (body: string): string => {
    const languageMatch = CODE_LANGUAGE_PATTERN.exec(body);
    const fence = (languageMatch?.[1] ?? "").trim().toLowerCase();
    const rest = languageMatch === null ? body : body.slice(languageMatch[0].length);
    const code = trimTrailingNewlines(rest.trimStart());

    return `\`\`\`${fence}\n${code}\n\`\`\``;
};

const renderListing = (code: string): string => `\n\`\`\`\n${code.trim()}\n\`\`\`\n`;

const replaceDocBookTags = (text: string): string =>
    replaceDelimited(text, [DOCBOOK_LISTING_OPEN, DOCBOOK_LISTING_CLOSE], renderListing)
        .replaceAll(DOCBOOK_EXAMPLE_PATTERN, "\n")
        .replaceAll(DOCBOOK_ITEM_OPEN_PATTERN, "\n- ")
        .replaceAll(DOCBOOK_ITEM_CLOSE_PATTERN, "\n")
        .replaceAll(DOCBOOK_LINK_PATTERN, (_match, label: string) => label)
        .replaceAll(DOCBOOK_LITERAL_PATTERN, (_match, literal: string) => `\`${literal}\``)
        .replaceAll(DOCBOOK_LIST_PATTERN, "\n\n")
        .replaceAll(DOCBOOK_PARA_PATTERN, "\n\n");

const docBookToMarkdown = (text: string): string => {
    if (!DOCBOOK_TAG_PATTERN.test(text)) {
        return text;
    }

    return replaceDocBookTags(text).replaceAll(BLANK_LINE_RUN_PATTERN, "\n\n").trim();
};

/** Replaces each block between two delimiters, given its body, and the text around the blocks. */
const replaceDelimited = (
    raw: string,
    bounds: [string, string],
    render: (body: string) => string,
    renderText: (text: string) => string = (text) => text,
): string => {
    const [open, close] = bounds;
    let result = "";
    let cursor = 0;

    while (cursor < raw.length) {
        const start = raw.indexOf(open, cursor);

        if (start === -1) {
            break;
        }

        const end = raw.indexOf(close, start + open.length);

        if (end === -1) {
            break;
        }

        result += renderText(raw.slice(cursor, start));
        result += render(raw.slice(start + open.length, end));
        cursor = end + close.length;
    }

    return result + renderText(raw.slice(cursor));
};

const protectCodeBlocks = (raw: string, protect: (value: string) => string): string =>
    replaceDelimited(raw, [CODE_BLOCK_OPEN, CODE_BLOCK_CLOSE], (body) => protect(renderCodeFence(body)));

const stripHtmlComments = (text: string): string => {
    let current = text;
    let previous = "";

    while (current !== previous) {
        previous = current;
        current = current.replaceAll(HTML_COMMENT_PATTERN, "");
    }

    return current;
};

/**
 * Converts gtk-doc or gi-docgen documentation to Markdown. `sanitize` reads the C symbols and signals the text refers to
 * as the documentation spells them; the result has the names `links` gives them.
 */
const gtkDocToMarkdown = (
    raw: string,
    links: DocLinks,
    sanitize: (markdown: string) => string,
    identifiers?: Map<string, string>,
): string => {
    const stash: string[] = [];
    const names: Map<string, string> = new Map();

    const protect = (value: string): string => {
        const token = `${SENTINEL}${String(stash.length)}${SENTINEL}`;
        stash.push(value);

        return token;
    };

    const protectNamed = (spelled: string, name: string): string => {
        names.set(spelled, name);

        return protect(spelled);
    };

    let text = protectCodeBlocks(docBookToMarkdown(raw), protect);
    text = text.replaceAll(FENCED_BLOCK_PATTERN, protect);
    text = text.replaceAll(FUNCTION_CODE_PATTERN, "$1");
    text = text.replaceAll(INLINE_CODE_PATTERN, protect);
    text = text.replaceAll(LINK_PATTERN, (_match, kind: string, target: string) =>
        kind === "signal"
            ? protectNamed(renderSignal(target), nameSignal(target, links))
            : protect(renderLink(kind, target, links)),
    );
    text = text.replaceAll(MARKDOWN_LINK_PATTERN, (_match, image: string, label: string, href: string) =>
        renderMarkdownLink(image, label, href, links.manual),
    );
    text = text.replaceAll(URL_PATTERN, protect);
    text = text.replaceAll(CONSTANT_PATTERN, (_match, name: string) => {
        const spelled = CONSTANT_MAP[name] ?? name;

        return protectNamed(`\`${spelled}\``, `\`${links.symbol(spelled) ?? spelled}\``);
    });
    text = text.replaceAll(ESCAPED_CONSTANT_PATTERN, "%");

    text = text.replaceAll(TYPE_REF_PATTERN, (_match, name: string, member: string | undefined) =>
        protectNamed(renderTypeRef(name, member), nameTypeRef(name, member, links)),
    );

    text = text.replaceAll(PARAM_REF_PATTERN, (_match, name: string) => protect(renderParamRef(name, identifiers)));
    text = text.replaceAll(FUNCTION_REF_PATTERN, (_match, name: string) =>
        protectNamed(`\`${name}()\``, `\`${links.callable("id", name)}()\``),
    );
    text = stripHtmlComments(text);

    for (let index = stash.length - 1; index >= 0; index -= 1) {
        const value = stash[index] ?? "";
        text = text.replaceAll(`${SENTINEL}${String(index)}${SENTINEL}`, () => value);
    }

    text = sanitize(text);

    for (const [spelled, name] of names) {
        text = text.replaceAll(spelled, () => name);
    }

    return text;
};

export { type DocLinks, gtkDocToMarkdown, replaceDelimited };
