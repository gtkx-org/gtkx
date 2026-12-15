#include <glib-object.h>

typedef gint (*GtkxIntCallback)(gint);

typedef struct {
    GObject parent_instance;
    GtkxIntCallback callback;
    GtkxIntCallback write_only_callback;
    guint id;
    gboolean invoke_before_set;
    guint fail_next_set;
    gboolean invoke_during_get;
    gboolean invoke_on_every_get;
    gboolean emitting_nested;
    guint nested_return_id;
} GtkxCallbackObject;

typedef struct {
    GObjectClass parent_class;
} GtkxCallbackObjectClass;

typedef void (*GtkxObjectVisitor)(GtkxCallbackObject **object);

static guint next_id;
static GHashTable *finalized;
static GtkxCallbackObject *held;
static guint return_object_signal;
static guint return_full_object_signal;

G_DEFINE_TYPE(GtkxCallbackObject, gtkx_callback_object, G_TYPE_OBJECT)

static void gtkx_callback_object_set_property(GObject *object, guint property_id,
                                             const GValue *value, GParamSpec *pspec)
{
    GtkxCallbackObject *self = (GtkxCallbackObject *)object;

    if (property_id == 1 || property_id == 2) {
        GtkxIntCallback *callback = property_id == 1 ? &self->callback : &self->write_only_callback;
        guint failure = self->fail_next_set;
        self->fail_next_set = 0;
        if (failure == 1) {
            g_critical("fixture callback setter failed before storing");
            return;
        }
        if (self->invoke_before_set && *callback != NULL) {
            self->invoke_before_set = FALSE;
            (*callback)(0);
        }
        *callback = (GtkxIntCallback)g_value_get_pointer(value);
        if (failure == 2) {
            g_critical("fixture callback setter failed after storing");
        }
    } else {
        G_OBJECT_WARN_INVALID_PROPERTY_ID(object, property_id, pspec);
    }
}

static void gtkx_callback_object_get_property(GObject *object, guint property_id,
                                             GValue *value, GParamSpec *pspec)
{
    GtkxCallbackObject *self = (GtkxCallbackObject *)object;

    if (property_id == 1) {
        GtkxIntCallback callback = self->callback;
        if ((self->invoke_during_get || self->invoke_on_every_get) && callback != NULL) {
            self->invoke_during_get = FALSE;
            callback(0);
        }
        g_value_set_pointer(value, callback);
    } else {
        G_OBJECT_WARN_INVALID_PROPERTY_ID(object, property_id, pspec);
    }
}

static void gtkx_callback_object_finalize(GObject *object)
{
    GtkxCallbackObject *self = (GtkxCallbackObject *)object;

    g_hash_table_add(finalized, GUINT_TO_POINTER(self->id));
    G_OBJECT_CLASS(gtkx_callback_object_parent_class)->finalize(object);
}

static gboolean discard_return_object(GSignalInvocationHint *hint, GValue *accumulated,
                                      const GValue *returned, gpointer data)
{
    (void)hint;
    (void)accumulated;
    (void)returned;
    (void)data;
    return TRUE;
}

