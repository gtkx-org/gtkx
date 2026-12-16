#include <gio/gio.h>

#define N_VALUES 3

typedef struct
{
  GObject parent_instance;
  guint value;
} GtkxShapesItem;

typedef struct
{
  GObjectClass parent_class;
} GtkxShapesItemClass;

typedef struct
{
  gint ref_count;
  guint value;
} GtkxShapesCounted;

typedef struct
{
  guint value;
} GtkxShapesPlain;

typedef enum
{
  TRANSFER_NONE,
  TRANSFER_CONTAINER,
  TRANSFER_FULL,
} Transfer;

typedef struct
{
  gpointer (*create) (guint value);
  GDestroyNotify destroy;
  gsize inline_size;
} Family;

typedef struct
{
  gpointer data;
  GDestroyNotify destroy;
} Kept;

static guint live;
static GArray *kept;

G_DEFINE_TYPE (GtkxShapesItem, gtkx_shapes_item, G_TYPE_OBJECT)

static void
gtkx_shapes_item_finalize (GObject *object)
{
  live--;
  G_OBJECT_CLASS (gtkx_shapes_item_parent_class)->finalize (object);
}

static void
gtkx_shapes_item_class_init (GtkxShapesItemClass *klass)
{
  G_OBJECT_CLASS (klass)->finalize = gtkx_shapes_item_finalize;
}

static void
gtkx_shapes_item_init (GtkxShapesItem *self)
{
  (void) self;
  live++;
}

GtkxShapesItem *
gtkx_shapes_item_new (guint value)
{
  GtkxShapesItem *item = g_object_new (gtkx_shapes_item_get_type (), NULL);

  item->value = value;

  return item;
}

guint
gtkx_shapes_item_get_value (GtkxShapesItem *self)
{
  return self->value;
}

GtkxShapesCounted *
gtkx_shapes_counted_new (guint value)
{
  GtkxShapesCounted *counted = g_new (GtkxShapesCounted, 1);

  counted->ref_count = 1;
  counted->value = value;
  live++;

  return counted;
}

GtkxShapesCounted *
gtkx_shapes_counted_ref (GtkxShapesCounted *self)
{
  g_atomic_int_inc (&self->ref_count);

  return self;
}

void
gtkx_shapes_counted_unref (GtkxShapesCounted *self)
{
  if (g_atomic_int_dec_and_test (&self->ref_count))
    {
      live--;
      g_free (self);
    }
}

guint
gtkx_shapes_counted_get_value (GtkxShapesCounted *self)
{
  return self->value;
}

G_DEFINE_BOXED_TYPE (GtkxShapesCounted, gtkx_shapes_counted, gtkx_shapes_counted_ref, gtkx_shapes_counted_unref)

static GtkxShapesPlain *
plain_new (guint value)
{
  GtkxShapesPlain *plain = g_new (GtkxShapesPlain, 1);

  plain->value = value;

  return plain;
}

static GtkxShapesPlain *
plain_copy (const GtkxShapesPlain *plain)
{
  return g_memdup2 (plain, sizeof (GtkxShapesPlain));
}

G_DEFINE_BOXED_TYPE (GtkxShapesPlain, gtkx_shapes_plain, plain_copy, g_free)

guint
gtkx_shapes_plain_get_value (const GtkxShapesPlain *self)
{
  return self->value;
}

static void
release_variant_data (gpointer data)
{
  live--;
  g_free (data);
}

static GVariant *
variant_new (guint value)
{
  guint32 *data = g_new (guint32, 1);
  GBytes *bytes;
  GVariant *variant;

  *data = value;
  live++;
  bytes = g_bytes_new_with_free_func (data, sizeof (guint32), release_variant_data, data);
  variant = g_variant_ref_sink (g_variant_new_from_bytes (G_VARIANT_TYPE_UINT32, bytes, TRUE));
  g_bytes_unref (bytes);

  return variant;
}

static const Family items = { (gpointer (*) (guint)) gtkx_shapes_item_new, g_object_unref, 0 };
static const Family counted = { (gpointer (*) (guint)) gtkx_shapes_counted_new,
                                (GDestroyNotify) gtkx_shapes_counted_unref, 0 };
static const Family plains = { (gpointer (*) (guint)) plain_new, g_free, sizeof (GtkxShapesPlain) };

static void
release_kept (gpointer entry)
{
  Kept *kept_entry = entry;

  kept_entry->destroy (kept_entry->data);
}

static gpointer
keep (gpointer data, GDestroyNotify destroy)
{
  Kept entry = { data, destroy };

  if (kept == NULL)
    {
      kept = g_array_new (FALSE, FALSE, sizeof (Kept));
      g_array_set_clear_func (kept, release_kept);
    }

  g_array_append_val (kept, entry);

  return data;
}

guint
gtkx_shapes_live (void)
{
  return live;
}

