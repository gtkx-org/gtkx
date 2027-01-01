#include <glib-object.h>

typedef struct _GtkxLifetimeProbe GtkxLifetimeProbe;

typedef struct {
    GObjectClass parent_class;
    gint (*probe)(GtkxLifetimeProbe *self);
    GObject *(*companion)(GtkxLifetimeProbe *self);
    GBytes *(*contents)(GtkxLifetimeProbe *self, guint start);
} GtkxLifetimeProbeClass;

struct _GtkxLifetimeProbe {
    GObject parent_instance;
    guint id;
    gint count;
    gboolean emits_on_thread;
    gint has_emitted;
};

enum { PROP_0, PROP_COUNT, N_PROPERTIES };

static GParamSpec *properties[N_PROPERTIES];
static guint disposing_signal;
static guint measuring_signal;
static guint ending_signal;
static guint next_id;
static GHashTable *disposals;
static GHashTable *defaults;
static GHashTable *finalized;
static GHashTable *probes;
static GHashTable *measures;
static GHashTable *companions;
static GHashTable *contents_sizes;
static GPtrArray *held;
static GPtrArray *emptied;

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

GObject *gtkx_lifetime_probe_companion(GtkxLifetimeProbe *self)
{
    return G_TYPE_INSTANCE_GET_CLASS(self, gtkx_lifetime_probe_get_type(), GtkxLifetimeProbeClass)->companion(self);
}

/* The size of the contents, or -1 for none. */
gint gtkx_lifetime_probe_contents_size(GtkxLifetimeProbe *self)
{
    GBytes *contents =
        G_TYPE_INSTANCE_GET_CLASS(self, gtkx_lifetime_probe_get_type(), GtkxLifetimeProbeClass)->contents(self, 1);
    gint size = contents == NULL ? -1 : (gint)g_bytes_get_size(contents);

    g_clear_pointer(&contents, g_bytes_unref);
    return size;
}

static void count_for(GHashTable *counts, GtkxLifetimeProbe *self)
{
    gpointer key = GUINT_TO_POINTER(self->id);
    guint count = GPOINTER_TO_UINT(g_hash_table_lookup(counts, key));

    g_hash_table_insert(counts, key, GUINT_TO_POINTER(count + 1));
}

static void gtkx_lifetime_probe_real_disposing(GtkxLifetimeProbe *self)
{
    count_for(defaults, self);
}

static gint gtkx_lifetime_probe_real_measuring(GtkxLifetimeProbe *self)
{
    (void)self;
    return -1;
}

gint gtkx_lifetime_probe_measure(GtkxLifetimeProbe *self)
{
    gint measure = 0;

    g_signal_emit(self, measuring_signal, 0, &measure);
    return measure;
}

static gpointer emit_disposing(gpointer data)
{
    GtkxLifetimeProbe *self = data;

    g_signal_emit(self, disposing_signal, 0);
    g_atomic_int_set(&self->has_emitted, TRUE);
    g_main_context_wakeup(NULL);
    return NULL;
}

static void emit_disposing_on_thread(GtkxLifetimeProbe *self)
{
    GThread *thread = g_thread_new("gtkx-lifetime-probe", emit_disposing, self);

    while (!g_atomic_int_get(&self->has_emitted)) {
        g_main_context_iteration(NULL, TRUE);
    }
    g_thread_join(thread);
}

static void gtkx_lifetime_probe_dispose(GObject *object)
{
    GtkxLifetimeProbe *self = (GtkxLifetimeProbe *)object;
    gpointer key = GUINT_TO_POINTER(self->id);

    count_for(disposals, self);
    if (self->emits_on_thread) {
        emit_disposing_on_thread(self);
    } else {
        g_signal_emit(self, disposing_signal, 0);
        g_signal_emit(self, ending_signal, 0);
    }
    g_hash_table_insert(measures, key, GINT_TO_POINTER(gtkx_lifetime_probe_measure(self)));
    g_hash_table_insert(probes, key, GINT_TO_POINTER(gtkx_lifetime_probe_call(self)));
    if (G_TYPE_INSTANCE_GET_CLASS(self, gtkx_lifetime_probe_get_type(), GtkxLifetimeProbeClass)->companion != NULL) {
        g_hash_table_insert(companions, key, gtkx_lifetime_probe_companion(self));
    }
    if (G_TYPE_INSTANCE_GET_CLASS(self, gtkx_lifetime_probe_get_type(), GtkxLifetimeProbeClass)->contents != NULL) {
        g_hash_table_insert(contents_sizes, key, GINT_TO_POINTER(gtkx_lifetime_probe_contents_size(self)));
    }
    G_OBJECT_CLASS(gtkx_lifetime_probe_parent_class)->dispose(object);
}