static void gtkx_callback_object_class_init(GtkxCallbackObjectClass *klass)
{
    GObjectClass *object_class = G_OBJECT_CLASS(klass);

    finalized = g_hash_table_new(g_direct_hash, g_direct_equal);
    object_class->set_property = gtkx_callback_object_set_property;
    object_class->get_property = gtkx_callback_object_get_property;
    object_class->finalize = gtkx_callback_object_finalize;
    return_object_signal = g_signal_new("return-object-borrowed", G_TYPE_FROM_CLASS(klass),
                                        G_SIGNAL_RUN_LAST, 0, g_signal_accumulator_first_wins,
                                        NULL, NULL, G_TYPE_OBJECT, 0);
    return_full_object_signal = g_signal_new("return-object-full", G_TYPE_FROM_CLASS(klass),
                                             G_SIGNAL_RUN_LAST, 0, g_signal_accumulator_first_wins,
                                             NULL, NULL, G_TYPE_OBJECT, 0);
    g_signal_new("return-object-unregistered", G_TYPE_FROM_CLASS(klass),
                 G_SIGNAL_RUN_LAST, 0, g_signal_accumulator_first_wins,
                 NULL, NULL, G_TYPE_OBJECT, 0);
    g_signal_new("return-object-last", G_TYPE_FROM_CLASS(klass),
                 G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL, G_TYPE_OBJECT, 0);
    g_signal_new("return-object-discard", G_TYPE_FROM_CLASS(klass),
                 G_SIGNAL_RUN_LAST, 0, discard_return_object, NULL, NULL, G_TYPE_OBJECT, 0);
    g_signal_new("return-object-reentrant", G_TYPE_FROM_CLASS(klass),
                 G_SIGNAL_RUN_LAST, 0, NULL, NULL, NULL, G_TYPE_OBJECT, 0);
    g_object_class_install_property(object_class, 1,
        g_param_spec_pointer("callback", "Callback", "Stored integer callback",
                             G_PARAM_READWRITE | G_PARAM_CONSTRUCT));
    g_object_class_install_property(object_class, 2,
        g_param_spec_pointer("write-only-callback", "Write-only callback", "Stored integer callback",
                             G_PARAM_WRITABLE));
}

static void gtkx_callback_object_init(GtkxCallbackObject *self)
{
    self->callback = NULL;
    self->id = ++next_id;
}

GtkxCallbackObject *gtkx_callback_object_new(GtkxIntCallback callback)
{
    GtkxCallbackObject *self = g_object_new(gtkx_callback_object_get_type(), NULL);
    self->callback = callback;
    return self;
}

GObject *gtkx_callback_object_emit_return_object(GtkxCallbackObject *self, gboolean full)
{
    GObject *result = NULL;
    g_signal_emit(self, full ? return_full_object_signal : return_object_signal, 0, &result);
    return result;
}

static GObject *reemit_return_object(GtkxCallbackObject *self, gpointer data)
{
    (void)data;
    if (!self->emitting_nested) {
        GObject *result = NULL;
        self->emitting_nested = TRUE;
        g_signal_emit_by_name(self, "return-object-reentrant", &result);
        self->emitting_nested = FALSE;
        self->nested_return_id = result == NULL ? 0 : ((GtkxCallbackObject *)result)->id;
    }
    return NULL;
}

gulong gtkx_callback_object_connect_reentrant(GtkxCallbackObject *self)
{
    return g_signal_connect(self, "return-object-reentrant", G_CALLBACK(reemit_return_object), NULL);
}

guint gtkx_callback_object_nested_return_id(GtkxCallbackObject *self)
{
    return self->nested_return_id;
}

GObject *gtkx_callback_object_invoke_closure(GClosure *closure, GObject *source, gboolean boxed)
{
    GValue argument = G_VALUE_INIT;
    GValue result = G_VALUE_INIT;
    GObject *object;

    if (boxed) {
        g_value_init(&argument, G_TYPE_BYTES);
        g_value_take_boxed(&argument, g_bytes_new_static("test", 4));
    } else {
        g_value_init(&argument, G_TYPE_OBJECT);
        g_value_set_object(&argument, source);
    }
    g_value_init(&result, G_TYPE_OBJECT);
    g_closure_invoke(closure, &result, 1, &argument, GINT_TO_POINTER(1));
    object = g_value_dup_object(&result);
    g_value_unset(&argument);
    g_value_unset(&result);
    return object;
}

guint gtkx_callback_object_id(GtkxCallbackObject *self)
{
    return self->id;
}

gboolean gtkx_callback_object_was_finalized(guint id)
{
    return g_hash_table_contains(finalized, GUINT_TO_POINTER(id));
}

gint gtkx_callback_object_invoke(GtkxCallbackObject *self, gint value)
{
    return self->callback == NULL ? -1 : self->callback(value);
}

gint gtkx_callback_object_invoke_write_only(GtkxCallbackObject *self, gint value)
{
    return self->write_only_callback == NULL ? -1 : self->write_only_callback(value);
}