void
gtkx_shapes_release (void)
{
  g_clear_pointer (&kept, g_array_unref);
}

static gpointer
new_element (const Family *family, guint value, Transfer transfer)
{
  gpointer element = family->create (value);

  return transfer == TRANSFER_FULL ? element : keep (element, family->destroy);
}

static GList *
new_list (const Family *family, Transfer transfer)
{
  GList *list = NULL;

  for (guint value = N_VALUES; value > 0; value--)
    list = g_list_prepend (list, new_element (family, value, transfer));

  return transfer == TRANSFER_NONE ? keep (list, (GDestroyNotify) g_list_free) : list;
}

static GSList *
new_slist (const Family *family, Transfer transfer)
{
  GSList *list = NULL;

  for (guint value = N_VALUES; value > 0; value--)
    list = g_slist_prepend (list, new_element (family, value, transfer));

  return transfer == TRANSFER_NONE ? keep (list, (GDestroyNotify) g_slist_free) : list;
}

static GPtrArray *
new_ptr_array (const Family *family, Transfer transfer)
{
  GPtrArray *array = g_ptr_array_new ();

  for (guint value = 1; value <= N_VALUES; value++)
    g_ptr_array_add (array, new_element (family, value, transfer));

  return transfer == TRANSFER_NONE ? keep (array, (GDestroyNotify) g_ptr_array_unref) : array;
}

static GArray *
new_array (const Family *family, Transfer transfer)
{
  GArray *array = g_array_new (FALSE, FALSE, family->inline_size == 0 ? sizeof (gpointer) : family->inline_size);

  for (guint value = 1; value <= N_VALUES; value++)
    {
      gpointer element = family->create (value);

      if (family->inline_size == 0)
        {
          if (transfer != TRANSFER_FULL)
            keep (element, family->destroy);
          g_array_append_val (array, element);
        }
      else
        {
          g_array_append_vals (array, element, 1);
          family->destroy (element);
        }
    }

  return transfer == TRANSFER_NONE ? keep (array, (GDestroyNotify) g_array_unref) : array;
}

GList *
gtkx_shapes_return_list_item_none (void)
{
  return new_list (&items, TRANSFER_NONE);
}

GList *
gtkx_shapes_return_list_item_container (void)
{
  return new_list (&items, TRANSFER_CONTAINER);
}

GList *
gtkx_shapes_return_list_item_full (void)
{
  return new_list (&items, TRANSFER_FULL);
}

GList *
gtkx_shapes_return_list_counted_none (void)
{
  return new_list (&counted, TRANSFER_NONE);
}

GList *
gtkx_shapes_return_list_counted_container (void)
{
  return new_list (&counted, TRANSFER_CONTAINER);
}

GList *
gtkx_shapes_return_list_counted_full (void)
{
  return new_list (&counted, TRANSFER_FULL);
}

GList *
gtkx_shapes_return_list_plain_none (void)
{
  return new_list (&plains, TRANSFER_NONE);
}

GList *
gtkx_shapes_return_list_plain_container (void)
{
  return new_list (&plains, TRANSFER_CONTAINER);
}

GList *
gtkx_shapes_return_list_plain_full (void)
{
  return new_list (&plains, TRANSFER_FULL);
}

GSList *
gtkx_shapes_return_slist_item_none (void)
{
  return new_slist (&items, TRANSFER_NONE);
}

GSList *
gtkx_shapes_return_slist_item_container (void)
{
  return new_slist (&items, TRANSFER_CONTAINER);
}

GSList *
gtkx_shapes_return_slist_item_full (void)
{
  return new_slist (&items, TRANSFER_FULL);
}

GSList *
gtkx_shapes_return_slist_counted_none (void)
{
  return new_slist (&counted, TRANSFER_NONE);
}

GSList *
gtkx_shapes_return_slist_counted_container (void)
{
  return new_slist (&counted, TRANSFER_CONTAINER);
}

GSList *
gtkx_shapes_return_slist_counted_full (void)
{
  return new_slist (&counted, TRANSFER_FULL);
}

GSList *
gtkx_shapes_return_slist_plain_none (void)
{
  return new_slist (&plains, TRANSFER_NONE);
}

GSList *
gtkx_shapes_return_slist_plain_container (void)
{
  return new_slist (&plains, TRANSFER_CONTAINER);
}

GSList *
gtkx_shapes_return_slist_plain_full (void)
{
  return new_slist (&plains, TRANSFER_FULL);
}

GPtrArray *
gtkx_shapes_return_ptr_array_item_none (void)
{
  return new_ptr_array (&items, TRANSFER_NONE);
}

GPtrArray *
gtkx_shapes_return_ptr_array_item_container (void)
{
  return new_ptr_array (&items, TRANSFER_CONTAINER);
}

GPtrArray *
gtkx_shapes_return_ptr_array_item_full (void)
{
  return new_ptr_array (&items, TRANSFER_FULL);
}

