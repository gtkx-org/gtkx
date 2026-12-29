function getErrorChain(error: Error): Error[] {
    const chain: Set<Error> = new Set();
    let link: unknown = error;

    while (link instanceof Error && !chain.has(link)) {
        chain.add(link);
        link = link.cause;
    }

    return [...chain];
}

export { getErrorChain };
