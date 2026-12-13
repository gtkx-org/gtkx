#include <glib-object.h>

typedef gint (*GtkxForeignCallback)(gint value, gint *doubled, gpointer user_data);
typedef gboolean (*GtkxForeignFallible)(gint value, gpointer user_data, GError **error);

typedef struct {
    GObject parent_instance;
} GtkxForeignEmitter;

typedef struct {
    GObjectClass parent_class;
} GtkxForeignEmitterClass;

typedef struct {
    GThread *thread;
    GtkxForeignCallback callback;
    GtkxForeignFallible fallible;
    gpointer user_data;
    GDestroyNotify destroy;
    GObject *emitter;
    gint value;
    gint result;
    gint doubled;
    GError *error;
    gint done;
} GtkxForeignJob;

static GThread *main_thread;
static guint request_signal;

G_DEFINE_TYPE(GtkxForeignEmitter, gtkx_foreign_emitter, G_TYPE_OBJECT)

static void gtkx_foreign_emitter_class_init(GtkxForeignEmitterClass *klass)
{
    request_signal = g_signal_new("request", G_TYPE_FROM_CLASS(klass), G_SIGNAL_RUN_LAST, 0, NULL,
                                  NULL, NULL, G_TYPE_INT, 1, G_TYPE_INT);
}

static void gtkx_foreign_emitter_init(GtkxForeignEmitter *self)
{
    (void)self;
}

GtkxForeignEmitter *gtkx_foreign_emitter_new(void)
{
    return g_object_new(gtkx_foreign_emitter_get_type(), NULL);
}

gboolean gtkx_foreign_thread_is_main(void)
{
    return g_thread_self() == main_thread;
}

static gpointer run_job(gpointer data)
{
    GtkxForeignJob *job = data;

    if (job->emitter != NULL) {
        g_signal_emit(job->emitter, request_signal, 0, job->value, &job->result);
    } else if (job->fallible != NULL) {
        job->result = job->fallible(job->value, job->user_data, &job->error);
    } else {
        job->result = job->callback(job->value, &job->doubled, job->user_data);
    }
    g_atomic_int_set(&job->done, 1);
    return NULL;
}

static GtkxForeignJob *start_job(GtkxForeignJob *job)
{
    main_thread = g_thread_self();
    job->doubled = -1;
    job->thread = g_thread_new("gtkx-foreign-job", run_job, job);
    return job;
}

GtkxForeignJob *gtkx_foreign_job_call(gint value, GtkxForeignCallback callback, gpointer user_data,
                                      GDestroyNotify destroy)
{
    GtkxForeignJob *job = g_new0(GtkxForeignJob, 1);
    job->value = value;
    job->callback = callback;
    job->user_data = user_data;
    job->destroy = destroy;
    return start_job(job);
}

GtkxForeignJob *gtkx_foreign_job_try(gint value, GtkxForeignFallible fallible, gpointer user_data,
                                     GDestroyNotify destroy)
{
    GtkxForeignJob *job = g_new0(GtkxForeignJob, 1);
    job->value = value;
    job->fallible = fallible;
    job->user_data = user_data;
    job->destroy = destroy;
    return start_job(job);
}

GtkxForeignJob *gtkx_foreign_job_emit(GtkxForeignEmitter *emitter, gint value)
{
    GtkxForeignJob *job = g_new0(GtkxForeignJob, 1);
    job->value = value;
    job->emitter = g_object_ref(G_OBJECT(emitter));
    return start_job(job);
}

gboolean gtkx_foreign_job_is_done(GtkxForeignJob *job)
{
    return g_atomic_int_get(&job->done) != 0;
}

gint gtkx_foreign_job_result(GtkxForeignJob *job)
{
    return job->result;
}

gint gtkx_foreign_job_doubled(GtkxForeignJob *job)
{
    return job->doubled;
}

gboolean gtkx_foreign_job_failed(GtkxForeignJob *job)
{
    return job->error != NULL;
}

void gtkx_foreign_job_free(GtkxForeignJob *job)
{
    g_thread_join(job->thread);
    if (job->emitter != NULL) {
        g_object_unref(job->emitter);
    }
    if (job->destroy != NULL) {
        job->destroy(job->user_data);
    }
    g_clear_error(&job->error);
    g_free(job);
}

/* Calls the callback on a new thread and joins it, so the calling thread blocks on the thread
 * that calls back. */
gint gtkx_foreign_call_joined(gint value, GtkxForeignCallback callback, gpointer user_data,
                              gint *doubled)
{
    GtkxForeignJob job = { .value = value, .callback = callback, .user_data = user_data };
    start_job(&job);
    g_thread_join(job.thread);
    *doubled = job.doubled;
    return job.result;
}

void gtkx_foreign_sleep(guint milliseconds)
{
    g_usleep((gulong)milliseconds * 1000);
}

static gint released;

typedef struct {
    gint value;
} GtkxForeignToken;