void gtkx_callback_object_invoke_during_next_get(GtkxCallbackObject *self)
{
    self->invoke_during_get = TRUE;
}

void gtkx_callback_object_invoke_on_every_get(GtkxCallbackObject *self)
{
    self->invoke_on_every_get = TRUE;
}

void gtkx_callback_object_invoke_before_next_set(GtkxCallbackObject *self)
{
    self->invoke_before_set = TRUE;
}

void gtkx_callback_object_fail_next_set(GtkxCallbackObject *self, gboolean after_store)
{
    self->fail_next_set = after_store ? 2 : 1;
}

void gtkx_callback_object_hold(GtkxCallbackObject *self)
{
    g_set_object(&held, self);
}

void gtkx_callback_object_release(void)
{
    g_clear_object(&held);
}

gint gtkx_callback_object_invoke_held(gint value)
{
    return held == NULL ? -1 : gtkx_callback_object_invoke(held, value);
}

guint gtkx_callback_object_held_id(void)
{
    return held == NULL ? 0 : held->id;
}

void gtkx_callback_object_visit_held(GtkxObjectVisitor visit)
{
    visit(&held);
}

typedef struct {
    gint ref_count;
    gint value;
} GtkxSharedBox;

typedef void (*GtkxSharedBoxCallback)(GtkxSharedBox *box);

typedef gboolean (*GtkxSharedBoxVisitor)(GtkxSharedBox **box, guint index);

static guint shared_boxes_alive;
static GtkxSharedBox *shared_box_list[3];

static GtkxSharedBox *gtkx_shared_box_ref(GtkxSharedBox *self)
{
    g_atomic_int_inc(&self->ref_count);
    return self;
}

static void gtkx_shared_box_unref(GtkxSharedBox *self)
{
    if (g_atomic_int_dec_and_test(&self->ref_count)) {
        shared_boxes_alive--;
        g_free(self);
    }
}

G_DEFINE_BOXED_TYPE(GtkxSharedBox, gtkx_shared_box, gtkx_shared_box_ref, gtkx_shared_box_unref)

GtkxSharedBox *gtkx_shared_box_new(gint value)
{
    GtkxSharedBox *box = g_new0(GtkxSharedBox, 1);

    box->ref_count = 1;
    box->value = value;
    shared_boxes_alive++;
    return box;
}

gint gtkx_shared_box_lend(GtkxSharedBoxCallback callback, gint value)
{
    GtkxSharedBox *box = gtkx_shared_box_new(value);
    gint kept;

    callback(box);
    kept = box->ref_count - 1;
    box->value = -value;
    gtkx_shared_box_unref(box);
    return kept;
}

gint gtkx_shared_box_value(GtkxSharedBox *box)
{
    return box->value;
}

gint gtkx_shared_box_ref_count(GtkxSharedBox *box)
{
    return box->ref_count;
}

typedef struct {
    gint *value;
} GtkxSharedBoxView;

void gtkx_shared_box_view(GtkxSharedBox *box, GtkxSharedBoxView *view)
{
    view->value = &box->value;
}

gint gtkx_shared_box_view_value(GtkxSharedBoxView *view)
{
    return *view->value;
}

guint gtkx_shared_boxes_alive(void)
{
    return shared_boxes_alive;
}

void gtkx_shared_box_list_fill(void)
{
    for (guint index = 0; index < G_N_ELEMENTS(shared_box_list); index++) {
        shared_box_list[index] = gtkx_shared_box_new((gint)index);
    }
}

void gtkx_shared_box_list_visit(GtkxSharedBoxVisitor visit)
{
    for (guint index = 0; index < G_N_ELEMENTS(shared_box_list); index++) {
        if (shared_box_list[index] != NULL && !visit(&shared_box_list[index], index)) {
            return;
        }
    }
}

gint gtkx_shared_box_list_value(guint index)
{
    return shared_box_list[index] == NULL ? -1 : shared_box_list[index]->value;
}