GPtrArray *
gtkx_shapes_return_ptr_array_counted_none (void)
{
  return new_ptr_array (&counted, TRANSFER_NONE);
}

GPtrArray *
gtkx_shapes_return_ptr_array_counted_container (void)
{
  return new_ptr_array (&counted, TRANSFER_CONTAINER);
}

GPtrArray *
gtkx_shapes_return_ptr_array_counted_full (void)
{
  return new_ptr_array (&counted, TRANSFER_FULL);
}

GPtrArray *
gtkx_shapes_return_ptr_array_plain_none (void)
{
  return new_ptr_array (&plains, TRANSFER_NONE);
}

GPtrArray *
gtkx_shapes_return_ptr_array_plain_container (void)
{
  return new_ptr_array (&plains, TRANSFER_CONTAINER);
}

GPtrArray *
gtkx_shapes_return_ptr_array_plain_full (void)
{
  return new_ptr_array (&plains, TRANSFER_FULL);
}

GArray *
gtkx_shapes_return_array_item_none (void)
{
  return new_array (&items, TRANSFER_NONE);
}

GArray *
gtkx_shapes_return_array_item_container (void)
{
  return new_array (&items, TRANSFER_CONTAINER);
}

GArray *
gtkx_shapes_return_array_item_full (void)
{
  return new_array (&items, TRANSFER_FULL);
}

GArray *
gtkx_shapes_return_array_counted_none (void)
{
  return new_array (&counted, TRANSFER_NONE);
}

GArray *
gtkx_shapes_return_array_counted_container (void)
{
  return new_array (&counted, TRANSFER_CONTAINER);
}

GArray *
gtkx_shapes_return_array_counted_full (void)
{
  return new_array (&counted, TRANSFER_FULL);
}

GArray *
gtkx_shapes_return_array_plain_none (void)
{
  return new_array (&plains, TRANSFER_NONE);
}

GArray *
gtkx_shapes_return_array_plain_container (void)
{
  return new_array (&plains, TRANSFER_CONTAINER);
}

GArray *
gtkx_shapes_return_array_plain_full (void)
{
  return new_array (&plains, TRANSFER_FULL);
}

void
gtkx_shapes_out_variant (guint value, GVariant **variant)
{
  *variant = variant_new (value);
}

void
gtkx_shapes_out_counted (guint value, GtkxShapesCounted **counted)
{
  *counted = gtkx_shapes_counted_new (value);
}

void
gtkx_shapes_out_item (guint value, GtkxShapesItem **item)
{
  *item = new_element (&items, value, TRANSFER_NONE);
}

void
gtkx_shapes_double_plain (GtkxShapesPlain *plain)
{
  plain->value *= 2;
}

void
gtkx_shapes_replace_counted (GtkxShapesCounted **counted)
{
  GtkxShapesCounted *next = gtkx_shapes_counted_new ((*counted)->value + 1);

  gtkx_shapes_counted_unref (*counted);
  *counted = next;
}

static void
free_item_list (gpointer list)
{
  g_list_free_full (list, g_object_unref);
}

void
gtkx_shapes_item_list_async (GCancellable *cancellable, GAsyncReadyCallback callback, gpointer user_data)
{
  GTask *task = g_task_new (NULL, cancellable, callback, user_data);

  g_task_return_pointer (task, new_list (&items, TRANSFER_FULL), free_item_list);
  g_object_unref (task);
}

GList *
gtkx_shapes_item_list_finish (GAsyncResult *result, GError **error)
{
  return g_task_propagate_pointer (G_TASK (result), error);
}

void
gtkx_shapes_variant_async (guint value, GCancellable *cancellable, GAsyncReadyCallback callback, gpointer user_data)
{
  GTask *task = g_task_new (NULL, cancellable, callback, user_data);

  g_task_return_pointer (task, variant_new (value), (GDestroyNotify) g_variant_unref);
  g_object_unref (task);
}

GVariant *
gtkx_shapes_variant_finish (GAsyncResult *result, GError **error)
{
  return g_task_propagate_pointer (G_TASK (result), error);
}

void
gtkx_shapes_counted_async (guint value, GCancellable *cancellable, GAsyncReadyCallback callback, gpointer user_data)
{
  GTask *task = g_task_new (NULL, cancellable, callback, user_data);

  g_task_return_pointer (task, gtkx_shapes_counted_new (value), (GDestroyNotify) gtkx_shapes_counted_unref);
  g_object_unref (task);
}

GtkxShapesCounted *
gtkx_shapes_counted_finish (GAsyncResult *result, GError **error)
{
  return g_task_propagate_pointer (G_TASK (result), error);
}

