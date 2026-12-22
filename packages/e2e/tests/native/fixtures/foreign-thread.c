#include <glib-object.h>
#include <gst/gst.h>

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

typedef GtkxForeignToken *(*GtkxForeignFilter)(GtkxForeignToken *consumed, GtkxForeignToken *filtered,
                                               gpointer user_data);

typedef struct {
    GtkxForeignFilter filter;
    gpointer user_data;
    gint passed;
} GtkxForeignFilterJob;

static gpointer run_filter_job(gpointer data)
{
    GtkxForeignFilterJob *job = data;
    GtkxForeignToken token = { .value = 7 };
    GtkxForeignToken *filtered = gtkx_foreign_token_copy(&token);
    GtkxForeignToken *result = job->filter(gtkx_foreign_token_copy(&token), filtered, job->user_data);

    job->passed = result == filtered ? filtered->value : -1;
    if (result != NULL) {
        gtkx_foreign_token_free(result);
    }
    return NULL;
}

/* Calls the filter on a new thread, which hands it two tokens, and joins the thread. Returns the value of the filtered
 * token if the filter returns that token, and -1 otherwise. */
gint gtkx_foreign_filter_joined(GtkxForeignFilter filter, gpointer user_data)
{
    GtkxForeignFilterJob job = { .filter = filter, .user_data = user_data };

    g_atomic_int_set(&released, 0);
    g_thread_join(g_thread_new("gtkx-foreign-filter-job", run_filter_job, &job));
    return job.passed;
}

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

static gint forwarded_events;
static gint forwarded_buffers;

typedef struct {
    GThread *thread;
    GstElement *relay;
    GstPad *upstream;
    GstPad *downstream;
    GstFlowReturn flow;
    gboolean answered;
    gint64 duration;
    gint done;
} GtkxForeignPadJob;

static GstFlowReturn relay_buffer(GstPad *pad, GstObject *parent, GstBuffer *buffer)
{
    GstPad *src = gst_element_get_static_pad(GST_ELEMENT(parent), "src");
    GstFlowReturn flow = gst_pad_push(src, buffer);

    (void)pad;
    gst_object_unref(src);
    return flow;
}

static gboolean count_forwarded_event(GstPad *pad, GstObject *parent, GstEvent *event)
{
    (void)pad;
    (void)parent;
    g_atomic_int_inc(&forwarded_events);
    gst_event_unref(event);
    return TRUE;
}

static GstFlowReturn count_forwarded_buffer(GstPad *pad, GstObject *parent, GstBuffer *buffer)
{
    (void)pad;
    (void)parent;
    g_atomic_int_inc(&forwarded_buffers);
    gst_buffer_unref(buffer);
    return GST_FLOW_OK;
}

static gboolean answer_duration(GstPad *pad, GstObject *parent, GstQuery *query)
{
    (void)pad;
    (void)parent;
    if (GST_QUERY_TYPE(query) != GST_QUERY_DURATION) {
        return FALSE;
    }
    gst_query_set_duration(query, GST_FORMAT_TIME, 42);
    return TRUE;
}

static gpointer run_pad_job(gpointer data)
{
    GtkxForeignPadJob *job = data;
    GstSegment segment;
    GstQuery *query = gst_query_new_duration(GST_FORMAT_TIME);

    gst_segment_init(&segment, GST_FORMAT_TIME);
    gst_pad_push_event(job->upstream, gst_event_new_stream_start("gtkx"));
    gst_pad_push_event(job->upstream, gst_event_new_segment(&segment));
    job->flow = gst_pad_push(job->upstream, gst_buffer_new());
    job->answered = gst_pad_peer_query(job->upstream, query);
    gst_query_parse_duration(query, NULL, &job->duration);
    gst_query_unref(query);
    g_atomic_int_set(&job->done, 1);
    return NULL;
}

/* Links an upstream pad through a relay element, whose sink pad gets the event, query and internal links functions, to
 * a downstream pad that counts the events and buffers it receives and answers duration queries. A new thread then
 * streams a stream-start event, a segment and a buffer through the relay and queries the duration across it. */
