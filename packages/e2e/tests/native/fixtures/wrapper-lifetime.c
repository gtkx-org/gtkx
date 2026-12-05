#include <glib-object.h>

typedef struct _GtkxLifetimeProbe GtkxLifetimeProbe;

typedef struct {
    GObjectClass parent_class;
    gint (*probe)(GtkxLifetimeProbe *self);
} GtkxLifetimeProbeClass;

struct _GtkxLifetimeProbe {
    GObject parent_instance;
    guint id;
};

static guint disposing_signal;
static guint next_id;
static GHashTable *disposals;
static GHashTable *finalized;
static GHashTable *probes;

G_DEFINE_TYPE(GtkxLifetimeProbe, gtkx_lifetime_probe, G_TYPE_OBJECT)

static gint gtkx_lifetime_probe_real_probe(GtkxLifetimeProbe *self)
{
    (void)self;
    return -1;
}

gint gtkx_lifetime_probe_call(GtkxLifetimeProbe *self)
{
    return G_TYPE_INSTANCE_GET_CLASS(self, gtkx_lifetime_probe_get_type(), GtkxLifetimeProbeClass)->probe(self);
}

static void gtkx_lifetime_probe_dispose(GObject *object)
{
    GtkxLifetimeProbe *self = (GtkxLifetimeProbe *)object;
    gpointer key = GUINT_TO_POINTER(self->id);
    guint count = GPOINTER_TO_UINT(g_hash_table_lookup(disposals, key));

    g_hash_table_insert(disposals, key, GUINT_TO_POINTER(count + 1));
    g_signal_emit(self, disposing_signal, 0);
    g_hash_table_insert(probes, key, GINT_TO_POINTER(gtkx_lifetime_probe_call(self)));
    G_OBJECT_CLASS(gtkx_lifetime_probe_parent_class)->dispose(object);
}

static void gtkx_lifetime_probe_finalize(GObject *object)
{
    g_hash_table_add(finalized, GUINT_TO_POINTER(((GtkxLifetimeProbe *)object)->id));
    G_OBJECT_CLASS(gtkx_lifetime_probe_parent_class)->finalize(object);
}

static void gtkx_lifetime_probe_class_init(GtkxLifetimeProbeClass *klass)
{
    disposals = g_hash_table_new(g_direct_hash, g_direct_equal);
    finalized = g_hash_table_new(g_direct_hash, g_direct_equal);
    probes = g_hash_table_new(g_direct_hash, g_direct_equal);
    G_OBJECT_CLASS(klass)->dispose = gtkx_lifetime_probe_dispose;
    G_OBJECT_CLASS(klass)->finalize = gtkx_lifetime_probe_finalize;
    klass->probe = gtkx_lifetime_probe_real_probe;
    disposing_signal = g_signal_new("disposing", G_TYPE_FROM_CLASS(klass), G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL,
                                    G_TYPE_NONE, 0);
}

static void gtkx_lifetime_probe_init(GtkxLifetimeProbe *self)
{
    self->id = ++next_id;
}

GtkxLifetimeProbe *gtkx_lifetime_probe_new(void)
{
    return g_object_new(gtkx_lifetime_probe_get_type(), NULL);
}

guint gtkx_lifetime_probe_id(GtkxLifetimeProbe *self)
{
    return self->id;
}

gsize gtkx_lifetime_probe_probe_offset(void)
{
    return G_STRUCT_OFFSET(GtkxLifetimeProbeClass, probe);
}

void gtkx_lifetime_probe_emit(GtkxLifetimeProbe *self)
{
    g_signal_emit(self, disposing_signal, 0);
}

guint gtkx_lifetime_probe_disposals(guint id)
{
    return GPOINTER_TO_UINT(g_hash_table_lookup(disposals, GUINT_TO_POINTER(id)));
}

gint gtkx_lifetime_probe_disposed_probe(guint id)
{
    return GPOINTER_TO_INT(g_hash_table_lookup(probes, GUINT_TO_POINTER(id)));
}

gboolean gtkx_lifetime_probe_was_finalized(guint id)
{
    return g_hash_table_contains(finalized, GUINT_TO_POINTER(id));
}
