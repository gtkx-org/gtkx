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
floating_variant_new (guint value)
{
  guint32 *data = g_new (guint32, 1);
  GBytes *bytes;
  GVariant *variant;

  *data = value;
  live++;
  bytes = g_bytes_new_with_free_func (data, sizeof (guint32), release_variant_data, data);
  variant = g_variant_new_from_bytes (G_VARIANT_TYPE_UINT32, bytes, TRUE);
  g_bytes_unref (bytes);

  return variant;
}

static GVariant *
variant_new (guint value)
{
  return g_variant_ref_sink (floating_variant_new (value));
}

static gpointer
name_new (guint value)
{
  return g_strdup_printf ("%u", value);
}

static const Family items = { (gpointer (*) (guint)) gtkx_shapes_item_new, g_object_unref, 0 };
static const Family counted = { (gpointer (*) (guint)) gtkx_shapes_counted_new,
                                (GDestroyNotify) gtkx_shapes_counted_unref, 0 };
static const Family plains = { (gpointer (*) (guint)) plain_new, g_free, sizeof (GtkxShapesPlain) };
static const Family names = { name_new, g_free, 0 };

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
  GPtrArray *array = g_ptr_array_new_with_free_func (transfer == TRANSFER_FULL ? family->destroy : NULL);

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

