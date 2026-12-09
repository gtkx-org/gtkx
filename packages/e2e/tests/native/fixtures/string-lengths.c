#include <glib-object.h>
#include <string.h>

typedef struct {
    GObject parent_instance;
} GtkxTextEmitter;

typedef struct {
    GObjectClass parent_class;
} GtkxTextEmitterClass;

G_DEFINE_TYPE(GtkxTextEmitter, gtkx_text_emitter, G_TYPE_OBJECT)

static void gtkx_text_emitter_class_init(GtkxTextEmitterClass *klass)
{
    g_signal_new("bytes", G_TYPE_FROM_CLASS(klass), G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL, G_TYPE_NONE, 2,
                 G_TYPE_STRING | G_SIGNAL_TYPE_STATIC_SCOPE, G_TYPE_INT);
    g_signal_new("characters", G_TYPE_FROM_CLASS(klass), G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL, G_TYPE_NONE, 2,
                 G_TYPE_STRING | G_SIGNAL_TYPE_STATIC_SCOPE, G_TYPE_INT);
}

static void gtkx_text_emitter_init(GtkxTextEmitter *self)
{
    (void)self;
}

/* Emits the first `size` bytes of `text`, copied into a heap block of exactly that size, so the
 * string the handlers receive ends where the block does unless those bytes hold a terminator. */
void gtkx_text_emitter_emit(GtkxTextEmitter *self, const gchar *signal, const gchar *text, guint size,
                            gint length)
{
    gchar *block = g_malloc(size);

    memcpy(block, text, size);
    g_signal_emit_by_name(self, signal, block, length);
    g_free(block);
}
