#include <gio/gio.h>
#include <string.h>

/* What an output variable holds before its call. */
#define UNSET GSIZE_TO_POINTER(0x5a5a5a5a)

typedef struct {
    gchar *name;
    gint size;
} GtkxFailingRecord;

typedef struct {
    gchar *text;
    GObject *object;
    GHashTable *table;
    gint *numbers;
    gint n_numbers;
    gdouble scale;
    GtkxFailingRecord record;
} GtkxFailingOutputs;

typedef gboolean (*GtkxFailingFill)(gchar **text, GObject **object, GHashTable **table, gint **numbers,
                                    gint *n_numbers, gdouble *scale, GtkxFailingRecord *record,
                                    gpointer user_data);
typedef void (*GtkxFailingPair)(gint **numbers, gint *n_numbers, GObject **object);
typedef GObject *(*GtkxFailingLoad)(gchar **text, gpointer user_data, GError **error);
typedef gint (*GtkxFailingCount)(void);
typedef void (*GtkxFailingNotify)(void);

/* What the last function reported, which a call that throws cannot return. */
static gint reported = -1;

gint gtkx_failing_reported(void)
{
    gint value = reported;

    reported = -1;
    return value;
}

static gboolean are_cleared(const GtkxFailingOutputs *outputs)
{
    return outputs->text == NULL && outputs->object == NULL && outputs->table == NULL &&
           outputs->numbers == NULL && outputs->n_numbers == 0 && outputs->scale == 0 &&
           outputs->record.name == NULL && outputs->record.size == 0;
}

static gboolean fill(GtkxFailingFill callback, gpointer user_data)
{
    GtkxFailingOutputs outputs = {
        .text = UNSET,
        .object = UNSET,
        .table = UNSET,
        .numbers = UNSET,
        .n_numbers = -1,
        .scale = -1,
        .record = { .name = UNSET, .size = -1 },
    };
    gboolean result = callback(&outputs.text, &outputs.object, &outputs.table, &outputs.numbers,
                               &outputs.n_numbers, &outputs.scale, &outputs.record, user_data);

    return !result && are_cleared(&outputs);
}

/* Reports whether a callback that fails leaves every output empty. */
void gtkx_failing_fill(GtkxFailingFill callback, gpointer user_data)
{
    reported = fill(callback, user_data);
}

typedef struct {
    GtkxFailingFill callback;
    gpointer user_data;
    GThread *thread;
    gboolean is_cleared;
    gint done;
} GtkxFailingJob;

static gpointer run_job(gpointer data)
{
    GtkxFailingJob *job = data;

    job->is_cleared = fill(job->callback, job->user_data);
    g_atomic_int_set(&job->done, 1);
    return NULL;
}

/* Calls the callback on another thread. */
GtkxFailingJob *gtkx_failing_fill_start(GtkxFailingFill callback, gpointer user_data)
{
    GtkxFailingJob *job = g_new0(GtkxFailingJob, 1);

    job->callback = callback;
    job->user_data = user_data;
    job->thread = g_thread_new("gtkx-failing-fill", run_job, job);
    return job;
}

gboolean gtkx_failing_fill_is_done(GtkxFailingJob *job)
{
    return g_atomic_int_get(&job->done) != 0;
}

gboolean gtkx_failing_fill_finish(GtkxFailingJob *job)
{
    gboolean is_cleared = job->is_cleared;

    g_thread_join(job->thread);
    g_free(job);
    return is_cleared;
}

/* Reports the sum of the numbers after a callback that replaces them. */
void gtkx_failing_replace(GtkxFailingPair callback)
{
    gint n_numbers = 4;
    gint *numbers = g_new(gint, n_numbers);
    GObject *object = UNSET;
    gint sum = 0;

    for (gint i = 0; i < n_numbers; i++) {
        numbers[i] = 100;
    }
    callback(&numbers, &n_numbers, &object);
    for (gint i = 0; i < n_numbers; i++) {
        sum += numbers[i];
    }
    g_free(numbers);
    reported = object == NULL ? sum : -1;
}

/* Reports whether a callback that fails sets the error and leaves its result and output empty. */
void gtkx_failing_load(GtkxFailingLoad callback, gpointer user_data)
{
    g_autoptr(GError) error = NULL;
    gchar *text = UNSET;
    GObject *object = callback(&text, user_data, &error);

    reported = object == NULL && text == NULL && error != NULL;
}

/* Calls each callback twice and reports the sum of the results. */
void gtkx_failing_count(GtkxFailingCount first, GtkxFailingCount second)
{
    reported = first() + second() + first() + second();
}

typedef struct {
    GMainLoop *loop;
    GtkxFailingCount callback;
} GtkxFailingLoop;

static gboolean count_in_loop(gpointer data)
{
    GtkxFailingLoop *nested = data;

    if (nested->callback() < 3) {
        return G_SOURCE_CONTINUE;
    }
    g_main_loop_quit(nested->loop);
    return G_SOURCE_REMOVE;
}

static gboolean give_up(gpointer data)
{
    g_main_loop_quit(data);
    return G_SOURCE_REMOVE;
}

/* Calls the first callback, then runs a main loop that calls the second one until it returns 3.
 * The loop ends after two seconds otherwise. */
void gtkx_failing_run_loop(GtkxFailingNotify first, GtkxFailingCount second)
{
    GMainContext *context = g_main_context_new();
    GMainLoop *loop = g_main_loop_new(context, FALSE);
    GtkxFailingLoop nested = { .loop = loop, .callback = second };
    GSource *count = g_idle_source_new();
    GSource *timeout = g_timeout_source_new(2000);

    g_source_set_callback(count, count_in_loop, &nested, NULL);
    g_source_set_callback(timeout, give_up, loop, NULL);
    g_source_attach(count, context);
    g_source_attach(timeout, context);
    first();
    g_main_loop_run(loop);
    g_source_destroy(count);
    g_source_destroy(timeout);
    g_source_unref(count);
    g_source_unref(timeout);
    g_main_loop_unref(loop);
    g_main_context_unref(context);
}

static gint n_links(GMenuModel *model)
{
    GHashTable *links = UNSET;
    gint size;

    G_MENU_MODEL_GET_CLASS(model)->get_item_links(model, 0, &links);
    if (links == UNSET || links == NULL) {
        return links == NULL ? 0 : -2;
    }
    size = (gint)g_hash_table_size(links);
    g_hash_table_unref(links);
    return size;
}

/* Reports how many links the first item of a menu has, 0 when the menu gives no table and -2 when
 * it leaves the output as it was, plus ten times the same for a second menu. */
void gtkx_failing_links(GMenuModel *first, GMenuModel *second)
{
    reported = n_links(first);
    reported += 10 * n_links(second);
}