gint gtkx_shared_box_list_ref_count(guint index)
{
    return shared_box_list[index] == NULL ? 0 : shared_box_list[index]->ref_count;
}

void gtkx_shared_box_list_clear(void)
{
    for (guint index = 0; index < G_N_ELEMENTS(shared_box_list); index++) {
        g_clear_pointer(&shared_box_list[index], gtkx_shared_box_unref);
    }
}

typedef struct {
    gint value;
    const gchar *label;
} GtkxListMeta;

typedef gboolean (*GtkxListMetaVisitor)(GtkxSharedBox *owner, GtkxListMeta **meta, guint index);

static GtkxListMeta *meta_list[3];

void gtkx_meta_list_fill(void)
{
    for (guint index = 0; index < G_N_ELEMENTS(meta_list); index++) {
        meta_list[index] = g_new0(GtkxListMeta, 1);
        meta_list[index]->value = (gint)index;
        meta_list[index]->label = "meta";
    }
}

gboolean gtkx_meta_list_visit(GtkxSharedBox *owner, GtkxListMetaVisitor visit)
{
    for (guint index = 0; index < G_N_ELEMENTS(meta_list); index++) {
        GtkxListMeta *meta = meta_list[index];
        gboolean more;

        if (meta == NULL) {
            continue;
        }

        more = visit(owner, &meta, index);
        if (meta == NULL) {
            if (owner->ref_count != 1) {
                return FALSE;
            }
            g_clear_pointer(&meta_list[index], g_free);
        }
        if (!more) {
            return FALSE;
        }
    }
    return TRUE;
}

GtkxListMeta *gtkx_meta_list_get(guint index)
{
    return meta_list[index];
}

gint gtkx_meta_value(GtkxListMeta *meta)
{
    return meta->value;
}

gint gtkx_meta_list_value(guint index)
{
    return meta_list[index] == NULL ? -1 : meta_list[index]->value;
}

void gtkx_meta_list_clear(void)
{
    for (guint index = 0; index < G_N_ELEMENTS(meta_list); index++) {
        g_clear_pointer(&meta_list[index], g_free);
    }
}

typedef struct {
    GObject parent_instance;
    GClosure *closure;
} GtkxClosureHook;

typedef struct {
    GObjectClass parent_class;
} GtkxClosureHookClass;

static GClosure *kept_closure;

G_DEFINE_TYPE(GtkxClosureHook, gtkx_closure_hook, G_TYPE_OBJECT)

static void gtkx_closure_hook_set_property(GObject *object, guint property_id, const GValue *value,
                                           GParamSpec *pspec)
{
    GtkxClosureHook *self = (GtkxClosureHook *)object;

    if (property_id == 1) {
        g_clear_pointer(&self->closure, g_closure_unref);
        self->closure = g_value_dup_boxed(value);
    } else {
        G_OBJECT_WARN_INVALID_PROPERTY_ID(object, property_id, pspec);
    }
}

static void gtkx_closure_hook_finalize(GObject *object)
{
    GtkxClosureHook *self = (GtkxClosureHook *)object;

    g_clear_pointer(&self->closure, g_closure_unref);
    G_OBJECT_CLASS(gtkx_closure_hook_parent_class)->finalize(object);
}

static void gtkx_closure_hook_class_init(GtkxClosureHookClass *klass)
{
    GObjectClass *object_class = G_OBJECT_CLASS(klass);

    object_class->set_property = gtkx_closure_hook_set_property;
    object_class->finalize = gtkx_closure_hook_finalize;
    g_object_class_install_property(object_class, 1,
        g_param_spec_boxed("closure", "Closure", "Closure the hook runs", G_TYPE_CLOSURE,
                           G_PARAM_WRITABLE | G_PARAM_CONSTRUCT));
}

static void gtkx_closure_hook_init(GtkxClosureHook *self)
{
    (void)self;
}