void
gtkx_shapes_label_async (guint value, GCancellable *cancellable, GAsyncReadyCallback callback, gpointer user_data)
{
  GTask *task = g_task_new (NULL, cancellable, callback, user_data);

  g_task_return_pointer (task, g_strdup_printf ("label %u", value), g_free);
  g_object_unref (task);
}

gboolean
gtkx_shapes_label_finish (GAsyncResult *result, gchar **label, GError **error)
{
  *label = g_task_propagate_pointer (G_TASK (result), error);

  return *label != NULL;
}

void
gtkx_shapes_item_async (guint value, GCancellable *cancellable, GAsyncReadyCallback callback, gpointer user_data)
{
  GTask *task = g_task_new (NULL, cancellable, callback, user_data);

  g_task_return_pointer (task, gtkx_shapes_item_new (value), g_object_unref);
  g_object_unref (task);
}

gboolean
gtkx_shapes_item_finish (GAsyncResult *result, GtkxShapesItem **item, GError **error)
{
  *item = g_task_propagate_pointer (G_TASK (result), error);

  return *item != NULL;
}

guint
gtkx_shapes_sum_item_list (GList *list)
{
  guint sum = 0;

  for (GList *link = list; link != NULL; link = link->next)
    sum += gtkx_shapes_item_get_value (link->data);

  return sum;
}

guint
gtkx_shapes_sum_item_array (GtkxShapesItem **array, gsize length)
{
  guint sum = 0;

  for (gsize index = 0; index < length; index++)
    sum += gtkx_shapes_item_get_value (array[index]);

  return sum;
}

guint
gtkx_shapes_sum_item_ptr_array (GPtrArray *array)
{
  guint sum = 0;

  for (guint index = 0; index < array->len; index++)
    sum += gtkx_shapes_item_get_value (g_ptr_array_index (array, index));

  return sum;
}

guint
gtkx_shapes_take_value (GValue *value)
{
  guint item_value = gtkx_shapes_item_get_value (g_value_get_object (value));

  g_boxed_free (G_TYPE_VALUE, value);

  return item_value;
}

guint
gtkx_shapes_take_bytes (guint8 *bytes, gsize length)
{
  guint sum = 0;

  for (gsize index = 0; index < length; index++)
    sum += bytes[index];
  g_free (bytes);

  return sum;
}

typedef struct
{
  GTypeInstance parent_instance;
  gint ref_count;
  guint value;
} GtkxShapesToken;

typedef struct
{
  GTypeClass parent_class;
} GtkxShapesTokenClass;

typedef struct
{
  guint value;
} GtkxShapesRecord;

typedef struct _GtkxShapesProvider GtkxShapesProvider;

typedef struct
{
  GTypeInterface g_iface;

  GtkxShapesCounted *(*counted_full) (GtkxShapesProvider *self);
  GtkxShapesCounted *(*counted_none) (GtkxShapesProvider *self);
  GtkxShapesPlain *(*plain_full) (GtkxShapesProvider *self);
  GtkxShapesPlain *(*plain_none) (GtkxShapesProvider *self);
  GVariant *(*variant_full) (GtkxShapesProvider *self);
  GVariant *(*variant_none) (GtkxShapesProvider *self);
  GList *(*list_item_none) (GtkxShapesProvider *self);
  GList *(*list_item_full) (GtkxShapesProvider *self);
  GList *(*list_item_container) (GtkxShapesProvider *self);
  GList *(*list_plain_full) (GtkxShapesProvider *self);
  GList *(*list_variant_full) (GtkxShapesProvider *self);
  GSList *(*slist_plain_full) (GtkxShapesProvider *self);
  GSList *(*slist_label_full) (GtkxShapesProvider *self);
  GPtrArray *(*ptr_array_item_full) (GtkxShapesProvider *self);
  GPtrArray *(*ptr_array_plain_full) (GtkxShapesProvider *self);
  GPtrArray *(*ptr_array_label_full) (GtkxShapesProvider *self);
  GtkxShapesPlain **(*plains_full) (GtkxShapesProvider *self);
  gchar **(*strv_full) (GtkxShapesProvider *self);
  const guint *(*values_none) (GtkxShapesProvider *self, gsize *length);
  guint *(*values_full) (GtkxShapesProvider *self, gsize *length);
  GtkxShapesRecord *(*record_none) (GtkxShapesProvider *self);
  GClosure *(*closure_full) (GtkxShapesProvider *self);
  GParamSpec *(*param_none) (GtkxShapesProvider *self);
  GValue *(*value_full) (GtkxShapesProvider *self);
  void (*out_label_full) (GtkxShapesProvider *self, gchar **label);
  void (*out_label_none) (GtkxShapesProvider *self, const gchar **label);
  void (*out_counted_full) (GtkxShapesProvider *self, GtkxShapesCounted **counted);
  void (*out_variant_full) (GtkxShapesProvider *self, GVariant **variant);
  void (*out_param_full) (GtkxShapesProvider *self, GParamSpec **param);
  void (*out_strv_full) (GtkxShapesProvider *self, gchar ***strv);
  void (*out_variant_table_full) (GtkxShapesProvider *self, GHashTable **table);
  void (*out_item_table_full) (GtkxShapesProvider *self, GHashTable **table);
  void (*out_items_container) (GtkxShapesProvider *self, GtkxShapesItem ***items, gsize *length);
  void (*out_records_container) (GtkxShapesProvider *self, GtkxShapesRecord **records, gsize *length);
  void (*fill_plain) (GtkxShapesProvider *self, GtkxShapesPlain *plain);
  void (*fill_record) (GtkxShapesProvider *self, GtkxShapesRecord *record);
} GtkxShapesProviderInterface;