static GtkxForeignToken *gtkx_foreign_token_copy(GtkxForeignToken *token)
{
    return g_memdup2(token, sizeof *token);
}

static void gtkx_foreign_token_free(GtkxForeignToken *token)
{
    g_atomic_int_inc(&released);
    g_free(token);
}

G_DEFINE_BOXED_TYPE(GtkxForeignToken, gtkx_foreign_token, gtkx_foreign_token_copy, gtkx_foreign_token_free)

typedef struct {
    gint unused;
} GtkxForeignErrorPrivate;

GQuark gtkx_foreign_error_quark(void);

static void gtkx_foreign_error_private_init(GtkxForeignErrorPrivate *priv)
{
    (void)priv;
}

static void gtkx_foreign_error_private_copy(const GtkxForeignErrorPrivate *source,
                                            GtkxForeignErrorPrivate *destination)
{
    *destination = *source;
}

static void gtkx_foreign_error_private_clear(GtkxForeignErrorPrivate *priv)
{
    (void)priv;
    g_atomic_int_inc(&released);
}

G_DEFINE_EXTENDED_ERROR(GtkxForeignError, gtkx_foreign_error)

typedef void (*GtkxForeignOwningCallback)(GObject *object, gchar *text, GError *error,
                                          GtkxForeignToken *token, GPtrArray *objects,
                                          gchar **words, gint n_words, GList *names,
                                          GHashTable *table, GtkxForeignCallback handler,
                                          gpointer handler_data, GDestroyNotify handler_destroy,
                                          GObject *lent, gpointer user_data);

typedef struct {
    GThread *thread;
    GtkxForeignOwningCallback callback;
    gpointer user_data;
    GObject *lent;
    GList *names;
    gint done;
} GtkxForeignOwningJob;

static void count_release(gpointer data)
{
    (void)data;
    g_atomic_int_inc(&released);
}

static void count_free(gpointer data)
{
    g_free(data);
    g_atomic_int_inc(&released);
}

static void count_finalize(gpointer data, GObject *object)
{
    (void)data;
    (void)object;
    g_atomic_int_inc(&released);
}

static GObject *counted_object(void)
{
    GObject *object = g_object_new(gtkx_foreign_emitter_get_type(), NULL);
    g_object_weak_ref(object, count_finalize, NULL);
    return object;
}

static gint unused_handler(gint value, gint *doubled, gpointer user_data)
{
    (void)doubled;
    (void)user_data;
    return value;
}

static gpointer run_owning_job(gpointer data)
{
    GtkxForeignOwningJob *job = data;
    GPtrArray *objects = g_ptr_array_new();
    gchar **words = g_new0(gchar *, 2);
    GHashTable *table = g_hash_table_new_full(g_str_hash, g_str_equal, g_free, count_free);
    GtkxForeignToken token = { .value = 7 };

    g_ptr_array_add(objects, counted_object());
    g_ptr_array_add(objects, counted_object());
    words[0] = g_strdup("first");
    words[1] = g_strdup("second");
    g_hash_table_insert(table, g_strdup("key"), g_strdup("value"));
    job->callback(counted_object(), g_strdup("text"),
                  g_error_new_literal(gtkx_foreign_error_quark(), 1, "failed"),
                  gtkx_foreign_token_copy(&token), objects, words, 2, g_list_copy(job->names), table,
                  unused_handler, NULL, count_release, job->lent, job->user_data);
    g_atomic_int_set(&job->done, 1);
    return NULL;
}

/* Calls the callback on a new thread with an argument of every kind it takes ownership of, and
 * a lent object and the lent strings of a list whose container alone it owns. */
GtkxForeignOwningJob *gtkx_foreign_owning_job(GtkxForeignOwningCallback callback, gpointer user_data)
{
    GtkxForeignOwningJob *job = g_new0(GtkxForeignOwningJob, 1);
    job->callback = callback;
    job->user_data = user_data;
    job->lent = g_object_new(gtkx_foreign_emitter_get_type(), NULL);
    job->names = g_list_append(job->names, g_strdup("lent"));
    g_atomic_int_set(&released, 0);
    job->thread = g_thread_new("gtkx-foreign-owning-job", run_owning_job, job);
    return job;
}

gboolean gtkx_foreign_owning_job_is_done(GtkxForeignOwningJob *job)
{
    return g_atomic_int_get(&job->done) != 0;
}

/* Joins the job and returns how many references the lent object had left. */
guint gtkx_foreign_owning_job_free(GtkxForeignOwningJob *job)
{
    guint lent_references;

    g_thread_join(job->thread);
    lent_references = g_atomic_int_get((gint *)&job->lent->ref_count);
    g_object_unref(job->lent);
    g_list_free_full(job->names, g_free);
    g_free(job);
    return lent_references;
}

gint gtkx_foreign_released(void)
{
    return g_atomic_int_get(&released);
}
