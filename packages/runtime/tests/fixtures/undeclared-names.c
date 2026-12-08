#include <glib-object.h>

#define GTKX_TYPE_UNDECLARED_PLAYER (gtkx_undeclared_player_get_type())
G_DECLARE_FINAL_TYPE(GtkxUndeclaredPlayer, gtkx_undeclared_player, GTKX, UNDECLARED_PLAYER, GObject)

struct _GtkxUndeclaredPlayer
{
    GObject parent_instance;
    gdouble volume;
    GObject *source;
    GStrv tags;
    GPtrArray *items;
    GHashTable *options;
};

enum
{
    PROP_VOLUME = 1,
    PROP_SOURCE,
    PROP_TAGS,
    PROP_ITEMS,
    PROP_OPTIONS,
    N_PROPERTIES
};

enum
{
    SOURCE_SETUP,
    COUNT_TAGS,
    N_SIGNALS
};

static GParamSpec *properties[N_PROPERTIES];
static guint signals[N_SIGNALS];

G_DEFINE_FINAL_TYPE(GtkxUndeclaredPlayer, gtkx_undeclared_player, G_TYPE_OBJECT)

static gint count_tags(GtkxUndeclaredPlayer *self, gint offset)
{
    return (self->tags == NULL ? 0 : (gint)g_strv_length(self->tags)) + offset;
}

static void get_property(GObject *object, guint id, GValue *value, GParamSpec *pspec)
{
    GtkxUndeclaredPlayer *self = GTKX_UNDECLARED_PLAYER(object);

    switch (id) {
    case PROP_VOLUME:
        g_value_set_double(value, self->volume);
        break;
    case PROP_SOURCE:
        g_value_set_object(value, self->source);
        break;
    case PROP_TAGS:
        g_value_set_boxed(value, self->tags);
        break;
    case PROP_ITEMS:
        g_value_set_boxed(value, self->items);
        break;
    case PROP_OPTIONS:
        g_value_set_boxed(value, self->options);
        break;
    default:
        G_OBJECT_WARN_INVALID_PROPERTY_ID(object, id, pspec);
    }
}

static void set_property(GObject *object, guint id, const GValue *value, GParamSpec *pspec)
{
    GtkxUndeclaredPlayer *self = GTKX_UNDECLARED_PLAYER(object);

    switch (id) {
    case PROP_VOLUME:
        self->volume = g_value_get_double(value);
        break;
    case PROP_TAGS:
        g_strfreev(self->tags);
        self->tags = g_value_dup_boxed(value);
        break;
    default:
        G_OBJECT_WARN_INVALID_PROPERTY_ID(object, id, pspec);
    }
}

static void finalize(GObject *object)
{
    GtkxUndeclaredPlayer *self = GTKX_UNDECLARED_PLAYER(object);

    g_clear_object(&self->source);
    g_strfreev(self->tags);
    g_ptr_array_unref(self->items);
    g_hash_table_unref(self->options);
    G_OBJECT_CLASS(gtkx_undeclared_player_parent_class)->finalize(object);
}

static void gtkx_undeclared_player_class_init(GtkxUndeclaredPlayerClass *klass)
{
    GObjectClass *object_class = G_OBJECT_CLASS(klass);

    object_class->get_property = get_property;
    object_class->set_property = set_property;
    object_class->finalize = finalize;

    properties[PROP_VOLUME] = g_param_spec_double("volume", NULL, NULL, 0, 10, 1, G_PARAM_READWRITE);
    properties[PROP_SOURCE] = g_param_spec_object("source", NULL, NULL, G_TYPE_OBJECT, G_PARAM_READABLE);
    properties[PROP_TAGS] = g_param_spec_boxed("tags", NULL, NULL, G_TYPE_STRV, G_PARAM_READWRITE);
    properties[PROP_ITEMS] = g_param_spec_boxed("items", NULL, NULL, G_TYPE_PTR_ARRAY, G_PARAM_READABLE);
    properties[PROP_OPTIONS] = g_param_spec_boxed("options", NULL, NULL, G_TYPE_HASH_TABLE, G_PARAM_READABLE);
    g_object_class_install_properties(object_class, N_PROPERTIES, properties);

    signals[SOURCE_SETUP] = g_signal_new("source-setup", G_TYPE_FROM_CLASS(klass), G_SIGNAL_RUN_LAST, 0, NULL, NULL,
                                         NULL, G_TYPE_NONE, 1, G_TYPE_OBJECT);
    signals[COUNT_TAGS] = g_signal_new_class_handler("count-tags", G_TYPE_FROM_CLASS(klass),
                                                     G_SIGNAL_RUN_LAST | G_SIGNAL_ACTION, G_CALLBACK(count_tags),
                                                     NULL, NULL, NULL, G_TYPE_INT, 1, G_TYPE_INT);
}

static void gtkx_undeclared_player_init(GtkxUndeclaredPlayer *self)
{
    self->volume = 1;
    self->items = g_ptr_array_new_with_free_func(g_object_unref);
    g_ptr_array_add(self->items, g_object_new(G_TYPE_OBJECT, NULL));
    g_ptr_array_add(self->items, g_object_new(G_TYPE_OBJECT, NULL));
    self->options = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, g_free);
    g_hash_table_insert(self->options, g_strdup("mode"), g_strdup("gapless"));
}

GObject *gtkx_undeclared_player_new(void)
{
    return g_object_new(GTKX_TYPE_UNDECLARED_PLAYER, NULL);
}

void gtkx_undeclared_player_play(GtkxUndeclaredPlayer *self)
{
    g_clear_object(&self->source);
    self->source = g_object_new(G_TYPE_OBJECT, NULL);
    g_object_notify_by_pspec(G_OBJECT(self), properties[PROP_SOURCE]);
    g_signal_emit(self, signals[SOURCE_SETUP], 0, self->source);
}
