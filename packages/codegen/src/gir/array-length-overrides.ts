const PARAMETER_ARRAY_LENGTH_OVERRIDES: Map<string, string> = new Map([
    /* TODO: Size the old PIN by its own length, as the synchronous gck_session_set_pin does, until Gck stops
     * annotating it with the new PIN's length. Remove once every Gck release GTKX supports carries the fix.
     * https://github.com/gtkx-org/gtkx/issues/1596
     */
    ["gck_session_set_pin_async:old_pin", "n_old_pin"],
]);

export { PARAMETER_ARRAY_LENGTH_OVERRIDES };