typedef GtkxShapesPlain *(*GtkxShapesPlainFunc) (gpointer user_data);
typedef const gchar *(*GtkxShapesLabelFunc) (gpointer user_data);
typedef GtkxShapesToken *(*GtkxShapesTokenFunc) (gpointer user_data);
typedef GVariant *(*GtkxShapesVariantFunc) (gpointer user_data);
typedef gboolean (*GtkxShapesCheckFunc) (GError **error, gpointer user_data);

typedef struct
{
  GObject parent_instance;
} GtkxShapesEmitter;

typedef struct
{
  GObjectClass parent_class;
} GtkxShapesEmitterClass;

enum
{
  SIGNAL_OUT_VALUE,
  SIGNAL_FILL_PLAIN,
  SIGNAL_MAKE_COUNTED,
  N_SIGNALS,
};

static guint emitter_signals[N_SIGNALS];

GType
gtkx_shapes_token_get_type (void)
{
  static gsize type;

  if (g_once_init_enter (&type))
    {
      static const GTypeInfo info = {
        .class_size = sizeof (GtkxShapesTokenClass),
        .instance_size = sizeof (GtkxShapesToken),
      };
      static const GTypeFundamentalInfo fundamental = { G_TYPE_FLAG_CLASSED | G_TYPE_FLAG_INSTANTIATABLE };

      g_once_init_leave (&type, g_type_register_fundamental (g_type_fundamental_next (),
                                                             g_intern_static_string ("GtkxShapesToken"), &info,
                                                             &fundamental, 0));
    }

  return type;
}

GtkxShapesToken *
gtkx_shapes_token_new (guint value)
{
  GtkxShapesToken *token = (GtkxShapesToken *) g_type_create_instance (gtkx_shapes_token_get_type ());

  token->ref_count = 1;
  token->value = value;
  live++;

  return token;
}

GtkxShapesToken *
gtkx_shapes_token_ref (GtkxShapesToken *self)
{
  g_atomic_int_inc (&self->ref_count);

  return self;
}

void
gtkx_shapes_token_unref (GtkxShapesToken *self)
{
  if (g_atomic_int_dec_and_test (&self->ref_count))
    {
      live--;
      g_type_free_instance ((GTypeInstance *) self);
    }
}

guint
gtkx_shapes_token_get_value (GtkxShapesToken *self)
{
  return self->value;
}

GVariant *
gtkx_shapes_new_variant (guint value)
{
  return variant_new (value);
}

static void
release_param (gpointer data)
{
  (void) data;
  live--;
}

GParamSpec *
gtkx_shapes_new_param (guint value)
{
  GParamSpec *param = g_param_spec_uint ("value", NULL, NULL, 0, G_MAXUINT, value, G_PARAM_READWRITE);

  live++;
  g_param_spec_set_qdata_full (param, g_quark_from_static_string ("gtkx-shapes-live"), param, release_param);

  return param;
}

G_DEFINE_INTERFACE (GtkxShapesProvider, gtkx_shapes_provider, G_TYPE_OBJECT)

static void
gtkx_shapes_provider_default_init (GtkxShapesProviderInterface *iface)
{
  (void) iface;
}

static GtkxShapesProviderInterface *
provider_iface (GtkxShapesProvider *provider)
{
  return G_TYPE_INSTANCE_GET_INTERFACE (provider, gtkx_shapes_provider_get_type (), GtkxShapesProviderInterface);
}

static void
free_plain (gpointer plain)
{
  g_boxed_free (gtkx_shapes_plain_get_type (), plain);
}

static guint
sum_values (const guint *values, gsize length)
{
  guint sum = 0;

  for (gsize index = 0; index < length; index++)
    sum += values[index];

  return sum;
}

static guint
sum_strv (gchar **strv)
{
  guint sum = 0;

  for (gchar **cursor = strv; *cursor != NULL; cursor++)
    sum += g_ascii_strtoull (*cursor, NULL, 10);

  return sum;
}

guint
gtkx_shapes_use_counted_full (GtkxShapesProvider *provider)
{
  GtkxShapesCounted *counted = provider_iface (provider)->counted_full (provider);
  guint value = counted->value;

  gtkx_shapes_counted_unref (counted);

  return value;
}

