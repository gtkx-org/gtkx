#include <glib-object.h>

typedef struct {
    gint value;
    gint default_runs;
} GtkxSignalRecord;

typedef struct {
    GObject parent_instance;
    gpointer record;
} GtkxRecordEmitter;

typedef struct {
    GObjectClass parent_class;
} GtkxRecordEmitterClass;

static gint records_freed;

GtkxSignalRecord *gtkx_signal_record_new(gint value)
{
    GtkxSignalRecord *record = g_new0(GtkxSignalRecord, 1);

    record->value = value;
    return record;
}

static GtkxSignalRecord *gtkx_signal_record_copy(const GtkxSignalRecord *record)
{
    return g_memdup2(record, sizeof *record);
}

static void gtkx_signal_record_free(GtkxSignalRecord *record)
{
    records_freed++;
    g_free(record);
}

G_DEFINE_BOXED_TYPE(GtkxSignalRecord, gtkx_signal_record, gtkx_signal_record_copy, gtkx_signal_record_free)

G_DEFINE_TYPE(GtkxRecordEmitter, gtkx_record_emitter, G_TYPE_OBJECT)

/* Each signal's default handler adds 100 to the record's value and counts its runs. */
static void gtkx_record_emitter_default(GtkxRecordEmitter *self, GtkxSignalRecord *record)
{
    (void)self;
    record->value += 100;
    record->default_runs++;
}

enum { PROP_RECORD = 1 };

static void gtkx_record_emitter_set_property(GObject *object, guint id, const GValue *value, GParamSpec *pspec)
{
    if (id != PROP_RECORD) {
        G_OBJECT_WARN_INVALID_PROPERTY_ID(object, id, pspec);
        return;
    }
    ((GtkxRecordEmitter *)object)->record = g_value_get_pointer(value);
}

static void gtkx_record_emitter_get_property(GObject *object, guint id, GValue *value, GParamSpec *pspec)
{
    if (id != PROP_RECORD) {
        G_OBJECT_WARN_INVALID_PROPERTY_ID(object, id, pspec);
        return;
    }
    g_value_set_pointer(value, ((GtkxRecordEmitter *)object)->record);
}

static void gtkx_record_emitter_class_init(GtkxRecordEmitterClass *klass)
{
    GObjectClass *object_class = G_OBJECT_CLASS(klass);
    GType type = G_TYPE_FROM_CLASS(klass);

    object_class->set_property = gtkx_record_emitter_set_property;
    object_class->get_property = gtkx_record_emitter_get_property;
    g_object_class_install_property(object_class, PROP_RECORD,
                                    g_param_spec_pointer("record", "Record", "A record the emitter points at",
                                                         G_PARAM_READWRITE));

    g_signal_new_class_handler("boxed-record", type, G_SIGNAL_RUN_LAST, G_CALLBACK(gtkx_record_emitter_default),
                               NULL, NULL, NULL, G_TYPE_NONE, 1,
                               gtkx_signal_record_get_type() | G_SIGNAL_TYPE_STATIC_SCOPE);
    g_signal_new_class_handler("copied-record", type, G_SIGNAL_RUN_LAST, G_CALLBACK(gtkx_record_emitter_default),
                               NULL, NULL, NULL, G_TYPE_NONE, 1, gtkx_signal_record_get_type());
    g_signal_new_class_handler("plain-record", type, G_SIGNAL_RUN_LAST, G_CALLBACK(gtkx_record_emitter_default),
                               NULL, NULL, NULL, G_TYPE_NONE, 1, G_TYPE_POINTER);
}

static void gtkx_record_emitter_init(GtkxRecordEmitter *self)
{
    (void)self;
}

static void gtkx_record_emitter_write(GtkxRecordEmitter *self, GtkxSignalRecord *record, gpointer value)
{
    (void)self;
    record->value = GPOINTER_TO_INT(value);
}

/* Connects a C handler to `signal` that sets the record's value to `value`. */
void gtkx_record_emitter_connect_writer(GObject *emitter, const gchar *signal, gint value)
{
    g_signal_connect(emitter, signal, G_CALLBACK(gtkx_record_emitter_write), GINT_TO_POINTER(value));
}

gint gtkx_signal_records_freed(void)
{
    return records_freed;
}
