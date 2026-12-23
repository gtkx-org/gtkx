/**
 * The signals, as `<class C type>::<signal>`, that a library emits while it disposes the emitter. A wrapper created for
 * one would hold a reference and have the emitter disposed again, so a default handler borrows an emitter that has no
 * wrapper for the length of the call. GIR does not say when a signal is emitted.
 */
const DISPOSAL_SIGNALS: ReadonlySet<string> = new Set(["GtkWidget::destroy"]);

export { DISPOSAL_SIGNALS };
