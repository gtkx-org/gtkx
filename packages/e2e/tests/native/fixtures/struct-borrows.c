#include <glib-object.h>

/* A reference-counted list of numbers. */
typedef struct {
    gint ref_count;
    gint length;
    gint *values;
} GtkxBorrowList;

/* A position in a list, which points into the list without holding a reference to it, as an
 * iterator a caller allocates does. */
typedef struct {
    GtkxBorrowList *list;
    gint index;
} GtkxBorrowIter;

/* A position at an object, which points to the object without holding a reference to it. */
typedef struct {
    GObject *object;
    gint index;
} GtkxBorrowCursor;

/* An entry a holder owns and frees with itself. */
typedef struct {
    gchar *name;
    gint value;
} GtkxBorrowEntry;

typedef struct {
    GtkxBorrowEntry *entry;
} GtkxBorrowHolder;

/* A view of a list's numbers that a caller maps, which holds its own copy of them until it is
 * unmapped, as a mapped buffer holds its data. */
typedef struct {
    GtkxBorrowList *list;
    gint *values;
} GtkxBorrowView;

/* A position in a view, which points into the view without holding it, as a packet points into
 * the buffer it was read from. */
typedef struct {
    GtkxBorrowView *view;
    gint index;
} GtkxBorrowViewIter;

/* The name of an entry, which points into the entry without copying it. */
typedef struct {
    const gchar *name;
} GtkxBorrowName;

static gint lists_freed;
static gint holders_freed;

/* A list of `length` numbers counting up from 10 in steps of 10. */
GtkxBorrowList *gtkx_borrow_list_new(gint length)
{
    GtkxBorrowList *list = g_new0(GtkxBorrowList, 1);

    list->ref_count = 1;
    list->length = length;
    list->values = g_new(gint, length);
    for (gint index = 0; index < length; index++)
        list->values[index] = (index + 1) * 10;

    return list;
}

GtkxBorrowList *gtkx_borrow_list_ref(GtkxBorrowList *list)
{
    list->ref_count++;
    return list;
}

void gtkx_borrow_list_unref(GtkxBorrowList *list)
{
    if (--list->ref_count > 0)
        return;

    g_free(list->values);
    g_free(list);
    lists_freed++;
}

G_DEFINE_BOXED_TYPE(GtkxBorrowList, gtkx_borrow_list, gtkx_borrow_list_ref, gtkx_borrow_list_unref)

GtkxBorrowIter *gtkx_borrow_iter_copy(const GtkxBorrowIter *iter)
{
    return g_memdup2(iter, sizeof *iter);
}

G_DEFINE_BOXED_TYPE(GtkxBorrowIter, gtkx_borrow_iter, gtkx_borrow_iter_copy, g_free)

static GtkxBorrowCursor *gtkx_borrow_cursor_copy(const GtkxBorrowCursor *cursor)
{
    return g_memdup2(cursor, sizeof *cursor);
}

G_DEFINE_BOXED_TYPE(GtkxBorrowCursor, gtkx_borrow_cursor, gtkx_borrow_cursor_copy, g_free)

/* Fills `iter` with the start of `list`, the instance the method is called on. */
void gtkx_borrow_list_get_start(GtkxBorrowList *list, GtkxBorrowIter *iter)
{
    iter->list = list;
    iter->index = 0;
}

/* Fills `iter` with the start of `list`, which the function takes as an argument. */
void gtkx_borrow_iter_init(GtkxBorrowIter *iter, GtkxBorrowList *list)
{
    iter->list = list;
    iter->index = 0;
}

/* A new iterator at the start of `list`. */
GtkxBorrowIter *gtkx_borrow_list_iterate(GtkxBorrowList *list)
{
    GtkxBorrowIter *iter = g_new(GtkxBorrowIter, 1);

    gtkx_borrow_list_get_start(list, iter);
    return iter;
}

/* The next number of the list `iter` walks, or -1 past its end. */
gint gtkx_borrow_iter_next(GtkxBorrowIter *iter)
{
    if (iter->index >= iter->list->length)
        return -1;

    return iter->list->values[iter->index++];
}

