import sortedIndexBy from "es-toolkit/compat/sortedIndexBy";

type Link<T> = { item: T; previous?: Link<T> | undefined };

function longestIncreasingBy<T>(items: Iterable<T>, key: (item: T) => number): T[] {
    const tails: Link<T>[] = [];

    for (const item of items) {
        const link: Link<T> = { item };
        const position = sortedIndexBy(tails, link, (tail) => key(tail.item));
        link.previous = tails[position - 1];
        tails[position] = link;
    }

    const chosen: T[] = [];

    for (let link = tails.at(-1); link !== undefined; link = link.previous) {
        chosen.push(link.item);
    }

    return chosen.reverse();
}

export { longestIncreasingBy };
