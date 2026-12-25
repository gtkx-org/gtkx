const CODE_BLOCKS = /(\|\[[\s\S]*?\]\||```[\s\S]*?```)/;
const PARAGRAPH_BREAKS = /(\n\s*\n)/;
const SENTENCE_BREAKS = /(?<=[.!?])(?=\s)/;
const CALLBACK = String.raw`(?:the\s+(?:given\s+)?)?@?\bcallback(?:_ready|\s+function)?\b`;
const FINISH_CALL = String.raw`(?:\[\w+@[\w.]+_finish\]|#?\b[a-z]\w*_finish\(\))`;

/** What a library says of its callback or finish function, with the same said of the promise. */
const PROMISE_WORDINGS: [RegExp, string][] = [
    [
        new RegExp(
            String.raw`(?:,?\s+and(?:\s+\w+)?\s+(?:calls|invokes)\s+${CALLBACK}|;\s+complete\s+with\b)[^]*?(?=\.?\s*$)`,
        ),
        "",
    ],
    [
        new RegExp(String.raw`${CALLBACK}\s+(?:will\s+be|is)(?:\s+always)?\s+(?:called|invoked|executed)`, "gi"),
        "the promise settles",
    ],
    [new RegExp(String.raw`will\s+be\s+returned\s+(?:via|in)\s+${FINISH_CALL}`), "will reject the promise"],
    [new RegExp(String.raw`${FINISH_CALL}\s+will\s+return`, "g"), "the promise settles with"],
    [new RegExp(String.raw`the\s+corresponding\s+${FINISH_CALL}\s+call`), "the settling of its promise"],
    [/the\s+previous\s+callback\s+has\s+finished/, "the previous promise settles"],
    [new RegExp(String.raw`\s+and\s+${FINISH_CALL}(?=\s+instead)`), ""],
    [/the\s+first\s+half\s+of\s+the\s+asynchronous\s+version/, "the asynchronous version"],
];

const CALLBACK_ADVICE = new RegExp(String.raw`\bcallback(?:_ready)?\b|${FINISH_CALL}|AsyncResult`, "i");
const SETTLES_WHEN_DONE =
    /^\s*when\s+th(?:e|is)\s+(?:\w+\s+)?(?:operation|request|result|initialization|transition)\s+(?:is|has)\b[^,]*,?\s+the\s+promise\s+settles/i;

const sentenceForPromise = (sentence: string): string => {
    const reworded = PROMISE_WORDINGS.reduce((text, [pattern, wording]) => text.replace(pattern, wording), sentence);

    return CALLBACK_ADVICE.test(reworded) || SETTLES_WHEN_DONE.test(reworded)
        ? ""
        : reworded.replace(/^(\s*)the promise/, "$1The promise");
};

const paragraphForPromise = (paragraph: string): string => {
    const reworded = paragraph.split(SENTENCE_BREAKS).map(sentenceForPromise).join("");

    return /^\s/.test(paragraph) ? reworded : reworded.trimStart();
};

/**
 * Rewrites a library's documentation of an asynchronous function for the promise its binding returns: without the
 * callback that the library reports to and the function that it has the callback call for the result.
 */
const promiseDoc = (doc: string): string =>
    doc
        .split(CODE_BLOCKS)
        .map((part, index) =>
            index % 2 === 1
                ? part
                : part
                      .split(PARAGRAPH_BREAKS)
                      .map((text, position) => (position % 2 === 1 ? text : paragraphForPromise(text)))
                      .join(""),
        )
        .join("");

export { promiseDoc };