guint
gtkx_shapes_use_counted_none (GtkxShapesProvider *provider)
{
  return provider_iface (provider)->counted_none (provider)->value;
}

guint
gtkx_shapes_use_plain_full (GtkxShapesProvider *provider)
{
  GtkxShapesPlain *plain = provider_iface (provider)->plain_full (provider);
  guint value = plain->value;

  free_plain (plain);

  return value;
}

guint
gtkx_shapes_use_plain_none (GtkxShapesProvider *provider)
{
  return provider_iface (provider)->plain_none (provider)->value;
}

guint
gtkx_shapes_use_variant_full (GtkxShapesProvider *provider)
{
  GVariant *variant = provider_iface (provider)->variant_full (provider);
  guint value = g_variant_get_uint32 (variant);

  g_variant_unref (variant);

  return value;
}

guint
gtkx_shapes_use_variant_none (GtkxShapesProvider *provider)
{
  return g_variant_get_uint32 (provider_iface (provider)->variant_none (provider));
}

guint
gtkx_shapes_use_list_item_none (GtkxShapesProvider *provider)
{
  return gtkx_shapes_sum_item_list (provider_iface (provider)->list_item_none (provider));
}

guint
gtkx_shapes_use_list_item_full (GtkxShapesProvider *provider)
{
  GList *list = provider_iface (provider)->list_item_full (provider);
  guint sum = gtkx_shapes_sum_item_list (list);

  g_list_free_full (list, g_object_unref);

  return sum;
}

guint
gtkx_shapes_use_list_item_container (GtkxShapesProvider *provider)
{
  GList *list = provider_iface (provider)->list_item_container (provider);
  guint sum = gtkx_shapes_sum_item_list (list);

  g_list_free (list);

  return sum;
}

guint
gtkx_shapes_use_list_plain_full (GtkxShapesProvider *provider)
{
  GList *list = provider_iface (provider)->list_plain_full (provider);
  guint sum = 0;

  for (GList *link = list; link != NULL; link = link->next)
    sum += gtkx_shapes_plain_get_value (link->data);
  g_list_free_full (list, free_plain);

  return sum;
}

guint
gtkx_shapes_use_list_variant_full (GtkxShapesProvider *provider)
{
  GList *list = provider_iface (provider)->list_variant_full (provider);
  guint sum = 0;

  for (GList *link = list; link != NULL; link = link->next)
    sum += g_variant_get_uint32 (link->data);
  g_list_free_full (list, (GDestroyNotify) g_variant_unref);

  return sum;
}

guint
gtkx_shapes_use_slist_plain_full (GtkxShapesProvider *provider)
{
  GSList *list = provider_iface (provider)->slist_plain_full (provider);
  guint sum = 0;

  for (GSList *link = list; link != NULL; link = link->next)
    sum += gtkx_shapes_plain_get_value (link->data);
  g_slist_free_full (list, free_plain);

  return sum;
}

guint
gtkx_shapes_use_slist_label_full (GtkxShapesProvider *provider)
{
  GSList *list = provider_iface (provider)->slist_label_full (provider);
  guint sum = 0;

  for (GSList *link = list; link != NULL; link = link->next)
    sum += g_ascii_strtoull (link->data, NULL, 10);
  g_slist_free_full (list, g_free);

  return sum;
}

guint
gtkx_shapes_use_ptr_array_item_full (GtkxShapesProvider *provider)
{
  GPtrArray *array = provider_iface (provider)->ptr_array_item_full (provider);
  guint sum = gtkx_shapes_sum_item_ptr_array (array);

  g_ptr_array_unref (array);

  return sum;
}

guint
gtkx_shapes_use_ptr_array_plain_full (GtkxShapesProvider *provider)
{
  GPtrArray *array = provider_iface (provider)->ptr_array_plain_full (provider);
  guint sum = 0;

  for (guint index = 0; index < array->len; index++)
    sum += gtkx_shapes_plain_get_value (g_ptr_array_index (array, index));
  g_ptr_array_unref (array);

  return sum;
}

guint
gtkx_shapes_use_ptr_array_label_full (GtkxShapesProvider *provider)
{
  GPtrArray *array = provider_iface (provider)->ptr_array_label_full (provider);
  guint sum = 0;

  for (guint index = 0; index < array->len; index++)
    sum += g_ascii_strtoull (g_ptr_array_index (array, index), NULL, 10);
  g_ptr_array_unref (array);

  return sum;
}

guint
gtkx_shapes_use_plains_full (GtkxShapesProvider *provider)
{
  GtkxShapesPlain **plains = provider_iface (provider)->plains_full (provider);
  guint sum = 0;

  for (GtkxShapesPlain **cursor = plains; *cursor != NULL; cursor++)
    {
      sum += (*cursor)->value;
      free_plain (*cursor);
    }
  g_free (plains);

  return sum;
}

