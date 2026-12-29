type FenceProtection = {
    block: string[];
    fences: string[];
    marker: string | undefined;
    output: string[];
};

type TrailingClausePredicate = (separator: string, clause: string) => boolean;
type SentenceTransform = (sentence: string, isLeading: boolean) => string;

const FENCE_LINE = /^\s*(```|~~~)/;
const CLEANUP_TOKEN = String.fromCodePoint(0xe0_01);
const FENCE_TOKEN = String.fromCodePoint(0xe0_02);
const FENCED_CLEANUP_COMMENT = /^(?:\/\/|#|\/\*|\*)[^\n]*\b(?:free|unref)\b/i;
const FENCED_CLEANUP_INSTRUCTION = /\b(?:do\s+not|don't|must|should|needs?\s+to|(?:have|has)\s+to)\s+(?:free|unref)\b/i;
const C_CLEANUP_CALL = /\b[a-z]\w*_(?:free(?:_[a-z]\w*)?|freev|unref|unset|destroy)\s*\(\)/i;
const C_STRFREEV_CALL = /\bg_\w*freev?\s*\(\)/i;
const GI_CLEANUP_CALL = /\b(?:[A-Z]\w*\.)+(?:free|strfreev|unref|unset|destroy)\s*\(\)/;
const JS_LIFECYCLE_CALL = /\b(?:Gtk\.Window|GLib\.Source)\.destroy\s*\(\)/g;
const FREE_CALL = /\bfree\s*\(\)/i;
const FREE_ACTION = /\bfree(?:d|ing)?\b/i;
const UNREF_ACTION = /\bunref(?:s|fed|fing|erence[sd]?|erencing)?\b/i;
const QUOTED_UNREF_ACTION = /\bunref(?:'ed|'d)\b/i;
const OTHER_CLEANUP_ACTION = /\b(?:unset(?:ting)?|released?|destroy(?:ed|ing)?)\b/i;
const RELEASES_OBJECT = /\breleases\s+(?:(?:a|an|the|all|any|its|this|that|each|every|both|some)\b|[`@])/i;
const ACTIVE_CLEANUP_MODAL = /\b(?:can|must|should|shouldn't|don't)\b/i;
const PASSIVE_CLEANUP_MODAL = /\b(?:must|should)\b/i;
const CLEANUP_PHRASAL_EXPECTATION = /\b(?:do\s+not|will\s+need\s+to|need\s+not|needs?\s+to)\b/i;
const CLEANUP_TO_EXPECTATION = /\b(?:have|has|safe)\s+to\b/i;
const CANNOT_CLEANUP = /\b(?:cannot|can't)\b/i;
const PASSIVE_VOICE = /\b(?:not\s+)?be\b/i;
const MAY_NOT_CLEANUP = /\bmay\s+not\s+be\b/i;
const REFERENCE_RELEASE = /\brelease\s+(?:any\s+|the\s+|a\s+)?references?\b/i;
const C_DESTROY_NOTIFY = /\bGDestroyNotify\b/;
const CALLBACK_CLEANUP_CONFIGURATION = /\bspecify\s+(?:a|the)\s+way\s+to\s+(?:free|unref|release|destroy)\b/i;
const HIDDEN_CLEANUP_PARAMETER = /\buser_data_free_func\b/i;

const HIDDEN_CLEANUP_ALTERNATIVE =
    /^Alternatively,[^.!?]*\b(?:resources?|data)\b[^.!?]*\b(?:released|freed|destroyed)\b/i;

const DIRECT_MEMORY_CLEANUP = /^(?:to\s+)?(?:free(?![-\s]+text\b)|unref)\b/i;
const CLEANUP_DIRECTIVE = /\b(?:call(?:ed|ing)?|use|do not|drop)\b|\bdon't\b/i;
const DIRECT_CLEANUP_START = /^(?:use|call|do not|don't|in particular|instead|alternatively|the only function)\b/i;
const SECOND_PERSON_CLEANUP_START = /^you\s+(?:should|must|need\s+to|have\s+to)\b/i;
const RETURNED_CLEANUP_START = /^(?:(?:the|a|an)\s+)?returned\b/i;
const RETURN_VALUE_CLEANUP_START = /^(?:the\s+)?return(?:ed)?\s+(?:value|result)\b/i;
const RESULTING_CLEANUP_START = /^(?:the\s+)?resulting\s+`?\w+`?\s+(?:should|must)\s+be\s+(?:freed|unreffed)\b/i;

const VALUE_CLEANUP_START =
    /^(?:(?:the|this|that|a|an|both)\s+)?`?(?:value|array|list|result|string|object|path|paths|reference)\b`?/i;

const MEMORY_VALUE_CLEANUP_START = /^(?:(?:the|this|that|a|an|both)\s+)?`?(?:copy|contents?|pointer|memory)\b`?/i;
const CALLER_OWNERSHIP = /\bbelongs?\s+to\s+(?:the\s+)?caller\b/i;
const OWNED_BY_CALLER = /\bowned\s+by\s+(?:the\s+)?caller\b/i;
const CALLER_RESPONSIBILITY = /\b(?:caller|calling\s+code)\s+(?:is|becomes|remains)\s+responsible\s+for\b/i;
const CLEANUP_RESPONSIBILITY = /\bresponsible\s+for\s+(?:freeing|unreferencing|releasing|destroying)\b/i;
const OBJECT_OWNERSHIP = /\bobjects?\s+(?:are|is)\s+(?:referenced|owned)\b/i;
const FILE_DESCRIPTOR = /\bfile descriptors?\b|`\w*fds?`/i;
const TAKES_OWNERSHIP = /\btakes?\s+(?:the\s+)?ownership\b/i;
const TRAILING_CLEANUP_CLAUSE = /,\s+(?:so|otherwise|and\s+(?:it|they)\s+(?:should|must|need|will|can|is|are))\b/i;

const CLEANUP_CLAUSE_BOUNDARIES = [
    /[,;:]\s*/g,
    /(?:,\s*)?\b(?:which|that)\s+(?=(?:should|must|needs?|is|are|can)\b)/gi,
    /(?:,\s*)?\band\s+(?=(?:then\s+)?(?:free|unref|use|call|do not|don't)\b)/gi,
    /(?:,\s*)?\band\s+(?=will\s+(?:eventually\s+)?be\s+freed\b)/gi,
    /(?:,\s*)?\band\s+(?=(?:the\s+)?caller\b)/gi,
    /(?:,\s*)?\band\s+(?=(?:must|should)\s+(?:not\s+)?(?:free|unref)\b)/gi,
    /(?:,\s*)?\b(?:which|that)\s+(?=(?:[\w`]+\s+){1,3}takes?\s+ownership\b)/gi,
];

const INSUBSTANTIAL_CLEANUP_PREFIX =
    /^(?:as such|for this reason|in general|otherwise|instead|in particular|alternatively)$/i;

const CIRCUMSTANTIAL_CLEANUP_PREFIX =
    /^(?:on (?:success|failure|error)|in (?:the|this|that|either)(?:\s+\w+)*\s+case)$/i;

const NOUN_PHRASE_CLEANUP_PREFIX = /^(?:the|this|that|these|those|a|an|both)\s+`?\w+`?(?:\s+`?\w+`?)?$/i;

const DEPENDENT_CLEANUP_PREFIX =
    /^(?:if|when|unless|while|since|to|(?:likewise|similarly|also|and),?\s+(?:if|when|unless))\b/i;

const RESULT_CLAUSE_START = /^(?:so\s+that|(?:so|and|but|or)\s+(?:if|when|whenever|unless|while|once|since))\b/i;
const CONDITIONAL_CLAUSE_START = /^(?:if|when|whenever|unless|while|once|since\s+(?!\d))\b/i;

const FINITE_VERB =
    /\b(?:is|are|was|were|has|have|had|does|do|did|will|would|can|could|shall|should|may|might|must)\b/i;

const PARENTHETICAL_CLAUSE_WORDS = 2;
const CLAUSE_SEPARATOR = /[,;:]/g;
const FENCE_INTRODUCTION = /:\s*$/;
const BLANK_LINES = /(\n{2,})/;
const EXCESS_BLANK_LINES = /\n{3,}/g;
const SENTENCE_BOUNDARY = /(?<=[.!?])(?=\s|[A-Z`]|$)/;

const cleanupToken = (index: number): string => `${CLEANUP_TOKEN}${String(index)}${CLEANUP_TOKEN}`;
const fenceToken = (index: number): string => `${FENCE_TOKEN}${String(index)}${FENCE_TOKEN}`;

const fenceMarker = (line: string): string | undefined => {
    const trimmed = line.trimStart();

    if (trimmed.startsWith("```")) {
        return "```";
    }

    return trimmed.startsWith("~~~") ? "~~~" : undefined;
};

const startFenceOrCopyLine = (state: FenceProtection, line: string): void => {
    const marker = fenceMarker(line);

    if (marker === undefined) {
        state.output.push(line);

        return;
    }

    state.marker = marker;
    state.block = [line];
};

const appendFenceLine = (state: FenceProtection, line: string): void => {
    state.block.push(line);

    if (line.trim() !== state.marker) {
        return;
    }

    state.output.push(fenceToken(state.fences.length));
    const hasCLanguage = state.block[0]?.trimStart().startsWith("```c") === true;
    const hasCCall = state.block.some((entry) => /\bg_\w+\s*\(/.test(entry));
    const isC = hasCLanguage || hasCCall;
    const block = isC ? state.block.filter((entry) => !FENCED_CLEANUP_COMMENT.test(entry.trim())) : state.block;
    state.fences.push(block.join("\n"));
    state.marker = undefined;
    state.block = [];
};

const protectFencedBlocks = (markdown: string, fences: string[]): string => {
    const state: FenceProtection = { block: [], fences, marker: undefined, output: [] };

    for (const line of markdown.split("\n")) {
        const append = state.marker === undefined ? startFenceOrCopyLine : appendFenceLine;
        append(state, line);
    }

    if (state.block.length > 0) {
        state.output.push(...state.block);
    }

    return state.output.join("\n");
};

const restoreFencedBlocks = (markdown: string, fences: string[]): string => {
    let restored = markdown;

    for (const [index, fence] of fences.entries()) {
        restored = restored.replaceAll(fenceToken(index), () => fence);
    }

    return restored;
};

const isFenceToken = (text: string): boolean => text.startsWith(FENCE_TOKEN) && text.endsWith(FENCE_TOKEN);
const isCleanupCExample = (text: string): boolean => /\bg_\w+\s*\(/.test(text) && FENCED_CLEANUP_INSTRUCTION.test(text);

const isCExampleIntroduction = (text: string): boolean =>
    /\b(?:code|example|pattern)\b/i.test(text) && /\b(?:from|for)\s+C\b/i.test(text);

const paragraphStart = (boundary: number): number => (boundary === -1 ? 0 : boundary + 2);

const skipBlankSeparator = (markdown: string, start: number): number =>
    start + (markdown.startsWith("\n\n", start) ? 2 : 0);

const stripCleanupCExample = (markdown: string, index: number, fence: string): string => {
    if (!isCleanupCExample(fence)) {
        return markdown;
    }

    const token = fenceToken(index);
    const tokenStart = markdown.indexOf(token);

    if (tokenStart === -1) {
        return markdown;
    }

    const introductionEnd = markdown.lastIndexOf("\n\n", tokenStart - 1);

    if (introductionEnd === -1) {
        return markdown;
    }

    const introductionBoundary = markdown.lastIndexOf("\n\n", introductionEnd - 1);
    const introductionStart = paragraphStart(introductionBoundary);
    const introduction = markdown.slice(introductionStart, introductionEnd).trim();

    if (!isCExampleIntroduction(introduction)) {
        return markdown;
    }

    const suffixStart = skipBlankSeparator(markdown, tokenStart + token.length);

    return `${markdown.slice(0, introductionStart)}${markdown.slice(suffixStart)}`;
};

const stripCleanupCExamples = (markdown: string, fences: string[]): string => {
    let stripped = markdown;

    for (const [index, fence] of fences.entries()) {
        stripped = stripCleanupCExample(stripped, index, fence);
    }

    return stripped;
};

const isCleanupCall = (text: string): boolean =>
    C_CLEANUP_CALL.test(text) ||
    C_STRFREEV_CALL.test(text) ||
    GI_CLEANUP_CALL.test(text.replaceAll(JS_LIFECYCLE_CALL, "")) ||
    FREE_CALL.test(text);

const protectCleanupCalls = (markdown: string, calls: string[]): string =>
    markdown.replaceAll(/`[^`\n]*`/g, (span) => {
        if (!isCleanupCall(span)) {
            return span;
        }

        const token = cleanupToken(calls.length);
        calls.push(span);

        return token;
    });

const hasMemoryAction = (text: string): boolean =>
    FREE_ACTION.test(text) ||
    UNREF_ACTION.test(text) ||
    QUOTED_UNREF_ACTION.test(text) ||
    OTHER_CLEANUP_ACTION.test(text) ||
    RELEASES_OBJECT.test(text);

const isCallerCleanupResponsibility = (text: string): boolean =>
    CALLER_RESPONSIBILITY.test(text) && CLEANUP_RESPONSIBILITY.test(text);

const hasOwnershipCleanupStart = (text: string): boolean =>
    !FILE_DESCRIPTOR.test(text) &&
    (CALLER_OWNERSHIP.test(text) ||
        OWNED_BY_CALLER.test(text) ||
        isCallerCleanupResponsibility(text) ||
        OBJECT_OWNERSHIP.test(text) ||
        TAKES_OWNERSHIP.test(text));

const hasFreeOrUnrefAction = (text: string): boolean =>
    FREE_ACTION.test(text) || UNREF_ACTION.test(text) || QUOTED_UNREF_ACTION.test(text);

const hasActiveCleanupInstruction = (text: string): boolean =>
    !CALLBACK_CLEANUP_CONFIGURATION.test(text) &&
    (ACTIVE_CLEANUP_MODAL.test(text) ||
        CLEANUP_PHRASAL_EXPECTATION.test(text) ||
        CLEANUP_TO_EXPECTATION.test(text) ||
        CANNOT_CLEANUP.test(text)) &&
    (hasFreeOrUnrefAction(text) || REFERENCE_RELEASE.test(text) || C_DESTROY_NOTIFY.test(text));

const hasPassiveCleanupInstruction = (text: string): boolean =>
    ((PASSIVE_CLEANUP_MODAL.test(text) ||
        CLEANUP_PHRASAL_EXPECTATION.test(text) ||
        CLEANUP_TO_EXPECTATION.test(text)) &&
        PASSIVE_VOICE.test(text) &&
        hasMemoryAction(text)) ||
    (MAY_NOT_CLEANUP.test(text) && hasFreeOrUnrefAction(text));

const hasCleanupInstruction = (text: string): boolean =>
    hasPassiveCleanupInstruction(text) ||
    hasActiveCleanupInstruction(text) ||
    hasOwnershipCleanupStart(text) ||
    DIRECT_MEMORY_CLEANUP.test(text.trimStart()) ||
    HIDDEN_CLEANUP_ALTERNATIVE.test(text.trimStart()) ||
    ((text.includes(CLEANUP_TOKEN) || isCleanupCall(text)) && (hasMemoryAction(text) || CLEANUP_DIRECTIVE.test(text)));

const stripCleanupParentheticals = (text: string): string =>
    text.replaceAll(/\([^()\n]*\)/g, (part) => (hasCleanupInstruction(part) ? "" : part));

const terminalPunctuation = (text: string): string => /[.!?]\s*$/.exec(text)?.[0].trim() ?? "";

const cleanupClauseStarts = (sentence: string): number[] => {
    const starts: number[] = [];

    for (const pattern of CLEANUP_CLAUSE_BOUNDARIES) {
        for (const match of sentence.matchAll(pattern)) {
            starts.push(match.index);
        }
    }

    return starts
        .filter((index) => hasCleanupInstruction(sentence.slice(index)))
        .toSorted((left, right) => right - left);
};

const conditionalRemainder = (clause: string): string | undefined => {
    const conditional = CONDITIONAL_CLAUSE_START.exec(clause);

    return conditional === null ? undefined : clause.slice(conditional[0].length).trim();
};

const isClosedConditional = (remainder: string): boolean =>
    remainder.split(/\s+/).filter((word) => word.length > 0).length <= PARENTHETICAL_CLAUSE_WORDS ||
    FINITE_VERB.test(remainder);

const isParentheticalClause = (separator: string, clause: string): boolean => {
    const remainder = conditionalRemainder(clause);

    return separator === "," && remainder !== undefined && isClosedConditional(remainder);
};

const isDanglingClause = (separator: string, clause: string): boolean =>
    RESULT_CLAUSE_START.test(clause) ||
    (conditionalRemainder(clause) !== undefined && !isParentheticalClause(separator, clause));

const trimTrailingClauses = (text: string, shouldTrim: TrailingClausePredicate): string => {
    let trimmed = text;

    for (;;) {
        const last = trimmed.matchAll(CLAUSE_SEPARATOR).toArray().at(-1);

        if (last === undefined || !shouldTrim(last[0], trimmed.slice(last.index + 1).trimStart())) {
            return trimmed;
        }

        trimmed = trimmed.slice(0, last.index).trimEnd();
    }
};

const trimDanglingClauses = (prefix: string): string => trimTrailingClauses(prefix, isDanglingClause);

const isNounPhrasePrefix = (prefix: string): boolean =>
    NOUN_PHRASE_CLEANUP_PREFIX.test(trimTrailingClauses(prefix, isParentheticalClause).trim());

const isCleanupPrefixInsubstantial = (prefix: string, isLeading: boolean): boolean =>
    INSUBSTANTIAL_CLEANUP_PREFIX.test(prefix) ||
    CIRCUMSTANTIAL_CLEANUP_PREFIX.test(prefix) ||
    DEPENDENT_CLEANUP_PREFIX.test(prefix) ||
    (!isLeading && isNounPhrasePrefix(prefix));

const stripCleanupSentence = (sentence: string, isLeading: boolean): string => {
    let stripped = sentence;

    while (hasCleanupInstruction(stripped)) {
        const [start] = cleanupClauseStarts(stripped);

        if (start === undefined) {
            return "";
        }

        const prefix = trimDanglingClauses(stripped.slice(0, start).trimEnd());

        if (isCleanupPrefixInsubstantial(prefix.trim(), isLeading)) {
            return "";
        }

        stripped = `${prefix}${terminalPunctuation(stripped)}`;
    }

    return stripped;
};

const restoreCleanupCalls = (markdown: string, calls: string[]): string => {
    let restored = markdown;

    for (const [index, call] of calls.entries()) {
        restored = restored.replaceAll(cleanupToken(index), () => call);
    }

    return restored;
};

const mapDocSentences = (markdown: string, transform: SentenceTransform): string => {
    let isLeading = true;

    return markdown
        .split(BLANK_LINES)
        .map((part) => {
            if (/^\n{2,}$/.test(part) || FENCE_LINE.test(part)) {
                return part;
            }

            const transformed = part
                .split(SENTENCE_BOUNDARY)
                .map((sentence) => {
                    const result = transform(sentence, isLeading);
                    isLeading = false;

                    return result;
                })
                .join("");

            return /^\s/.test(part) ? transformed : transformed.trimStart();
        })
        .join("");
};

const stripManualMemoryManagement = (markdown: string): string => {
    const calls: string[] = [];
    const fences: string[] = [];
    const protectedFences = protectFencedBlocks(markdown, fences);
    const protectedMarkdown = stripCleanupParentheticals(protectCleanupCalls(protectedFences, calls));
    const stripped = mapDocSentences(protectedMarkdown, stripCleanupSentence);
    const compacted = stripped.replaceAll(EXCESS_BLANK_LINES, "\n\n");

    return restoreFencedBlocks(restoreCleanupCalls(compacted, calls), fences).trim();
};

const isWholeCleanupInstruction = (text: string): boolean =>
    DIRECT_MEMORY_CLEANUP.test(text) || DIRECT_CLEANUP_START.test(text) || SECOND_PERSON_CLEANUP_START.test(text);

const isValueCleanupInstruction = (text: string): boolean =>
    RETURNED_CLEANUP_START.test(text) ||
    RETURN_VALUE_CLEANUP_START.test(text) ||
    RESULTING_CLEANUP_START.test(text) ||
    VALUE_CLEANUP_START.test(text) ||
    MEMORY_VALUE_CLEANUP_START.test(text) ||
    hasOwnershipCleanupStart(text);

const stripStandaloneCleanupSentence = (sentence: string): string => {
    const trimmed = sentence.trimStart();

    if (!hasCleanupInstruction(trimmed)) {
        return sentence;
    }

    if (isWholeCleanupInstruction(trimmed)) {
        return "";
    }

    if (TRAILING_CLEANUP_CLAUSE.test(trimmed) || cleanupClauseStarts(trimmed).length > 0) {
        return stripCleanupSentence(sentence, false);
    }

    return isValueCleanupInstruction(trimmed) ? "" : sentence;
};

const stripStandaloneParagraph = (markdown: string): string =>
    HIDDEN_CLEANUP_PARAMETER.test(markdown) ? "" : mapDocSentences(markdown, stripStandaloneCleanupSentence);

const stripStandaloneMemoryManagement = (markdown: string): string => {
    const calls: string[] = [];
    const fences: string[] = [];
    const protectedFences = protectFencedBlocks(markdown, fences);
    const protectedMarkdown = stripCleanupCExamples(protectCleanupCalls(protectedFences, calls), fences);
    let shouldDropCleanupFence = false;

    const stripped = protectedMarkdown
        .split(BLANK_LINES)
        .map((part) => {
            if (/^\n{2,}$/.test(part)) {
                return part;
            }

            if (isFenceToken(part.trim()) || FENCE_LINE.test(part)) {
                if (shouldDropCleanupFence) {
                    shouldDropCleanupFence = false;

                    return "";
                }

                return part;
            }

            const transformed = stripStandaloneParagraph(part);

            shouldDropCleanupFence =
                transformed.trim().length === 0 &&
                (DIRECT_MEMORY_CLEANUP.test(part.trimStart()) || FENCE_INTRODUCTION.test(part));

            return transformed;
        })
        .join("");

    const compacted = stripped.replaceAll(EXCESS_BLANK_LINES, "\n\n");

    return restoreFencedBlocks(restoreCleanupCalls(compacted, calls), fences).trim();
};

const isFenceLine = (line: string): boolean => FENCE_LINE.test(line);

export { isFenceLine, stripManualMemoryManagement, stripStandaloneMemoryManagement };
