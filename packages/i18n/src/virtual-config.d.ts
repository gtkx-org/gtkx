declare module "virtual:gtkx-config" {
    const translationDomain: string;
    const localeDir: string | null;
    const namespaceDomains: Record<string, string>;
    export { localeDir, namespaceDomains, translationDomain };
}