guint
gtkx_shapes_use_strv_full (GtkxShapesProvider *provider)
{
  gchar **strv = provider_iface (provider)->strv_full (provider);
  guint sum = sum_strv (strv);

  g_strfreev (strv);

  return sum;
}

guint
gtkx_shapes_use_values_none (GtkxShapesProvider *provider)
{
  gsize length = 0;
  const guint *values = provider_iface (provider)->values_none (provider, &length);

  return sum_values (values, length);
}

guint
gtkx_shapes_use_values_full (GtkxShapesProvider *provider)
{
  gsize length = 0;
  guint *values = provider_iface (provider)->values_full (provider, &length);
  guint sum = sum_values (values, length);

  g_free (values);

  return sum;
}

guint
gtkx_shapes_use_record_none (GtkxShapesProvider *provider)
{
  return provider_iface (provider)->record_none (provider)->value;
}

static void
release_closure (gpointer data, GClosure *closure)
{
  (void) data;
  (void) closure;
  live--;
}

guint
gtkx_shapes_use_closure_full (GtkxShapesProvider *provider)
{
  GClosure *closure = provider_iface (provider)->closure_full (provider);
  GValue result = G_VALUE_INIT;
  guint value;

  live++;
  g_closure_add_finalize_notifier (closure, NULL, release_closure);
  g_closure_ref (closure);
  g_closure_sink (closure);
  g_value_init (&result, G_TYPE_UINT);
  g_closure_invoke (closure, &result, 0, NULL, NULL);
  value = g_value_get_uint (&result);
  g_value_unset (&result);
  g_closure_unref (closure);

  return value;
}

guint
gtkx_shapes_use_param_none (GtkxShapesProvider *provider)
{
  return G_PARAM_SPEC_UINT (provider_iface (provider)->param_none (provider))->default_value;
}

guint
gtkx_shapes_use_value_full (GtkxShapesProvider *provider)
{
  return gtkx_shapes_take_value (provider_iface (provider)->value_full (provider));
}

guint
gtkx_shapes_use_out_label_full (GtkxShapesProvider *provider)
{
  gchar *label = NULL;
  guint value;

  provider_iface (provider)->out_label_full (provider, &label);
  value = g_ascii_strtoull (label, NULL, 10);
  g_free (label);

  return value;
}

guint
gtkx_shapes_use_out_label_none (GtkxShapesProvider *provider)
{
  const gchar *label = NULL;

  provider_iface (provider)->out_label_none (provider, &label);

  return g_ascii_strtoull (label, NULL, 10);
}

guint
gtkx_shapes_use_out_counted_full (GtkxShapesProvider *provider)
{
  GtkxShapesCounted *counted = NULL;
  guint value;

  provider_iface (provider)->out_counted_full (provider, &counted);
  value = counted->value;
  gtkx_shapes_counted_unref (counted);

  return value;
}

guint
gtkx_shapes_use_out_variant_full (GtkxShapesProvider *provider)
{
  GVariant *variant = NULL;
  guint value;

  provider_iface (provider)->out_variant_full (provider, &variant);
  value = g_variant_get_uint32 (variant);
  g_variant_unref (variant);

  return value;
}

guint
gtkx_shapes_use_out_param_full (GtkxShapesProvider *provider)
{
  GParamSpec *param = NULL;
  guint value;

  provider_iface (provider)->out_param_full (provider, &param);
  value = G_PARAM_SPEC_UINT (param)->default_value;
  g_param_spec_unref (param);

  return value;
}

guint
gtkx_shapes_use_out_strv_full (GtkxShapesProvider *provider)
{
  gchar **strv = NULL;
  guint sum;

  provider_iface (provider)->out_strv_full (provider, &strv);
  sum = sum_strv (strv);
  g_strfreev (strv);

  return sum;
}

guint
gtkx_shapes_use_out_variant_table_full (GtkxShapesProvider *provider)
{
  GHashTable *table = NULL;
  GHashTableIter iter;
  gpointer key;
  gpointer value;
  guint sum = 0;

  provider_iface (provider)->out_variant_table_full (provider, &table);
  g_hash_table_iter_init (&iter, table);
  while (g_hash_table_iter_next (&iter, &key, &value))
    sum += g_ascii_strtoull (key, NULL, 10) + g_variant_get_uint32 (value);
  g_hash_table_unref (table);

  return sum;
}

guint
gtkx_shapes_use_out_item_table_full (GtkxShapesProvider *provider)
{
  GHashTable *table = NULL;
  GHashTableIter iter;
  gpointer key;
  gpointer value;
  guint sum = 0;

  provider_iface (provider)->out_item_table_full (provider, &table);
  g_hash_table_iter_init (&iter, table);
  while (g_hash_table_iter_next (&iter, &key, &value))
    sum += g_ascii_strtoull (key, NULL, 10) + gtkx_shapes_item_get_value (value);
  g_hash_table_unref (table);

  return sum;
}