GPtrArray *
gtkx_shapes_share_items (void)
{
  return g_ptr_array_ref (keep (new_ptr_array (&items, TRANSFER_FULL), (GDestroyNotify) g_ptr_array_unref));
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
gtkx_shapes_out_items (GPtrArray **array)
{
  *array = new_ptr_array (&items, TRANSFER_FULL);
}

void
gtkx_shapes_replace_items (GPtrArray **array)
{
  g_ptr_array_unref (*array);
  *array = new_ptr_array (&items, TRANSFER_FULL);
}

void
gtkx_shapes_replace_counted (GtkxShapesCounted **counted)
{
  GtkxShapesCounted *next = gtkx_shapes_counted_new ((*counted)->value + 1);

  gtkx_shapes_counted_unref (*counted);
  *counted = next;
}

void
gtkx_shapes_swap_items (GtkxShapesItem ***items)
{
  static GtkxShapesItem *swapped[2];

  swapped[0] = (*items)[1];
  swapped[1] = (*items)[0];
  *items = swapped;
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
gtkx_shapes_items_async (GCancellable *cancellable, GAsyncReadyCallback callback, gpointer user_data)
{
  GTask *task = g_task_new (NULL, cancellable, callback, user_data);

  g_task_return_pointer (task, new_ptr_array (&items, TRANSFER_FULL), (GDestroyNotify) g_ptr_array_unref);
  g_object_unref (task);
}

GPtrArray *
gtkx_shapes_items_finish (GAsyncResult *result, GError **error)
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
gtkx_shapes_sum_codes_to_zero (const guint16 *codes)
{
  guint sum = 0;

  for (const guint16 *cursor = codes; *cursor != 0; cursor++)
    sum += *cursor;

  return sum;
}

guint
gtkx_shapes_sum_values_to_zero (const guint *values)
{
  guint sum = 0;

  for (const guint *cursor = values; *cursor != 0; cursor++)
    sum += *cursor;

  return sum;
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
  GtkxShapesToken *(*token_full) (GtkxShapesProvider *self);
  void (*out_plain_none) (GtkxShapesProvider *self, GtkxShapesPlain **plain);
  void (*out_plain_full) (GtkxShapesProvider *self, GtkxShapesPlain **plain);
  void (*out_values_full) (GtkxShapesProvider *self, guint **values, gsize *length);
  void (*out_list_plain_full) (GtkxShapesProvider *self, GList **list);
} GtkxShapesProviderInterface;

typedef GtkxShapesPlain *(*GtkxShapesPlainFunc) (gpointer user_data);
typedef const gchar *(*GtkxShapesLabelFunc) (gpointer user_data);
typedef GtkxShapesToken *(*GtkxShapesTokenFunc) (gpointer user_data);
typedef GVariant *(*GtkxShapesVariantFunc) (gpointer user_data);
typedef gboolean (*GtkxShapesCheckFunc) (GError **error, gpointer user_data);
typedef void (*GtkxShapesCountedOutFunc) (GtkxShapesCounted **counted, gpointer user_data);
typedef void (*GtkxShapesValuesOutFunc) (guint **values, gsize *length, gpointer user_data);
typedef void (*GtkxShapesFillPlainFunc) (GtkxShapesPlain *plain, gpointer user_data);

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
  SIGNAL_MAKE_ITEMS,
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
gtkx_shapes_use_token_full (GtkxShapesProvider *provider)
{
  GtkxShapesToken *token = provider_iface (provider)->token_full (provider);
  guint value = token->value;

  gtkx_shapes_token_unref (token);

  return value;
}

guint
gtkx_shapes_use_out_plain_none (GtkxShapesProvider *provider)
{
  GtkxShapesPlain *plain = NULL;

  provider_iface (provider)->out_plain_none (provider, &plain);

  return plain->value;
}

guint
gtkx_shapes_use_out_plain_full (GtkxShapesProvider *provider)
{
  GtkxShapesPlain *plain = NULL;
  guint value;

  provider_iface (provider)->out_plain_full (provider, &plain);
  value = plain->value;
  free_plain (plain);

  return value;
}

guint
gtkx_shapes_use_out_values_full (GtkxShapesProvider *provider)
{
  guint *values = NULL;
  gsize length = 0;
  guint sum;

  provider_iface (provider)->out_values_full (provider, &values, &length);
  sum = sum_values (values, length);
  g_free (values);

  return sum;
}

guint
gtkx_shapes_use_out_list_plain_full (GtkxShapesProvider *provider)
{
  GList *list = NULL;
  guint sum = 0;

  provider_iface (provider)->out_list_plain_full (provider, &list);
  for (GList *link = list; link != NULL; link = link->next)
    sum += gtkx_shapes_plain_get_value (link->data);
  g_list_free_full (list, free_plain);

  return sum;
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

guint
gtkx_shapes_call_counted_out_func (GtkxShapesCountedOutFunc func, gpointer user_data)
{
  GtkxShapesCounted *counted = NULL;
  guint value;

  func (&counted, user_data);
  value = counted->value;
  gtkx_shapes_counted_unref (counted);

  return value;
}

guint
gtkx_shapes_call_values_out_func (GtkxShapesValuesOutFunc func, gpointer user_data)
{
  guint *values = NULL;
  gsize length = 0;
  guint sum;

  func (&values, &length, user_data);
  sum = sum_values (values, length);
  g_free (values);

  return sum;
}

guint
gtkx_shapes_call_fill_plain_func (GtkxShapesFillPlainFunc func, gpointer user_data)
{
  GtkxShapesPlain plain = { 0 };

  func (&plain, user_data);

  return plain.value;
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
  emitter_signals[SIGNAL_MAKE_ITEMS] = g_signal_new ("make-items", type, G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL,
                                                     G_TYPE_PTR_ARRAY, 1, G_TYPE_UINT);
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

guint
gtkx_shapes_emit_make_items (GtkxShapesEmitter *emitter, guint value)
{
  GPtrArray *items = NULL;
  guint sum;

  g_signal_emit (emitter, emitter_signals[SIGNAL_MAKE_ITEMS], 0, value, &items);
  sum = gtkx_shapes_sum_item_ptr_array (items);
  g_ptr_array_unref (items);

  return sum;
}

guint
gtkx_shapes_shift_record (GtkxShapesRecord *record)
{
  return ++record->value;
}

void
gtkx_shapes_replace_error (GError **failure)
{
  GError *replacement = g_error_new ((*failure)->domain, (*failure)->code + 1, "replaced %s", (*failure)->message);

  g_error_free (*failure);
  *failure = replacement;
}

guint
gtkx_shapes_double_counts (GHashTable **table)
{
  GHashTable *doubled = g_hash_table_new_full (g_str_hash, g_str_equal, g_free, NULL);
  GHashTableIter iter;
  gpointer key;
  gpointer value;
  guint sum = 0;

  g_hash_table_iter_init (&iter, *table);
  while (g_hash_table_iter_next (&iter, &key, &value))
    {
      sum += GPOINTER_TO_UINT (value);
      g_hash_table_insert (doubled, g_strdup (key), GUINT_TO_POINTER (GPOINTER_TO_UINT (value) * 2));
    }
  g_hash_table_unref (*table);
  *table = doubled;

  return sum;
}

typedef struct
{
  GInitiallyUnowned parent_instance;
  guint value;
} GtkxShapesUnowned;

typedef struct
{
  GInitiallyUnownedClass parent_class;
} GtkxShapesUnownedClass;

typedef struct _GtkxShapesReceiver GtkxShapesReceiver;

typedef struct
{
  GTypeInterface g_iface;

  void (*counted_none) (GtkxShapesReceiver *self, GtkxShapesCounted *counted);
  void (*counted_full) (GtkxShapesReceiver *self, GtkxShapesCounted *counted);
  void (*plain_none) (GtkxShapesReceiver *self, GtkxShapesPlain *plain);
  void (*plain_full) (GtkxShapesReceiver *self, GtkxShapesPlain *plain);
  void (*variant_none) (GtkxShapesReceiver *self, GVariant *variant);
  void (*record_none) (GtkxShapesReceiver *self, GtkxShapesRecord *record);
  void (*error_none) (GtkxShapesReceiver *self, const GError *error);
  void (*token_none) (GtkxShapesReceiver *self, GtkxShapesToken *token);
  void (*list_item_none) (GtkxShapesReceiver *self, GList *items);
  void (*list_label_none) (GtkxShapesReceiver *self, GList *labels);
  void (*list_counted_none) (GtkxShapesReceiver *self, GList *counteds);
  void (*strv_none) (GtkxShapesReceiver *self, gchar **strv);
  void (*byte_array_none) (GtkxShapesReceiver *self, GByteArray *bytes);
  void (*array_plain_none) (GtkxShapesReceiver *self, GArray *plains);
  void (*array_record_none) (GtkxShapesReceiver *self, GArray *records);
  void (*array_value_none) (GtkxShapesReceiver *self, GArray *values);
  void (*plains_none) (GtkxShapesReceiver *self, GtkxShapesPlain **plains);
  void (*sized_plains_none) (GtkxShapesReceiver *self, const GtkxShapesPlain *plains, gsize length);
  void (*sized_items_none) (GtkxShapesReceiver *self, GtkxShapesItem **items, gsize length);
  void (*sized_gvalues_none) (GtkxShapesReceiver *self, const GValue *values, gsize length);
  void (*gvalue_table_none) (GtkxShapesReceiver *self, GHashTable *table);
  void (*replace_counted) (GtkxShapesReceiver *self, GtkxShapesCounted **counted);
  void (*replace_strv) (GtkxShapesReceiver *self, gchar ***strv);
  void (*fill_records) (GtkxShapesReceiver *self, GtkxShapesRecord *records, gsize length);
  void (*fill_plain_full) (GtkxShapesReceiver *self, GtkxShapesPlain *plain);
  void (*param_none) (GtkxShapesReceiver *self, GParamSpec *param);
  void (*floating_unowned) (GtkxShapesReceiver *self, GtkxShapesUnowned *unowned);
  void (*floating_variant) (GtkxShapesReceiver *self, GVariant *variant);
} GtkxShapesReceiverInterface;

typedef void (*GtkxShapesReadGValueFunc) (const GValue *value, gpointer user_data);
typedef void (*GtkxShapesTakePlainFunc) (GtkxShapesPlain *plain, gpointer user_data);
typedef void (*GtkxShapesTakeCountedFunc) (GtkxShapesCounted *counted, gpointer user_data);
typedef void (*GtkxShapesTakeItemFunc) (GtkxShapesItem *item, gpointer user_data);
typedef void (*GtkxShapesTakeItemsFunc) (GPtrArray *array, gpointer user_data);
typedef void (*GtkxShapesReadVariantFunc) (GVariant *variant, gpointer user_data);
typedef void (*GtkxShapesReadLabelTableFunc) (GHashTable *table, gpointer user_data);
typedef void (*GtkxShapesReadGValueTableFunc) (GHashTable *table, gpointer user_data);
typedef void (*GtkxShapesReadPlainsFunc) (const GtkxShapesPlain *plains, gsize length, gpointer user_data);
typedef void (*GtkxShapesReadTokenFunc) (GtkxShapesToken *token, gpointer user_data);
typedef void (*GtkxShapesReadUnownedFunc) (GtkxShapesUnowned *unowned, gpointer user_data);

typedef struct
{
  GObject parent_instance;
} GtkxShapesSender;

typedef struct
{
  GObjectClass parent_class;
} GtkxShapesSenderClass;

enum
{
  SIGNAL_GVALUE,
  SIGNAL_PTR_ARRAY_ITEM,
  SIGNAL_SIZED_ITEMS,
  SIGNAL_LIST_COUNTED,
  SIGNAL_VALUES,
  SIGNAL_LABEL_TABLE,
  SIGNAL_FLOATING_UNOWNED,
  SIGNAL_FLOATING_VARIANT,
  SIGNAL_FILL_GVALUE,
  N_SENDER_SIGNALS,
};

static guint sender_signals[N_SENDER_SIGNALS];

G_DEFINE_TYPE (GtkxShapesUnowned, gtkx_shapes_unowned, G_TYPE_INITIALLY_UNOWNED)

static void
gtkx_shapes_unowned_finalize (GObject *object)
{
  live--;
  G_OBJECT_CLASS (gtkx_shapes_unowned_parent_class)->finalize (object);
}

static void
gtkx_shapes_unowned_class_init (GtkxShapesUnownedClass *klass)
{
  G_OBJECT_CLASS (klass)->finalize = gtkx_shapes_unowned_finalize;
}

static void
gtkx_shapes_unowned_init (GtkxShapesUnowned *self)
{
  (void) self;
  live++;
}

static GtkxShapesUnowned *
floating_unowned_new (guint value)
{
  GtkxShapesUnowned *unowned = g_object_new (gtkx_shapes_unowned_get_type (), NULL);

  unowned->value = value;

  return unowned;
}

guint
gtkx_shapes_unowned_get_value (GtkxShapesUnowned *self)
{
  return self->value;
}

static guint
release_lent_unowned (GtkxShapesUnowned *unowned, gboolean *floating)
{
  guint value = unowned->value;

  *floating = g_object_is_floating (unowned);
  g_object_ref_sink (unowned);
  g_object_unref (unowned);

  return value;
}

static guint
release_lent_variant (GVariant *variant, gboolean *floating)
{
  guint value = g_variant_get_uint32 (variant);

  *floating = g_variant_is_floating (variant);
  g_variant_unref (variant);

  return value;
}

static GList *
new_label_list (void)
{
  GList *list = NULL;

  for (guint value = N_VALUES; value > 0; value--)
    list = g_list_prepend (list, g_strdup_printf ("%u", value));

  return list;
}

static guint
sum_counted_list (GList *list)
{
  guint sum = 0;

  for (GList *link = list; link != NULL; link = link->next)
    sum += gtkx_shapes_counted_get_value (link->data);

  return sum;
}

static GtkxShapesPlain *
new_sized_plains (void)
{
  GtkxShapesPlain *plains = g_new (GtkxShapesPlain, N_VALUES);

  for (guint index = 0; index < N_VALUES; index++)
    plains[index].value = index + 1;

  return plains;
}

static guint
sum_sized_plains (const GtkxShapesPlain *plains)
{
  guint sum = 0;

  for (guint index = 0; index < N_VALUES; index++)
    sum += plains[index].value;

  return sum;
}

static GtkxShapesItem **
new_item_array (void)
{
  GtkxShapesItem **array = g_new (GtkxShapesItem *, N_VALUES);

  for (guint index = 0; index < N_VALUES; index++)
    array[index] = gtkx_shapes_item_new (index + 1);

  return array;
}

static void
free_item_array (GtkxShapesItem **array)
{
  for (guint index = 0; index < N_VALUES; index++)
    g_object_unref (array[index]);
  g_free (array);
}

static void
free_gvalue (gpointer value)
{
  g_boxed_free (G_TYPE_VALUE, value);
}

static GValue *
new_item_value (guint value)
{
  GValue *gvalue = g_new0 (GValue, 1);

  g_value_take_object (g_value_init (gvalue, gtkx_shapes_item_get_type ()), gtkx_shapes_item_new (value));

  return gvalue;
}

static guint
release_item_value (GValue *gvalue)
{
  guint value = gtkx_shapes_item_get_value (g_value_get_object (gvalue));

  free_gvalue (gvalue);

  return value;
}

static GValue *
new_label_value (guint value)
{
  GValue *gvalue = g_new0 (GValue, 1);

  g_value_take_string (g_value_init (gvalue, G_TYPE_STRING), g_strdup_printf ("%u", value));

  return gvalue;
}

static GHashTable *
new_label_table (void)
{
  GHashTable *table = g_hash_table_new_full (g_str_hash, g_str_equal, g_free, g_free);

  for (guint value = 1; value <= N_VALUES; value++)
    g_hash_table_insert (table, g_strdup_printf ("%u", value), g_strdup_printf ("%u", value));

  return table;
}

static guint
sum_label_table (GHashTable *table)
{
  GHashTableIter iter;
  gpointer key;
  gpointer value;
  guint sum = 0;

  g_hash_table_iter_init (&iter, table);
  while (g_hash_table_iter_next (&iter, &key, &value))
    sum += g_ascii_strtoull (key, NULL, 10) + g_ascii_strtoull (value, NULL, 10);

  return sum;
}

static GHashTable *
new_gvalue_table (void)
{
  GHashTable *table = g_hash_table_new_full (g_str_hash, g_str_equal, g_free, free_gvalue);

  for (guint value = 1; value <= N_VALUES; value++)
    g_hash_table_insert (table, g_strdup_printf ("%u", value), new_label_value (value));

  return table;
}

static guint
sum_gvalue_table (GHashTable *table)
{
  GHashTableIter iter;
  gpointer key;
  gpointer value;
  guint sum = 0;

  g_hash_table_iter_init (&iter, table);
  while (g_hash_table_iter_next (&iter, &key, &value))
    sum += g_ascii_strtoull (key, NULL, 10) + g_ascii_strtoull (g_value_get_string (value), NULL, 10);

  return sum;
}

G_DEFINE_INTERFACE (GtkxShapesReceiver, gtkx_shapes_receiver, G_TYPE_OBJECT)

static void
gtkx_shapes_receiver_default_init (GtkxShapesReceiverInterface *iface)
{
  (void) iface;
}

static GtkxShapesReceiverInterface *
receiver_iface (GtkxShapesReceiver *receiver)
{
  return G_TYPE_INSTANCE_GET_INTERFACE (receiver, gtkx_shapes_receiver_get_type (), GtkxShapesReceiverInterface);
}

guint
gtkx_shapes_hand_counted_none (GtkxShapesReceiver *receiver)
{
  GtkxShapesCounted *counted = gtkx_shapes_counted_new (51);
  guint value;

  receiver_iface (receiver)->counted_none (receiver, counted);
  value = counted->value;
  gtkx_shapes_counted_unref (counted);

  return value;
}

guint
gtkx_shapes_hand_counted_full (GtkxShapesReceiver *receiver)
{
  GtkxShapesCounted *counted = gtkx_shapes_counted_new (52);
  guint value;

  receiver_iface (receiver)->counted_full (receiver, gtkx_shapes_counted_ref (counted));
  value = counted->value;
  gtkx_shapes_counted_unref (counted);

  return value;
}

guint
gtkx_shapes_hand_plain_none (GtkxShapesReceiver *receiver)
{
  GtkxShapesPlain *plain = plain_new (53);
  guint value;

  receiver_iface (receiver)->plain_none (receiver, plain);
  value = plain->value;
  free_plain (plain);

  return value;
}

guint
gtkx_shapes_hand_plain_full (GtkxShapesReceiver *receiver)
{
  GtkxShapesPlain *plain = plain_new (54);
  guint value;

  receiver_iface (receiver)->plain_full (receiver, plain_copy (plain));
  value = plain->value;
  free_plain (plain);

  return value;
}

guint
gtkx_shapes_hand_variant_none (GtkxShapesReceiver *receiver)
{
  GVariant *variant = variant_new (55);
  guint value;

  receiver_iface (receiver)->variant_none (receiver, variant);
  value = g_variant_get_uint32 (variant);
  g_variant_unref (variant);

  return value;
}

guint
gtkx_shapes_hand_record_none (GtkxShapesReceiver *receiver)
{
  GtkxShapesRecord *record = g_new (GtkxShapesRecord, 1);
  guint value;

  record->value = 56;
  receiver_iface (receiver)->record_none (receiver, record);
  value = record->value;
  g_free (record);

  return value;
}

guint
gtkx_shapes_hand_error_none (GtkxShapesReceiver *receiver)
{
  GError *error = gtkx_shapes_new_error (57);
  guint code;

  receiver_iface (receiver)->error_none (receiver, error);
  code = error->code;
  g_error_free (error);

  return code;
}

guint
gtkx_shapes_hand_token_none (GtkxShapesReceiver *receiver)
{
  GtkxShapesToken *token = gtkx_shapes_token_new (58);
  guint value;

  receiver_iface (receiver)->token_none (receiver, token);
  value = token->value;
  gtkx_shapes_token_unref (token);

  return value;
}

guint
gtkx_shapes_hand_list_item_none (GtkxShapesReceiver *receiver)
{
  GList *list = new_list (&items, TRANSFER_FULL);
  guint sum;

  receiver_iface (receiver)->list_item_none (receiver, list);
  sum = gtkx_shapes_sum_item_list (list);
  free_item_list (list);

  return sum;
}

guint
gtkx_shapes_hand_list_label_none (GtkxShapesReceiver *receiver)
{
  GList *list = new_label_list ();
  guint sum = 0;

  receiver_iface (receiver)->list_label_none (receiver, list);
  for (GList *link = list; link != NULL; link = link->next)
    sum += g_ascii_strtoull (link->data, NULL, 10);
  g_list_free_full (list, g_free);

  return sum;
}

guint
gtkx_shapes_hand_list_counted_none (GtkxShapesReceiver *receiver)
{
  GList *list = new_list (&counted, TRANSFER_FULL);
  guint sum;

  receiver_iface (receiver)->list_counted_none (receiver, list);
  sum = sum_counted_list (list);
  g_list_free_full (list, (GDestroyNotify) gtkx_shapes_counted_unref);

  return sum;
}

guint
gtkx_shapes_hand_strv_none (GtkxShapesReceiver *receiver)
{
  gchar **strv = g_strsplit ("1 2 3", " ", -1);
  guint sum;

  receiver_iface (receiver)->strv_none (receiver, strv);
  sum = sum_strv (strv);
  g_strfreev (strv);

  return sum;
}

guint
gtkx_shapes_hand_byte_array_none (GtkxShapesReceiver *receiver)
{
  static const guint8 data[] = { 1, 2, 3 };
  GByteArray *bytes = g_byte_array_append (g_byte_array_new (), data, G_N_ELEMENTS (data));
  guint sum = 0;

  receiver_iface (receiver)->byte_array_none (receiver, bytes);
  for (guint index = 0; index < bytes->len; index++)
    sum += bytes->data[index];
  g_byte_array_unref (bytes);

  return sum;
}

guint
gtkx_shapes_hand_array_plain_none (GtkxShapesReceiver *receiver)
{
  GArray *array = new_array (&plains, TRANSFER_FULL);
  guint sum = 0;

  receiver_iface (receiver)->array_plain_none (receiver, array);
  for (guint index = 0; index < array->len; index++)
    sum += g_array_index (array, GtkxShapesPlain, index).value;
  g_array_unref (array);

  return sum;
}

guint
gtkx_shapes_hand_array_record_none (GtkxShapesReceiver *receiver)
{
  GArray *array = g_array_new (FALSE, FALSE, sizeof (GtkxShapesRecord));
  guint sum = 0;

  for (guint value = 1; value <= N_VALUES; value++)
    {
      GtkxShapesRecord record = { value };

      g_array_append_val (array, record);
    }
  receiver_iface (receiver)->array_record_none (receiver, array);
  for (guint index = 0; index < array->len; index++)
    sum += g_array_index (array, GtkxShapesRecord, index).value;
  g_array_unref (array);

  return sum;
}

guint
gtkx_shapes_hand_array_value_none (GtkxShapesReceiver *receiver)
{
  GArray *array = g_array_new (FALSE, FALSE, sizeof (guint));
  guint sum;

  for (guint value = 1; value <= N_VALUES; value++)
    g_array_append_val (array, value);
  receiver_iface (receiver)->array_value_none (receiver, array);
  sum = sum_values ((const guint *) array->data, array->len);
  g_array_unref (array);

  return sum;
}

guint
gtkx_shapes_hand_plains_none (GtkxShapesReceiver *receiver)
{
  GtkxShapesPlain **plains = g_new0 (GtkxShapesPlain *, N_VALUES + 1);
  guint sum = 0;

  for (guint index = 0; index < N_VALUES; index++)
    plains[index] = plain_new (index + 1);
  receiver_iface (receiver)->plains_none (receiver, plains);
  for (GtkxShapesPlain **cursor = plains; *cursor != NULL; cursor++)
    {
      sum += (*cursor)->value;
      free_plain (*cursor);
    }
  g_free (plains);

  return sum;
}

guint
gtkx_shapes_hand_sized_plains_none (GtkxShapesReceiver *receiver)
{
  GtkxShapesPlain *plains = new_sized_plains ();
  guint sum;

  receiver_iface (receiver)->sized_plains_none (receiver, plains, N_VALUES);
  sum = sum_sized_plains (plains);
  g_free (plains);

  return sum;
}

guint
gtkx_shapes_hand_sized_items_none (GtkxShapesReceiver *receiver)
{
  GtkxShapesItem **array = new_item_array ();
  guint sum;

  receiver_iface (receiver)->sized_items_none (receiver, array, N_VALUES);
  sum = gtkx_shapes_sum_item_array (array, N_VALUES);
  free_item_array (array);

  return sum;
}

guint
gtkx_shapes_hand_sized_gvalues_none (GtkxShapesReceiver *receiver)
{
  GValue *values = g_new0 (GValue, N_VALUES);
  guint sum = 0;

  for (guint index = 0; index < N_VALUES; index++)
    g_value_take_string (g_value_init (&values[index], G_TYPE_STRING), g_strdup_printf ("%u", index + 1));
  receiver_iface (receiver)->sized_gvalues_none (receiver, values, N_VALUES);
  for (guint index = 0; index < N_VALUES; index++)
    {
      sum += g_ascii_strtoull (g_value_get_string (&values[index]), NULL, 10);
      g_value_unset (&values[index]);
    }
  g_free (values);

  return sum;
}

guint
gtkx_shapes_hand_gvalue_table_none (GtkxShapesReceiver *receiver)
{
  GHashTable *table = new_gvalue_table ();
  guint sum;

  receiver_iface (receiver)->gvalue_table_none (receiver, table);
  sum = sum_gvalue_table (table);
  g_hash_table_unref (table);

  return sum;
}

guint
gtkx_shapes_hand_floating_unowned (GtkxShapesReceiver *receiver, gboolean *floating)
{
  GtkxShapesUnowned *unowned = floating_unowned_new (59);

  receiver_iface (receiver)->floating_unowned (receiver, unowned);

  return release_lent_unowned (unowned, floating);
}

guint
gtkx_shapes_hand_floating_variant (GtkxShapesReceiver *receiver, gboolean *floating)
{
  GVariant *variant = g_variant_ref (floating_variant_new (60));

  receiver_iface (receiver)->floating_variant (receiver, variant);

  return release_lent_variant (variant, floating);
}

guint
gtkx_shapes_hand_replace_counted (GtkxShapesReceiver *receiver)
{
  GtkxShapesCounted *counted = gtkx_shapes_counted_new (81);
  guint value;

  receiver_iface (receiver)->replace_counted (receiver, &counted);
  value = counted->value;
  gtkx_shapes_counted_unref (counted);

  return value;
}

guint
gtkx_shapes_hand_replace_strv (GtkxShapesReceiver *receiver)
{
  gchar **strv = g_strsplit ("1 2 3", " ", -1);
  guint sum;

  receiver_iface (receiver)->replace_strv (receiver, &strv);
  sum = sum_strv (strv);
  g_strfreev (strv);

  return sum;
}

guint
gtkx_shapes_hand_fill_records (GtkxShapesReceiver *receiver)
{
  GtkxShapesRecord *records = g_new0 (GtkxShapesRecord, N_VALUES);
  guint sum = 0;

  receiver_iface (receiver)->fill_records (receiver, records, N_VALUES);
  for (guint index = 0; index < N_VALUES; index++)
    sum += records[index].value;
  g_free (records);

  return sum;
}

guint
gtkx_shapes_hand_fill_plain_full (GtkxShapesReceiver *receiver)
{
  GtkxShapesPlain plain = { 0 };

  receiver_iface (receiver)->fill_plain_full (receiver, &plain);

  return plain.value;
}

guint
gtkx_shapes_hand_gvalue_to_func (GtkxShapesReadGValueFunc func, gpointer user_data)
{
  GValue *value = new_item_value (61);

  func (value, user_data);

  return release_item_value (value);
}

guint
gtkx_shapes_hand_plain_to_func (GtkxShapesTakePlainFunc func, gpointer user_data)
{
  GtkxShapesPlain *plain = plain_new (62);
  guint value;

  func (plain_copy (plain), user_data);
  value = plain->value;
  free_plain (plain);

  return value;
}

guint
gtkx_shapes_hand_counted_to_func (GtkxShapesTakeCountedFunc func, gpointer user_data)
{
  GtkxShapesCounted *counted = gtkx_shapes_counted_new (63);
  guint value;

  func (gtkx_shapes_counted_ref (counted), user_data);
  value = counted->value;
  gtkx_shapes_counted_unref (counted);

  return value;
}

guint
gtkx_shapes_hand_item_to_func (GtkxShapesTakeItemFunc func, gpointer user_data)
{
  GtkxShapesItem *item = gtkx_shapes_item_new (64);
  guint value;

  func (g_object_ref (item), user_data);
  value = item->value;
  g_object_unref (item);

  return value;
}

guint
gtkx_shapes_hand_items_to_func (GtkxShapesTakeItemsFunc func, gpointer user_data)
{
  GPtrArray *array = new_ptr_array (&items, TRANSFER_FULL);
  guint sum;

  func (g_ptr_array_ref (array), user_data);
  sum = gtkx_shapes_sum_item_ptr_array (array);
  g_ptr_array_unref (array);

  return sum;
}

guint
gtkx_shapes_hand_variant_to_func (GtkxShapesReadVariantFunc func, gpointer user_data)
{
  GVariant *variant = variant_new (65);
  guint value;

  func (variant, user_data);
  value = g_variant_get_uint32 (variant);
  g_variant_unref (variant);

  return value;
}

guint
gtkx_shapes_hand_label_table_to_func (GtkxShapesReadLabelTableFunc func, gpointer user_data)
{
  GHashTable *table = new_label_table ();
  guint sum;

  func (table, user_data);
  sum = sum_label_table (table);
  g_hash_table_unref (table);

  return sum;
}

guint
gtkx_shapes_hand_gvalue_table_to_func (GtkxShapesReadGValueTableFunc func, gpointer user_data)
{
  GHashTable *table = new_gvalue_table ();
  guint sum;

  func (table, user_data);
  sum = sum_gvalue_table (table);
  g_hash_table_unref (table);

  return sum;
}

guint
gtkx_shapes_hand_plains_to_func (GtkxShapesReadPlainsFunc func, gpointer user_data)
{
  GtkxShapesPlain *plains = new_sized_plains ();
  guint sum;

  func (plains, N_VALUES, user_data);
  sum = sum_sized_plains (plains);
  g_free (plains);

  return sum;
}

guint
gtkx_shapes_hand_token_to_func (GtkxShapesReadTokenFunc func, gpointer user_data)
{
  GtkxShapesToken *token = gtkx_shapes_token_new (66);
  guint value;

  func (token, user_data);
  value = token->value;
  gtkx_shapes_token_unref (token);

  return value;
}

guint
gtkx_shapes_hand_floating_unowned_to_func (GtkxShapesReadUnownedFunc func, gpointer user_data, gboolean *floating)
{
  GtkxShapesUnowned *unowned = floating_unowned_new (67);

  func (unowned, user_data);

  return release_lent_unowned (unowned, floating);
}

guint
gtkx_shapes_hand_floating_variant_to_func (GtkxShapesReadVariantFunc func, gpointer user_data, gboolean *floating)
{
  GVariant *variant = g_variant_ref (floating_variant_new (68));

  func (variant, user_data);

  return release_lent_variant (variant, floating);
}

G_DEFINE_TYPE (GtkxShapesSender, gtkx_shapes_sender, G_TYPE_OBJECT)

static void
gtkx_shapes_sender_class_init (GtkxShapesSenderClass *klass)
{
  GType type = G_TYPE_FROM_CLASS (klass);

  sender_signals[SIGNAL_GVALUE] = g_signal_new ("gvalue", type, G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL, G_TYPE_NONE,
                                                1, G_TYPE_VALUE | G_SIGNAL_TYPE_STATIC_SCOPE);
  sender_signals[SIGNAL_PTR_ARRAY_ITEM] = g_signal_new ("ptr-array-item", type, G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL,
                                                        G_TYPE_NONE, 1, G_TYPE_PTR_ARRAY | G_SIGNAL_TYPE_STATIC_SCOPE);
  sender_signals[SIGNAL_SIZED_ITEMS] = g_signal_new ("sized-items", type, G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL,
                                                     G_TYPE_NONE, 2, G_TYPE_POINTER, G_TYPE_UINT);
  sender_signals[SIGNAL_LIST_COUNTED] = g_signal_new ("list-counted", type, G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL,
                                                      G_TYPE_NONE, 1, G_TYPE_POINTER);
  sender_signals[SIGNAL_VALUES] = g_signal_new ("values", type, G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL, G_TYPE_NONE,
                                                1, G_TYPE_POINTER);
  sender_signals[SIGNAL_LABEL_TABLE] = g_signal_new ("label-table", type, G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL,
                                                     G_TYPE_NONE, 1, G_TYPE_HASH_TABLE | G_SIGNAL_TYPE_STATIC_SCOPE);
  sender_signals[SIGNAL_FLOATING_UNOWNED] = g_signal_new ("floating-unowned", type, G_SIGNAL_RUN_LAST, 0, NULL, NULL,
                                                          NULL, G_TYPE_NONE, 1, gtkx_shapes_unowned_get_type ());
  sender_signals[SIGNAL_FLOATING_VARIANT] = g_signal_new ("floating-variant", type, G_SIGNAL_RUN_LAST, 0, NULL, NULL,
                                                          NULL, G_TYPE_NONE, 1, G_TYPE_VARIANT);
  sender_signals[SIGNAL_FILL_GVALUE] = g_signal_new ("fill-gvalue", type, G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL,
                                                     G_TYPE_NONE, 1, G_TYPE_POINTER);
}

static void
gtkx_shapes_sender_init (GtkxShapesSender *self)
{
  (void) self;
}

GtkxShapesSender *
gtkx_shapes_sender_new (void)
{
  return g_object_new (gtkx_shapes_sender_get_type (), NULL);
}

guint
gtkx_shapes_hand_gvalue_to_handlers (GtkxShapesSender *sender)
{
  GValue *value = new_item_value (71);

  g_signal_emit (sender, sender_signals[SIGNAL_GVALUE], 0, value);

  return release_item_value (value);
}

guint
gtkx_shapes_hand_ptr_array_item_to_handlers (GtkxShapesSender *sender)
{
  GPtrArray *array = new_ptr_array (&items, TRANSFER_FULL);
  guint sum;

  g_ptr_array_set_free_func (array, g_object_unref);
  g_signal_emit (sender, sender_signals[SIGNAL_PTR_ARRAY_ITEM], 0, array);
  sum = gtkx_shapes_sum_item_ptr_array (array);
  g_ptr_array_unref (array);

  return sum;
}

guint
gtkx_shapes_hand_sized_items_to_handlers (GtkxShapesSender *sender)
{
  GtkxShapesItem **array = new_item_array ();
  guint sum;

  g_signal_emit (sender, sender_signals[SIGNAL_SIZED_ITEMS], 0, array, N_VALUES);
  sum = gtkx_shapes_sum_item_array (array, N_VALUES);
  free_item_array (array);

  return sum;
}

guint
gtkx_shapes_hand_list_counted_to_handlers (GtkxShapesSender *sender)
{
  GList *list = new_list (&counted, TRANSFER_FULL);
  guint sum;

  g_signal_emit (sender, sender_signals[SIGNAL_LIST_COUNTED], 0, list);
  sum = sum_counted_list (list);
  g_list_free_full (list, (GDestroyNotify) gtkx_shapes_counted_unref);

  return sum;
}

guint
gtkx_shapes_hand_values_to_handlers (GtkxShapesSender *sender)
{
  guint *values = g_new0 (guint, N_VALUES + 1);
  guint sum = 0;

  for (guint index = 0; index < N_VALUES; index++)
    values[index] = index + 1;
  g_signal_emit (sender, sender_signals[SIGNAL_VALUES], 0, values);
  for (guint *cursor = values; *cursor != 0; cursor++)
    sum += *cursor;
  g_free (values);

  return sum;
}

guint
gtkx_shapes_hand_label_table_to_handlers (GtkxShapesSender *sender)
{
  GHashTable *table = new_label_table ();
  guint sum;

  g_signal_emit (sender, sender_signals[SIGNAL_LABEL_TABLE], 0, table);
  sum = sum_label_table (table);
  g_hash_table_unref (table);

  return sum;
}

guint
gtkx_shapes_hand_floating_unowned_to_handlers (GtkxShapesSender *sender, gboolean *floating)
{
  GtkxShapesUnowned *unowned = floating_unowned_new (72);

  g_signal_emit (sender, sender_signals[SIGNAL_FLOATING_UNOWNED], 0, unowned);

  return release_lent_unowned (unowned, floating);
}

guint
gtkx_shapes_hand_floating_variant_to_handlers (GtkxShapesSender *sender, gboolean *floating)
{
  GVariant *variant = g_variant_ref (floating_variant_new (73));

  g_signal_emit (sender, sender_signals[SIGNAL_FLOATING_VARIANT], 0, variant);

  return release_lent_variant (variant, floating);
}

guint
gtkx_shapes_hand_fill_gvalue_to_handlers (GtkxShapesSender *sender)
{
  GValue value = G_VALUE_INIT;
  guint result;

  g_signal_emit (sender, sender_signals[SIGNAL_FILL_GVALUE], 0, &value);
  result = gtkx_shapes_item_get_value (g_value_get_object (&value));
  g_value_unset (&value);

  return result;
}

/* An object constructed through GInitable whose hash table property, annotated transfer full, hands each read a new
 * table that only the GValue owns, as g_value_take_boxed does, and whose pointer array properties lend each read the
 * array the object holds and keep a reference to the array written, elements included. Its finalizer reads what only
 * init allocates, as the one of UpClient does. */

enum
{
  HOLDER_PROP_LABELS = 1,
  HOLDER_PROP_ITEMS,
  HOLDER_PROP_COUNTEDS,
  HOLDER_PROP_PLAINS,
  HOLDER_PROP_NAMES,
  N_HOLDER_PROPS,
};

typedef struct
{
  GObject parent_instance;
  GHashTable *labels;
  GPtrArray *arrays[N_HOLDER_PROPS];
  gchar *state;
} GtkxShapesHolder;

typedef struct
{
  GObjectClass parent_class;
} GtkxShapesHolderClass;

static gboolean
gtkx_shapes_holder_initable_init (GInitable *initable, GCancellable *cancellable, GError **error)
{
  GtkxShapesHolder *self = (GtkxShapesHolder *) initable;

  (void) cancellable;
  (void) error;
  g_free (self->state);
  self->state = g_strdup ("initialized");

  return TRUE;
}

static void
gtkx_shapes_holder_initable_iface_init (GInitableIface *iface)
{
  iface->init = gtkx_shapes_holder_initable_init;
}

G_DEFINE_TYPE_WITH_CODE (GtkxShapesHolder, gtkx_shapes_holder, G_TYPE_OBJECT,
                         G_IMPLEMENT_INTERFACE (G_TYPE_INITABLE, gtkx_shapes_holder_initable_iface_init))

static GHashTable *
copy_label_table (GHashTable *source)
{
  GHashTable *table = g_hash_table_new_full (g_str_hash, g_str_equal, g_free, g_free);
  GHashTableIter iter;
  gpointer key;
  gpointer value;

  g_hash_table_iter_init (&iter, source);
  while (g_hash_table_iter_next (&iter, &key, &value))
    g_hash_table_insert (table, g_strdup (key), g_strdup (value));

  return table;
}

static void
gtkx_shapes_holder_get_property (GObject *object, guint id, GValue *value, GParamSpec *pspec)
{
  GtkxShapesHolder *self = (GtkxShapesHolder *) object;

  (void) pspec;
  if (id == HOLDER_PROP_LABELS)
    g_value_take_boxed (value, self->labels == NULL ? NULL : copy_label_table (self->labels));
  else
    g_value_set_boxed (value, self->arrays[id]);
}

static void
gtkx_shapes_holder_set_property (GObject *object, guint id, const GValue *value, GParamSpec *pspec)
{
  GtkxShapesHolder *self = (GtkxShapesHolder *) object;

  (void) pspec;
  if (id == HOLDER_PROP_LABELS)
    {
      g_clear_pointer (&self->labels, g_hash_table_unref);
      self->labels = g_value_dup_boxed (value);
    }
  else
    {
      g_clear_pointer (&self->arrays[id], g_ptr_array_unref);
      self->arrays[id] = g_value_dup_boxed (value);
    }
}

static void
gtkx_shapes_holder_finalize (GObject *object)
{
  GtkxShapesHolder *self = (GtkxShapesHolder *) object;

  self->state[0] = '\0';
  g_free (self->state);
  g_clear_pointer (&self->labels, g_hash_table_unref);
  for (guint id = HOLDER_PROP_ITEMS; id < N_HOLDER_PROPS; id++)
    g_clear_pointer (&self->arrays[id], g_ptr_array_unref);
  G_OBJECT_CLASS (gtkx_shapes_holder_parent_class)->finalize (object);
}

static void
gtkx_shapes_holder_class_init (GtkxShapesHolderClass *klass)
{
  GObjectClass *object_class = G_OBJECT_CLASS (klass);

  object_class->get_property = gtkx_shapes_holder_get_property;
  object_class->set_property = gtkx_shapes_holder_set_property;
  object_class->finalize = gtkx_shapes_holder_finalize;
  g_object_class_install_property (object_class, HOLDER_PROP_LABELS,
                                   g_param_spec_boxed ("labels", NULL, NULL, G_TYPE_HASH_TABLE, G_PARAM_READWRITE));
  g_object_class_install_property (object_class, HOLDER_PROP_ITEMS,
                                   g_param_spec_boxed ("items", NULL, NULL, G_TYPE_PTR_ARRAY, G_PARAM_READWRITE));
  g_object_class_install_property (object_class, HOLDER_PROP_COUNTEDS,
                                   g_param_spec_boxed ("counteds", NULL, NULL, G_TYPE_PTR_ARRAY, G_PARAM_READWRITE));
  g_object_class_install_property (object_class, HOLDER_PROP_PLAINS,
                                   g_param_spec_boxed ("plains", NULL, NULL, G_TYPE_PTR_ARRAY, G_PARAM_READWRITE));
  g_object_class_install_property (object_class, HOLDER_PROP_NAMES,
                                   g_param_spec_boxed ("names", NULL, NULL, G_TYPE_PTR_ARRAY, G_PARAM_READWRITE));
}

static void
gtkx_shapes_holder_init (GtkxShapesHolder *self)
{
  self->labels = new_label_table ();
  self->arrays[HOLDER_PROP_ITEMS] = new_ptr_array (&items, TRANSFER_FULL);
  self->arrays[HOLDER_PROP_COUNTEDS] = new_ptr_array (&counted, TRANSFER_FULL);
  self->arrays[HOLDER_PROP_PLAINS] = new_ptr_array (&plains, TRANSFER_FULL);
  self->arrays[HOLDER_PROP_NAMES] = new_ptr_array (&names, TRANSFER_FULL);
}

GtkxShapesHolder *
gtkx_shapes_holder_new (void)
{
  return g_initable_new (gtkx_shapes_holder_get_type (), NULL, NULL, NULL);
}

/* Param specs a call hands over in full, floating or sunk as `floating` says, and a function that
 * sinks and keeps a spec as g_object_class_install_property does. */

typedef struct
{
  GParamSpec parent_instance;
  guint value;
} GtkxShapesParam;

GType
gtkx_shapes_param_get_type (void)
{
  static gsize type;

  if (g_once_init_enter (&type))
    {
      static const GParamSpecTypeInfo info = {
        .instance_size = sizeof (GtkxShapesParam),
        .value_type = G_TYPE_UINT,
      };

      g_once_init_leave (&type, g_param_type_register_static (g_intern_static_string ("GtkxShapesParam"), &info));
    }

  return type;
}

static GParamSpec *
param_new (guint value, gboolean floating)
{
  GtkxShapesParam *param = g_param_spec_internal (gtkx_shapes_param_get_type (), "value", NULL, NULL,
                                                  G_PARAM_READWRITE);

  param->value = value;
  live++;
  g_param_spec_set_qdata_full (&param->parent_instance, g_quark_from_static_string ("gtkx-shapes-live"), param,
                               release_param);

  return floating ? &param->parent_instance : g_param_spec_ref_sink (&param->parent_instance);
}

GParamSpec *
gtkx_shapes_param_new (guint value, gboolean floating)
{
  return param_new (value, floating);
}

GParamSpec *
gtkx_shapes_param_copy (GtkxShapesParam *self, gboolean floating)
{
  return param_new (self->value, floating);
}

guint
gtkx_shapes_get_param_value (GParamSpec *param)
{
  return ((GtkxShapesParam *) param)->value;
}

void
gtkx_shapes_keep_param (GParamSpec *param)
{
  keep (g_param_spec_ref_sink (param), (GDestroyNotify) g_param_spec_unref);
}

GParamSpec *
gtkx_shapes_return_param (guint value, gboolean floating)
{
  return param_new (value, floating);
}

void
gtkx_shapes_out_param (guint value, gboolean floating, GParamSpec **param)
{
  *param = param_new (value, floating);
}

void
gtkx_shapes_replace_param (guint value, gboolean floating, GParamSpec **param)
{
  g_param_spec_unref (*param);
  *param = param_new (value, floating);
}

GList *
gtkx_shapes_return_param_list (gboolean floating)
{
  GList *list = NULL;

  for (guint value = N_VALUES; value > 0; value--)
    list = g_list_prepend (list, param_new (value, floating));

  return list;
}

GParamSpec **
gtkx_shapes_return_params_container (gsize *length)
{
  GParamSpec **params = g_new (GParamSpec *, N_VALUES);

  for (guint index = 0; index < N_VALUES; index++)
    params[index] = keep (param_new (index + 1, FALSE), (GDestroyNotify) g_param_spec_unref);
  *length = N_VALUES;

  return params;
}

guint
gtkx_shapes_hand_param_none (GtkxShapesReceiver *receiver)
{
  GParamSpec *param = param_new (74, FALSE);
  guint value;

  receiver_iface (receiver)->param_none (receiver, param);
  value = gtkx_shapes_get_param_value (param);
  g_param_spec_unref (param);

  return value;
}

GValue *
gtkx_shapes_return_param_value (guint value, gboolean floating)
{
  GValue *result = g_new0 (GValue, 1);

  g_value_init (result, gtkx_shapes_param_get_type ());
  g_value_take_param (result, param_new (value, floating));

  return result;
}

void
gtkx_shapes_param_async (guint value, gboolean floating, GCancellable *cancellable, GAsyncReadyCallback callback,
                         gpointer user_data)
{
  GTask *task = g_task_new (NULL, cancellable, callback, user_data);

  g_task_return_pointer (task, param_new (value, floating), (GDestroyNotify) g_param_spec_unref);
  g_object_unref (task);
}

GParamSpec *
gtkx_shapes_param_finish (GAsyncResult *result, GError **error)
{
  return g_task_propagate_pointer (G_TASK (result), error);
}

void
gtkx_shapes_out_param_async (guint value, gboolean floating, GCancellable *cancellable, GAsyncReadyCallback callback,
                             gpointer user_data)
{
  gtkx_shapes_param_async (value, floating, cancellable, callback, user_data);
}

gboolean
gtkx_shapes_out_param_finish (GAsyncResult *result, GParamSpec **param, GError **error)
{
  *param = g_task_propagate_pointer (G_TASK (result), error);

  return *param != NULL;
}