GtkxForeignPadJob *gtkx_foreign_pad_job(GstPadEventFunction event, gpointer event_data, GDestroyNotify event_destroy,
                                        GstPadQueryFunction query, gpointer query_data, GDestroyNotify query_destroy,
                                        GstPadIterIntLinkFunction links, gpointer links_data,
                                        GDestroyNotify links_destroy)
{
    gchar *arguments[] = { "gtkx-foreign-thread", "--gst-disable-registry-update", NULL };
    gchar **argv = arguments;
    gint argc = 2;
    GtkxForeignPadJob *job = g_new0(GtkxForeignPadJob, 1);
    GstPad *relay_sink;
    GstPad *relay_src;

    gst_init(&argc, &argv);
    job->relay = gst_object_ref_sink(gst_bin_new("relay"));
    relay_sink = gst_pad_new("sink", GST_PAD_SINK);
    relay_src = gst_pad_new("src", GST_PAD_SRC);
    gst_pad_set_event_function_full(relay_sink, event, event_data, event_destroy);
    gst_pad_set_query_function_full(relay_sink, query, query_data, query_destroy);
    gst_pad_set_iterate_internal_links_function_full(relay_sink, links, links_data, links_destroy);
    gst_pad_set_chain_function(relay_sink, relay_buffer);
    gst_element_add_pad(job->relay, relay_sink);
    gst_element_add_pad(job->relay, relay_src);
    job->upstream = gst_object_ref_sink(gst_pad_new("upstream", GST_PAD_SRC));
    job->downstream = gst_object_ref_sink(gst_pad_new("downstream", GST_PAD_SINK));
    gst_pad_set_event_function(job->downstream, count_forwarded_event);
    gst_pad_set_chain_function(job->downstream, count_forwarded_buffer);
    gst_pad_set_query_function(job->downstream, answer_duration);
    gst_pad_link_full(job->upstream, relay_sink, GST_PAD_LINK_CHECK_NOTHING);
    gst_pad_link_full(relay_src, job->downstream, GST_PAD_LINK_CHECK_NOTHING);
    gst_pad_set_active(job->upstream, TRUE);
    gst_pad_set_active(relay_sink, TRUE);
    gst_pad_set_active(relay_src, TRUE);
    gst_pad_set_active(job->downstream, TRUE);
    job->duration = -1;
    g_atomic_int_set(&forwarded_events, 0);
    g_atomic_int_set(&forwarded_buffers, 0);
    job->thread = g_thread_new("gtkx-foreign-pad-job", run_pad_job, job);
    return job;
}

gboolean gtkx_foreign_pad_job_is_done(GtkxForeignPadJob *job)
{
    return g_atomic_int_get(&job->done) != 0;
}

gint gtkx_foreign_pad_job_flow(GtkxForeignPadJob *job)
{
    return job->flow;
}

gboolean gtkx_foreign_pad_job_answered(GtkxForeignPadJob *job)
{
    return job->answered;
}

gint64 gtkx_foreign_pad_job_duration(GtkxForeignPadJob *job)
{
    return job->duration;
}

gint gtkx_foreign_forwarded_events(void)
{
    return g_atomic_int_get(&forwarded_events);
}

gint gtkx_foreign_forwarded_buffers(void)
{
    return g_atomic_int_get(&forwarded_buffers);
}

void gtkx_foreign_pad_job_free(GtkxForeignPadJob *job)
{
    g_thread_join(job->thread);
    gst_element_set_state(job->relay, GST_STATE_NULL);
    gst_pad_set_active(job->upstream, FALSE);
    gst_pad_set_active(job->downstream, FALSE);
    gst_object_unref(job->upstream);
    gst_object_unref(job->downstream);
    gst_object_unref(job->relay);
    g_free(job);
}

static gpointer log_warning(gpointer message)
{
    g_log("GtkxForeignLog", G_LOG_LEVEL_WARNING, "%s", (const gchar *)message);
    g_free(message);
    return NULL;
}

/* Logs a warning in the GtkxForeignLog domain on a new thread, which gtkx_foreign_log_join waits for. */
GThread *gtkx_foreign_log_start(const gchar *message)
{
    main_thread = g_thread_self();
    return g_thread_new("gtkx-foreign-log", log_warning, g_strdup(message));
}

void gtkx_foreign_log_join(GThread *thread)
{
    g_thread_join(thread);
}

static gint caught_warnings;
static guint warning_handler;

static void count_warning(const gchar *domain, GLogLevelFlags level, const gchar *message, gpointer data)
{
    (void)domain;
    (void)level;
    (void)message;
    (void)data;
    g_atomic_int_inc(&caught_warnings);
}

/* Counts the warnings logged in the Gtkx domain on any thread, which then print nothing, until
 * gtkx_foreign_caught_warnings returns how many there were. */
void gtkx_foreign_catch_warnings(void)
{
    g_atomic_int_set(&caught_warnings, 0);
    warning_handler = g_log_set_handler("Gtkx", G_LOG_LEVEL_WARNING, count_warning, NULL);
}

gint gtkx_foreign_caught_warnings(void)
{
    g_log_remove_handler("Gtkx", warning_handler);
    return g_atomic_int_get(&caught_warnings);
}

static GObject *held_object;

static gpointer hold_object(gpointer object)
{
    held_object = g_object_ref(object);
    return NULL;
}

static gpointer release_object(gpointer object)
{
    g_object_unref(object);
    return NULL;
}

/* Takes a reference to `object` on another thread, which gtkx_foreign_release_held gives up on
 * another thread. */
void gtkx_foreign_hold(GObject *object)
{
    g_thread_join(g_thread_new("gtkx-foreign-hold", hold_object, object));
}

void gtkx_foreign_release_held(void)
{
    g_thread_join(g_thread_new("gtkx-foreign-release", release_object, g_steal_pointer(&held_object)));
}
