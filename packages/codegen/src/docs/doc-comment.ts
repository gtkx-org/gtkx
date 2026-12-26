import ts from "typescript";
import type { DocNotes } from "./render.js";

/** What a documentation comment written in TypeScript says, as the reference pages show it. */
type DocComment = {
    /** The description, followed by the remarks. */
    doc: string;
    notes: DocNotes;
};

type DocTag = { name: string; text: string };

const LINK_PATTERN = /\{@link(?:code|plain)?\s+([^\s|}]+)[\s|]*([^}]*)\}/g;
const PARAM_PATTERN = /^(\S+)\s*(?:-\s)?([\s\S]*)$/;
const TYPE_PATTERN = /^\{([^}]+)\}/;
const URL_PATTERN = /^https?:\/\//;
const WHITESPACE_RUN = /\s+/g;

const TAG_LABELS: ReadonlyMap<string, string> = new Map([
    ["returns", "Returns"],
    ["throws", "Throws"],
    ["default", "Default"],
    ["defaultValue", "Default"],
    ["see", "See"],
]);

const renderLink = (_match: string, target: string, label: string): string => {
    const text = label.trim();

    if (URL_PATTERN.test(target)) {
        return text.length === 0 ? `<${target}>` : `[${text}](${target})`;
    }

    return text.length === 0 ? `\`${target}\`` : text;
};

const markdownText = (text: string): string => text.replaceAll(LINK_PATTERN, renderLink).trim();

const inlineText = (text: string): string => markdownText(text).replaceAll(WHITESPACE_RUN, " ");

const exampleText = (text: string): string => {
    const example = markdownText(text);

    return example.includes("```") ? example : `\`\`\`ts\n${example}\n\`\`\``;
};

const toDocComment = (descriptions: string[], tags: DocTag[]): DocComment => {
    const texts = (name: string): string[] => [
        ...new Set(tags.filter((tag) => tag.name === name).map((tag) => tag.text)),
    ];
    const deprecated = texts("deprecated")[0];

    return {
        doc: [...new Set(descriptions), ...texts("remarks")]
            .map(markdownText)
            .filter((text) => text.length > 0)
            .join("\n\n"),
        notes: {
            params: texts("param").map((text) => {
                const [, name = "", doc = ""] = PARAM_PATTERN.exec(text) ?? [];

                return { name, text: inlineText(doc) };
            }),
            labeled: [...TAG_LABELS].flatMap(([name, label]) =>
                texts(name).map((text) => ({ label, text: markdownText(text).replace(TYPE_PATTERN, "`$1`") })),
            ),
            deprecated: deprecated === undefined ? undefined : { since: undefined, text: inlineText(deprecated) },
            since: texts("since")[0],
            examples: texts("example").map(exampleText),
        },
    };
};

const nodeTag = (tag: ts.JSDocTag): DocTag => {
    const text = ts.getTextOfJSDocComment(tag.comment) ?? "";

    return {
        name: tag.tagName.text,
        text: ts.isJSDocParameterTag(tag) ? `${tag.name.getText()} ${text}` : text,
    };
};

/** Reads the documentation comments of parsed declarations. */
const nodeDocComment = (nodes: readonly ts.Node[]): DocComment => {
    const comments = nodes.flatMap((node) => ts.getJSDocCommentsAndTags(node).filter(ts.isJSDoc));

    return toDocComment(
        comments.map((comment) => ts.getTextOfJSDocComment(comment.comment) ?? ""),
        comments.flatMap((comment) => comment.tags ?? []).map(nodeTag),
    );
};

/** Reads the documentation comments of checked symbols, with those that they inherit, as an editor does. */
const symbolDocComment = (checker: ts.TypeChecker, symbols: readonly ts.Symbol[]): DocComment =>
    toDocComment(
        symbols.map((symbol) => ts.displayPartsToString(symbol.getDocumentationComment(checker))),
        symbols
            .flatMap((symbol) => symbol.getJsDocTags(checker))
            .map((tag) => ({ name: tag.name, text: ts.displayPartsToString(tag.text) })),
    );

export { type DocComment, nodeDocComment, symbolDocComment };