guint
gtkx_shapes_use_out_items_container (GtkxShapesProvider *provider)
{
  GtkxShapesItem **array = NULL;
  gsize length = 0;
  guint sum;

  provider_iface (provider)->out_items_container (provider, &array, &length);
  sum = gtkx_shapes_sum_item_array (array, length);
  g_free (array);

  return sum;
}

guint
gtkx_shapes_use_out_records_container (GtkxShapesProvider *provider)
{
  GtkxShapesRecord *records = NULL;
  gsize length = 0;
  guint sum = 0;

  provider_iface (provider)->out_records_container (provider, &records, &length);
  for (gsize index = 0; index < length; index++)
    sum += records[index].value;
  g_free (records);

  return sum;
}

guint
gtkx_shapes_use_fill_plain (GtkxShapesProvider *provider)
{
  GtkxShapesPlain plain = { 0 };

  provider_iface (provider)->fill_plain (provider, &plain);

  return plain.value;
}

guint
gtkx_shapes_use_fill_record (GtkxShapesProvider *provider)
{
  GtkxShapesRecord record = { 0 };

  provider_iface (provider)->fill_record (provider, &record);

  return record.value;
}

guint
gtkx_shapes_call_plain_func (GtkxShapesPlainFunc func, gpointer user_data)
{
  GtkxShapesPlain *plain = func (user_data);
  guint value = plain->value;

  free_plain (plain);

  return value;
}

guint
gtkx_shapes_call_label_func (GtkxShapesLabelFunc func, gpointer user_data)
{
  return g_ascii_strtoull (func (user_data), NULL, 10);
}

guint
gtkx_shapes_call_token_func (GtkxShapesTokenFunc func, gpointer user_data)
{
  GtkxShapesToken *token = func (user_data);
  guint value = token->value;

  gtkx_shapes_token_unref (token);

  return value;
}

guint
gtkx_shapes_call_variant_func (GtkxShapesVariantFunc func, gpointer user_data)
{
  GVariant *variant = func (user_data);
  guint value = g_variant_get_uint32 (variant);

  g_variant_unref (variant);

  return value;
}

GError *
gtkx_shapes_new_error (guint code)
{
  return g_error_new_literal (g_quark_from_static_string ("gtkx-shapes"), code, "refused");
}

guint
gtkx_shapes_call_check_func (GtkxShapesCheckFunc func, gpointer user_data)
{
  GError *error = NULL;
  guint code;

  if (func (&error, user_data))
    return 0;

  code = error->code;
  g_error_free (error);

  return code;
}

G_DEFINE_TYPE (GtkxShapesEmitter, gtkx_shapes_emitter, G_TYPE_OBJECT)

static void
gtkx_shapes_emitter_class_init (GtkxShapesEmitterClass *klass)
{
  GType type = G_TYPE_FROM_CLASS (klass);

  emitter_signals[SIGNAL_OUT_VALUE] = g_signal_new ("out-value", type, G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL,
                                                    G_TYPE_NONE, 1, G_TYPE_POINTER);
  emitter_signals[SIGNAL_FILL_PLAIN] = g_signal_new ("fill-plain", type, G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL,
                                                     G_TYPE_NONE, 1,
                                                     gtkx_shapes_plain_get_type () | G_SIGNAL_TYPE_STATIC_SCOPE);
  emitter_signals[SIGNAL_MAKE_COUNTED] = g_signal_new ("make-counted", type, G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL,
                                                       gtkx_shapes_counted_get_type (), 1, G_TYPE_UINT);
}

static void
gtkx_shapes_emitter_init (GtkxShapesEmitter *self)
{
  (void) self;
}

GtkxShapesEmitter *
gtkx_shapes_emitter_new (void)
{
  return g_object_new (gtkx_shapes_emitter_get_type (), NULL);
}

guint
gtkx_shapes_emit_out_value (GtkxShapesEmitter *emitter)
{
  guint value = 0;

  g_signal_emit (emitter, emitter_signals[SIGNAL_OUT_VALUE], 0, &value);

  return value;
}

guint
gtkx_shapes_emit_fill_plain (GtkxShapesEmitter *emitter)
{
  GtkxShapesPlain plain = { 0 };

  g_signal_emit (emitter, emitter_signals[SIGNAL_FILL_PLAIN], 0, &plain);

  return plain.value;
}

guint
gtkx_shapes_emit_make_counted (GtkxShapesEmitter *emitter, guint value)
{
  GtkxShapesCounted *counted = NULL;
  guint result;

  g_signal_emit (emitter, emitter_signals[SIGNAL_MAKE_COUNTED], 0, value, &counted);
  result = counted->value;
  gtkx_shapes_counted_unref (counted);

  return result;
}
