import type { Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { toString } from "mdast-util-to-string";
import { EXIT, visit } from "unist-util-visit";

type Note = {
    name: string;
    text: string;
    modified: number;
    tree: Root;
    excerpt: string;
};

const excerptOf = (tree: Root): string => {
    let excerpt = "";
    visit(tree, "paragraph", (paragraph) => {
        excerpt = toString(paragraph);

        return EXIT;
    });

    return excerpt;
};

const toNote = (name: string, text: string, modified: number): Note => {
    const tree = fromMarkdown(text);

    return { name, text, modified, tree, excerpt: excerptOf(tree) };
};

export { type Note, toNote };
