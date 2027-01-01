const SETTABLE_RECORD_FIELDS: ReadonlyMap<string, readonly string[]> = new Map([
    ["BDFSMkfsOptions", ["label", "uuid", "dry_run", "no_discard", "force", "no_pt"]],
    ["GckMechanism", ["type"]],
]);

export { SETTABLE_RECORD_FIELDS };