gint gtkx_borrow_lists_freed(void)
{
    return lists_freed;
}

/* Fills `cursor` with a position at `object`. */
void gtkx_borrow_object_get_cursor(GObject *object, GtkxBorrowCursor *cursor)
{
    cursor->object = object;
    cursor->index = 0;
}

/* Fills `cursor` with a position at `object` after consulting `consulted`, which it keeps no
 * pointer to. */
void gtkx_borrow_object_get_cursor_consulting(GObject *object, GObject *consulted, GtkxBorrowCursor *cursor)
{
    g_assert(G_IS_OBJECT(consulted));
    gtkx_borrow_object_get_cursor(object, cursor);
}

/* The type name of the object `cursor` points to. */
const gchar *gtkx_borrow_cursor_type_name(GtkxBorrowCursor *cursor)
{
    return G_OBJECT_TYPE_NAME(cursor->object);
}

GtkxBorrowHolder *gtkx_borrow_holder_new(const gchar *name, gint value)
{
    GtkxBorrowHolder *holder = g_new(GtkxBorrowHolder, 1);

    holder->entry = g_new(GtkxBorrowEntry, 1);
    holder->entry->name = g_strdup(name);
    holder->entry->value = value;

    return holder;
}

/* Fills `holder`, which the caller allocates, with a new entry it owns, as a parser fills the record
 * it is given. */
void gtkx_borrow_holder_fill(const gchar *name, gint value, GtkxBorrowHolder *holder)
{
    holder->entry = g_new(GtkxBorrowEntry, 1);
    holder->entry->name = g_strdup(name);
    holder->entry->value = value;
}

void gtkx_borrow_holder_free(GtkxBorrowHolder *holder)
{
    g_free(holder->entry->name);
    g_free(holder->entry);
    g_free(holder);
    holders_freed++;
}

/* A new view of the name of `entry`. */
GtkxBorrowName *gtkx_borrow_entry_get_name(GtkxBorrowEntry *entry)
{
    GtkxBorrowName *name = g_new(GtkxBorrowName, 1);

    name->name = entry->name;
    return name;
}

void gtkx_borrow_name_free(GtkxBorrowName *name)
{
    g_free(name);
}

gint gtkx_borrow_holders_freed(void)
{
    return holders_freed;
}

/* Fills `view` with a copy of the numbers of `list`. */
void gtkx_borrow_view_map(GtkxBorrowList *list, GtkxBorrowView *view)
{
    view->list = list;
    view->values = g_memdup2(list->values, sizeof *list->values * list->length);
}

/* Frees the numbers `view` holds, and leaves it pointing at them, as an unmapped buffer may. */
void gtkx_borrow_view_unmap(GtkxBorrowView *view)
{
    g_free(view->values);
}

/* Fills `view` as `gtkx_borrow_view_map` does, and when `fail` is set frees the numbers again and
 * returns FALSE, leaving `view` pointing at them, as a mapping that fails validation may. */
gboolean gtkx_borrow_view_try_map(GtkxBorrowList *list, gboolean fail, GtkxBorrowView *view)
{
    gtkx_borrow_view_map(list, view);
    if (!fail)
        return TRUE;

    gtkx_borrow_view_unmap(view);
    return FALSE;
}

gint gtkx_borrow_view_get(GtkxBorrowView *view, gint index)
{
    return view->values[index];
}

/* One of a view's numbers, read in place. */
typedef struct {
    gint value;
} GtkxBorrowNumber;

/* Returns the number at `index` in place, as a record a call returns without a copy points into
 * the record it came from. */
GtkxBorrowNumber *gtkx_borrow_view_peek(GtkxBorrowView *view, gint index)
{
    return (GtkxBorrowNumber *) &view->values[index];
}

gint gtkx_borrow_number_get(GtkxBorrowNumber *number)
{
    return number->value;
}

/* Fills `iter` with the start of `view`. */
void gtkx_borrow_view_get_start(GtkxBorrowView *view, GtkxBorrowViewIter *iter)
{
    iter->view = view;
    iter->index = 0;
}

gint gtkx_borrow_view_iter_get(GtkxBorrowViewIter *iter)
{
    return iter->view->values[iter->index];
}
