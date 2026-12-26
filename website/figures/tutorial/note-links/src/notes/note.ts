import type { Root } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { toString } from "mdast-util-to-string";
import { frontmatter } from "micromark-extension-frontmatter";
import { EXIT, visit } from "unist-util-visit";
import { parse } from "yaml";
import { z } from "zod";

export type Note = {
    name: string;
    text: string;
    modified: number;
    tree: Root;
    tags: string[];
    tagsError: string | null;
    excerpt: string;
};

const FrontMatter = z.object({
    tags: z
        .union([z.string(), z.array(z.string())], {
            error: "tags must be a name or a list of names",
        })
        .transform((value) =>
            [
                ...new Set(
                    [value].flat().map((tag) => tag.trim().replace(/^#/, "")),
                ),
            ].filter(Boolean),
        )
        .default([]),
});

const readTags = (tree: Root): Pick<Note, "tags" | "tagsError"> => {
    const [first] = tree.children;
    if (first?.type !== "yaml") {
        return { tags: [], tagsError: null };
    }
    let data: unknown;
    try {
        data = parse(first.value);
    } catch (error) {
        return {
            tags: [],
            tagsError: error instanceof Error ? error.message : String(error),
        };
    }
    const result = FrontMatter.safeParse(data ?? {});

    return result.success
        ? { tags: result.data.tags, tagsError: null }
        : {
              tags: [],
              tagsError: result.error.issues
                  .map((issue) => issue.message)
                  .join("; "),
          };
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
    const tree = fromMarkdown(text, {
        extensions: [frontmatter()],
        mdastExtensions: [frontmatterFromMarkdown()],
    });

    return {
        name,
        text,
        modified,
        tree,
        ...readTags(tree),
        excerpt: getExcerpt(tree),
    };
};
