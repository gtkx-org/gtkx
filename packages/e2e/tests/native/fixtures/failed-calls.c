#include <glib-object.h>
#include <string.h>

typedef gint (*GtkxFailedCallback)(gchar *text, gpointer user_data);

static GtkxFailedCallback kept_callback;
static gpointer kept_data;

static gboolean fail(GError **error)
{
    g_set_error_literal(error, G_FILE_ERROR, G_FILE_ERROR_FAILED, "failed");
    return FALSE;
}

gboolean gtkx_failed_call_drop(GtkxFailedCallback callback, gpointer user_data, GError **error)
{
    (void)callback;
    (void)user_data;
    return fail(error);
}

gboolean gtkx_failed_call_run(GtkxFailedCallback callback, gpointer user_data, GError **error)
{
    callback(g_strdup("ran"), user_data);
    return fail(error);
}

gboolean gtkx_failed_call_keep(GtkxFailedCallback callback, gpointer user_data, GError **error)
{
    kept_callback = callback;
    kept_data = user_data;
    return fail(error);
}

gint gtkx_failed_call_run_kept(void)
{
    GtkxFailedCallback callback = kept_callback;
    kept_callback = NULL;
    return callback(g_strdup("late"), kept_data);
}

typedef enum {
    GTKX_FAILED_TEXT,
    GTKX_FAILED_OBJECT,
    GTKX_FAILED_BOXED,
    GTKX_FAILED_VARIANT,
    GTKX_FAILED_BYTES,
    GTKX_FAILED_TEXT_ARRAY,
    GTKX_FAILED_LIST,
    GTKX_FAILED_POINTER_ARRAY,
    GTKX_FAILED_DATA,
    GTKX_FAILED_UNSET
} GtkxFailedKind;

/* A record that owns its name. */
typedef struct {
    gchar *name;
} GtkxFailedHolder;

/* A position at an object, which points to the object without holding a reference to it. */
typedef struct {
    GObject *object;
} GtkxFailedCursor;

static gint holders_freed;

/* The result or output of a call that fails. */
static gpointer failed_value(GtkxFailedKind kind)
{
    gpointer value = GUINT_TO_POINTER(8);

    switch (kind) {
    case GTKX_FAILED_TEXT:
    case GTKX_FAILED_DATA:
        value = g_strdup("text");
        g_free(value);
        return value;
    case GTKX_FAILED_OBJECT:
        value = g_object_new(G_TYPE_OBJECT, NULL);
        g_object_unref(value);
        return value;
    case GTKX_FAILED_BOXED:
        value = g_date_time_new_from_unix_utc(0);
        g_date_time_unref(value);
        return value;
    case GTKX_FAILED_VARIANT:
        value = g_variant_ref_sink(g_variant_new_string("text"));
        g_variant_unref(value);
        return value;
    case GTKX_FAILED_BYTES:
        value = g_bytes_new_static("text", 4);
        g_bytes_unref(value);
        return value;
    case GTKX_FAILED_TEXT_ARRAY:
        value = g_strsplit("a,b", ",", 0);
        g_strfreev(value);
        return value;
    case GTKX_FAILED_LIST:
        value = g_list_append(NULL, g_strdup("text"));
        g_list_free_full(value, g_free);
        return value;
    case GTKX_FAILED_POINTER_ARRAY:
        value = g_ptr_array_new_with_free_func(g_free);
        g_ptr_array_add(value, g_strdup("text"));
        g_ptr_array_unref(value);
        return value;
    case GTKX_FAILED_UNSET:
        return value;
    }

    return NULL;
}

gpointer gtkx_failed_call_return(GtkxFailedKind kind, gsize *length, GError **error)
{
    *length = 8;
    fail(error);
    return failed_value(kind);
}

gboolean gtkx_failed_call_output(GtkxFailedKind kind, gsize *length, gpointer *output, GError **error)
{
    *length = 8;
    *output = failed_value(kind);
    return fail(error);
}

guint64 gtkx_failed_call_return_number(GError **error)
{
    fail(error);
    return G_MAXUINT64;
}

gboolean gtkx_failed_call_output_number(gint size, gpointer output, GError **error)
{
    memset(output, 0xff, size);
    return fail(error);
}

/* Names `holder`, or fails. */
gboolean gtkx_failed_call_fill_holder(gboolean fails, GtkxFailedHolder *holder, GError **error)
{
    if (holder->name == NULL)
        holder->name = g_strdup("name");

    if (!fails)
        return TRUE;

    g_free(holder->name);
    return fail(error);
}

void gtkx_failed_call_holder_free(GtkxFailedHolder *holder)
{
    g_free(holder->name);
    g_free(holder);
    holders_freed++;
}

gint gtkx_failed_call_holders_freed(void)
{
    return holders_freed;
}

/* Fails after it fills `value` with a text. */
gboolean gtkx_failed_call_fill_value(GValue *value, GError **error)
{
    gchar *text = g_strdup("text");

    g_value_init(value, G_TYPE_STRING);
    g_value_take_string(value, text);
    g_free(text);
    return fail(error);
}

/* Fails after it fills `cursor` with a position at `object`. */
gboolean gtkx_failed_call_fill_cursor(GObject *object, GtkxFailedCursor *cursor, GError **error)
{
    cursor->object = object;
    return fail(error);
}
