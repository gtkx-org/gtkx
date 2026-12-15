/**
 * Types that replace the ones GIR declares for a constant, keyed by the constant's C identifier.
 */
const CONSTANT_TYPE_OVERRIDES: Map<string, string> = new Map([
    /* g-ir-scanner types a constant by the value of its macro and reads no annotation that gives it another type, so
     * GIR can only type this wildcard gint. C passes it where a GstAnalyticsMtdType is taken, to match any type.
     */
    ["GST_ANALYTICS_MTD_TYPE_ANY", "GstAnalytics.MtdType"],
]);

export { CONSTANT_TYPE_OVERRIDES };
