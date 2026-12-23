const LENGTH_SEPARATOR = "\u{1}";

const encodePart = (value: string): string => `${String(value.length)}${LENGTH_SEPARATOR}${value}`;
const joinParts = (values: readonly string[]): string => values.map(encodePart).join("");

export { joinParts };
