import type { Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { toString } from "mdast-util-to-string";
import { EXIT, visit } from "unist-util-visit";

export type Note = {
    name: string;
    text: string;
    modified: number;
    tree: Root;
    excerpt: string;
};

const getExcerpt = (tree: Root): string => {
    let excerpt = "";
    visit(tree, "paragraph", (paragraph) => {
        excerpt = toString(paragraph);

        return EXIT;
    });

    return excerpt;
};

export const toNote = (name: string, text: string, modified: number): Note => {
    const tree = fromMarkdown(text);

    return { name, text, modified, tree, excerpt: getExcerpt(tree) };
};