static void gtkx_lifetime_probe_finalize(GObject *object)
{
    g_hash_table_add(finalized, GUINT_TO_POINTER(((GtkxLifetimeProbe *)object)->id));
    G_OBJECT_CLASS(gtkx_lifetime_probe_parent_class)->finalize(object);
}

static void gtkx_lifetime_probe_get_property(GObject *object, guint id, GValue *value, GParamSpec *pspec)
{
    if (id != PROP_COUNT) {
        G_OBJECT_WARN_INVALID_PROPERTY_ID(object, id, pspec);
        return;
    }
    g_value_set_int(value, ((GtkxLifetimeProbe *)object)->count);
}

static void gtkx_lifetime_probe_set_property(GObject *object, guint id, const GValue *value, GParamSpec *pspec)
{
    if (id != PROP_COUNT) {
        G_OBJECT_WARN_INVALID_PROPERTY_ID(object, id, pspec);
        return;
    }
    ((GtkxLifetimeProbe *)object)->count = g_value_get_int(value);
}

static void gtkx_lifetime_probe_class_init(GtkxLifetimeProbeClass *klass)
{
    disposals = g_hash_table_new(g_direct_hash, g_direct_equal);
    defaults = g_hash_table_new(g_direct_hash, g_direct_equal);
    measures = g_hash_table_new(g_direct_hash, g_direct_equal);
    companions = g_hash_table_new(g_direct_hash, g_direct_equal);
    contents_sizes = g_hash_table_new(g_direct_hash, g_direct_equal);
    finalized = g_hash_table_new(g_direct_hash, g_direct_equal);
    probes = g_hash_table_new(g_direct_hash, g_direct_equal);
    G_OBJECT_CLASS(klass)->dispose = gtkx_lifetime_probe_dispose;
    G_OBJECT_CLASS(klass)->finalize = gtkx_lifetime_probe_finalize;
    G_OBJECT_CLASS(klass)->get_property = gtkx_lifetime_probe_get_property;
    G_OBJECT_CLASS(klass)->set_property = gtkx_lifetime_probe_set_property;
    klass->probe = gtkx_lifetime_probe_real_probe;
    properties[PROP_COUNT] = g_param_spec_int("count", NULL, NULL, G_MININT, G_MAXINT, 0, G_PARAM_READWRITE);
    g_object_class_install_properties(G_OBJECT_CLASS(klass), N_PROPERTIES, properties);
    disposing_signal =
        g_signal_new_class_handler("disposing", G_TYPE_FROM_CLASS(klass), G_SIGNAL_RUN_LAST,
                                   G_CALLBACK(gtkx_lifetime_probe_real_disposing), NULL, NULL, NULL, G_TYPE_NONE, 0);
    measuring_signal =
        g_signal_new_class_handler("measuring", G_TYPE_FROM_CLASS(klass), G_SIGNAL_RUN_LAST,
                                   G_CALLBACK(gtkx_lifetime_probe_real_measuring), NULL, NULL, NULL, G_TYPE_INT, 0);
    ending_signal = g_signal_new("ending", G_TYPE_FROM_CLASS(klass), G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL,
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

guint gtkx_lifetime_probe_create_and_drop(GType type)
{
    GtkxLifetimeProbe *self = g_object_new(type, NULL);
    guint id = self->id;

    g_object_unref(self);
    return id;
}

guint gtkx_lifetime_probe_id(GtkxLifetimeProbe *self)
{
    return self->id;
}

gsize gtkx_lifetime_probe_probe_offset(void)
{
    return G_STRUCT_OFFSET(GtkxLifetimeProbeClass, probe);
}

gsize gtkx_lifetime_probe_companion_offset(void)
{
    return G_STRUCT_OFFSET(GtkxLifetimeProbeClass, companion);
}

gsize gtkx_lifetime_probe_contents_offset(void)
{
    return G_STRUCT_OFFSET(GtkxLifetimeProbeClass, contents);
}

void gtkx_lifetime_probe_emit(GtkxLifetimeProbe *self)
{
    g_signal_emit(self, disposing_signal, 0);
}

void gtkx_lifetime_probe_set_emits_on_thread(GtkxLifetimeProbe *self)
{
    self->emits_on_thread = TRUE;
}

guint gtkx_lifetime_probe_disposals(guint id)
{
    return GPOINTER_TO_UINT(g_hash_table_lookup(disposals, GUINT_TO_POINTER(id)));
}

guint gtkx_lifetime_probe_defaults(guint id)
{
    return GPOINTER_TO_UINT(g_hash_table_lookup(defaults, GUINT_TO_POINTER(id)));
}

gint gtkx_lifetime_probe_disposed_measure(guint id)
{
    return GPOINTER_TO_INT(g_hash_table_lookup(measures, GUINT_TO_POINTER(id)));
}

gint gtkx_lifetime_probe_disposed_probe(guint id)
{
    return GPOINTER_TO_INT(g_hash_table_lookup(probes, GUINT_TO_POINTER(id)));
}

/* Gives up the reference the companion was returned with. */
GObject *gtkx_lifetime_probe_disposed_companion(guint id)
{
    gpointer companion = NULL;

    g_hash_table_steal_extended(companions, GUINT_TO_POINTER(id), NULL, &companion);
    return companion;
}

gint gtkx_lifetime_probe_disposed_contents_size(guint id)
{
    return GPOINTER_TO_INT(g_hash_table_lookup(contents_sizes, GUINT_TO_POINTER(id)));
}

gboolean gtkx_lifetime_probe_was_finalized(guint id)
{
    return g_hash_table_contains(finalized, GUINT_TO_POINTER(id));
}

void gtkx_lifetime_probe_bump(GtkxLifetimeProbe *self)
{
    self->count += 1;
    g_object_notify_by_pspec(G_OBJECT(self), properties[PROP_COUNT]);
}

gint gtkx_lifetime_probe_count(GtkxLifetimeProbe *self)
{
    return self->count;
}

void gtkx_lifetime_hold(GObject *object)
{
    if (held == NULL) {
        held = g_ptr_array_new_with_free_func(g_object_unref);
    }
    g_ptr_array_add(held, g_object_ref(object));
}

GObject *gtkx_lifetime_held(guint index)
{
    return g_ptr_array_index(held, index);
}

void gtkx_lifetime_held_emit(guint index)
{
    gtkx_lifetime_probe_emit(g_ptr_array_index(held, index));
}

void gtkx_lifetime_release(void)
{
    g_ptr_array_set_size(held, 0);
}

typedef GtkxLifetimeProbe GtkxKeptProbe;
typedef GtkxLifetimeProbeClass GtkxKeptProbeClass;

G_DEFINE_TYPE(GtkxKeptProbe, gtkx_kept_probe, gtkx_lifetime_probe_get_type())

static void gtkx_kept_probe_class_init(GtkxKeptProbeClass *klass)
{
    (void)klass;
    emptied = g_ptr_array_new();
}

static void gtkx_kept_probe_init(GtkxKeptProbe *self)
{
    (void)self;
}

GtkxKeptProbe *gtkx_kept_probe_new(void)
{
    return g_object_new(gtkx_kept_probe_get_type(), NULL);
}

void gtkx_kept_probe_set_source(GtkxKeptProbe *self, GObject *source)
{
    if (source == NULL) {
        g_ptr_array_add(emptied, self);
    }
}

guint gtkx_kept_probe_count_emptied(guint id)
{
    guint count = 0;

    for (guint i = 0; i < emptied->len; i++) {
        count += ((GtkxLifetimeProbe *)g_ptr_array_index(emptied, i))->id == id;
    }
    return count;
}

typedef GtkxLifetimeProbe GtkxClearedProbe;
typedef GtkxLifetimeProbeClass GtkxClearedProbeClass;

G_DEFINE_FINAL_TYPE(GtkxClearedProbe, gtkx_cleared_probe, gtkx_lifetime_probe_get_type())

static void gtkx_cleared_probe_class_init(GtkxClearedProbeClass *klass)
{
    klass->probe = gtkx_lifetime_probe_count;
}

static void gtkx_cleared_probe_init(GtkxClearedProbe *self)
{
    (void)self;
}

GtkxClearedProbe *gtkx_cleared_probe_new(void)
{
    return g_object_new(gtkx_cleared_probe_get_type(), NULL);
}

void gtkx_cleared_probe_clear(GtkxClearedProbe *self)
{
    self->count += 1;
}
