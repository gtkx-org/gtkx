#include <gst/gst.h>

typedef struct {
    GObject parent_instance;
} GtkxQueryEmitter;

typedef struct {
    GObjectClass parent_class;
} GtkxQueryEmitterClass;

static guint ask_signal;

G_DEFINE_TYPE(GtkxQueryEmitter, gtkx_query_emitter, G_TYPE_OBJECT)

static void gtkx_query_emitter_class_init(GtkxQueryEmitterClass *klass)
{
    ask_signal = g_signal_new("ask", G_TYPE_FROM_CLASS(klass), G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL, G_TYPE_BOOLEAN,
                              1, GST_TYPE_QUERY | G_SIGNAL_TYPE_STATIC_SCOPE);
}

static void gtkx_query_emitter_init(GtkxQueryEmitter *self)
{
    (void)self;
}

GObject *gtkx_query_emitter_new(void)
{
    return g_object_new(gtkx_query_emitter_get_type(), NULL);
}

gchar *gtkx_query_emitter_ask(GObject *emitter)
{
    GstQuery *query = gst_query_new_caps(NULL);
    gboolean answered = FALSE;
    GstCaps *caps = NULL;
    gchar *result = NULL;

    g_signal_emit(emitter, ask_signal, 0, query, &answered);
    gst_query_parse_caps_result(query, &caps);

    if (answered && caps != NULL) {
        result = gst_caps_to_string(caps);
    }

    gst_query_unref(query);
    return result;
}