static gint invoke_closure_with_int(GClosure *closure, GObject *source, gint value)
{
    GValue arguments[2] = { G_VALUE_INIT, G_VALUE_INIT };
    GValue result = G_VALUE_INIT;
    gint answer;

    g_value_init(&arguments[0], G_TYPE_OBJECT);
    g_value_set_object(&arguments[0], source);
    g_value_init(&arguments[1], G_TYPE_INT);
    g_value_set_int(&arguments[1], value);
    g_value_init(&result, G_TYPE_INT);
    g_closure_invoke(closure, &result, 2, arguments, NULL);
    answer = g_value_get_int(&result);
    g_value_unset(&arguments[0]);
    g_value_unset(&arguments[1]);
    g_value_unset(&result);
    return answer;
}

gint gtkx_closure_hook_run(GtkxClosureHook *self, gint value)
{
    return self->closure == NULL ? -1 : invoke_closure_with_int(self->closure, G_OBJECT(self), value);
}

void gtkx_closure_keep(GClosure *closure)
{
    g_clear_pointer(&kept_closure, g_closure_unref);
    kept_closure = closure;
}

gint gtkx_closure_run_kept(GObject *source, gint value)
{
    return kept_closure == NULL ? -1 : invoke_closure_with_int(kept_closure, source, value);
}

void gtkx_closure_release_kept(void)
{
    g_clear_pointer(&kept_closure, g_closure_unref);
}

typedef GClosure *(*GtkxClosureFactory)(GClosure **fallback);

static GClosure *made_closures[2];

/* Asks the factory for a closure as its result and another as its output, both transferred in
 * full. A sinking caller adopts each the way GtkBuilder adopts what a scope returns, by taking a
 * reference and sinking it, and drops only that reference later. */
void gtkx_closure_make(GtkxClosureFactory factory, gboolean sinks)
{
    made_closures[0] = factory(&made_closures[1]);
    for (guint index = 0; sinks && index < G_N_ELEMENTS(made_closures); index++) {
        g_closure_ref(made_closures[index]);
        g_closure_sink(made_closures[index]);
    }
}

gint gtkx_closure_run_made(guint index, GObject *source, gint value)
{
    return invoke_closure_with_int(made_closures[index], source, value);
}

void gtkx_closure_release_made(void)
{
    for (guint index = 0; index < G_N_ELEMENTS(made_closures); index++) {
        g_clear_pointer(&made_closures[index], g_closure_unref);
    }
}

static guint floating_closure_calls;
static gboolean floating_closure_finalized;

static void count_floating_closure_call(GObject *source, GParamSpec *pspec, gpointer data)
{
    (void)source;
    (void)pspec;
    (void)data;
    floating_closure_calls++;
}

static void mark_floating_closure_finalized(gpointer data, GClosure *closure)
{
    (void)data;
    (void)closure;
    floating_closure_finalized = TRUE;
}

/* Returns a new floating closure, as gtk_builder_create_closure does: C documents the result as
 * (transfer floating), which GIR records as transfer none, and a GIR that leaves the result
 * unannotated records as transfer full, as gi_marshalling_tests_gclosure_return's does. The
 * closure counts the notify emissions it is connected to. */
GClosure *gtkx_closure_new_floating(void)
{
    GClosure *closure = g_cclosure_new(G_CALLBACK(count_floating_closure_call), NULL, NULL);

    floating_closure_calls = 0;
    floating_closure_finalized = FALSE;
    g_closure_add_finalize_notifier(closure, NULL, mark_floating_closure_finalized);
    return closure;
}

/* Returns a new value that holds a new floating closure, which it releases when unset. */
GValue *gtkx_closure_value_new_floating(void)
{
    GValue *value = g_new0(GValue, 1);

    g_value_init(value, G_TYPE_CLOSURE);
    g_value_take_boxed(value, gtkx_closure_new_floating());
    return value;
}

/* Returns a new list that holds a new floating closure. */
GList *gtkx_closure_list_new_floating(void)
{
    return g_list_prepend(NULL, gtkx_closure_new_floating());
}

guint gtkx_closure_floating_calls(void)
{
    return floating_closure_calls;
}

gboolean gtkx_closure_floating_was_finalized(void)
{
    return floating_closure_finalized;
}
