import type { MarkdownRenderer } from "vitepress";

type CoreState = Parameters<Parameters<MarkdownRenderer["core"]["ruler"]["push"]>[1]>[0];
type Token = CoreState["tokens"][number];

const OPTION_HEADERS = new Set(["Option", "Tool"]);
const FIGURE_IMAGE = /<img class="(result-(?:light|dark))" src="([^"]+)" width="(\d+)"[^>]*>/g;
const PHONE_COLUMN = 400;

const getHeadLabels = (table: Token[]): string[] =>
    table
        .slice(
            0,
            table.findIndex(({ type }) => type === "thead_close"),
        )
        .filter(({ type }) => type === "inline")
        .map(({ content }) => content.trim());

const labelCells = (table: Token[], labels: string[]): void => {
    let column = 0;

    for (const token of table) {
        if (token.type === "tr_open") {
            column = 0;
        } else if (token.type === "td_open") {
            const label = labels[column];

            if (label) {
                token.attrSet("data-label", label);
            }

            column += 1;
        }
    }
};

const optionTables = (md: MarkdownRenderer): void => {
    md.core.ruler.push("gtkx_option_tables", ({ tokens }) => {
        for (const [start, token] of tokens.entries()) {
            if (token.type !== "table_open") {
                continue;
            }

            const end = tokens.findIndex(({ type }, index) => index > start && type === "table_close");
            const table = tokens.slice(start, end);
            const labels = getHeadLabels(table);

            if (OPTION_HEADERS.has(labels[0] ?? "")) {
                token.attrJoin("class", "option-table");
                labelCells(table, labels);
            }
        }
    });
};

const figureLinks = (md: MarkdownRenderer): void => {
    md.core.ruler.push("gtkx_figure_links", (state) => {
        for (const token of state.tokens) {
            if (token.type === "html_block" && token.content.startsWith('<figure class="result">')) {
                token.content = token.content.replace(
                    FIGURE_IMAGE,
                    (image: string, theme: string, src: string, width: string) =>
                        Number(width) > PHONE_COLUMN
                            ? `<a class="${theme} result-full" href="${src}">${image.replace(` class="${theme}"`, "")}</a>`
                            : image,
                );
            }
        }
    });
};

export { figureLinks, optionTables };
