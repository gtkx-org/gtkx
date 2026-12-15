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
