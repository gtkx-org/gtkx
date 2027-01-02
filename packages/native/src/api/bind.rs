use std::cell::OnceCell;
use std::ops::Deref;
use std::rc::Rc;

use libffi::middle::{Builder, Cif, Type};
use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::api::descriptor::CompiledDescriptor;
use crate::ffi::closure::{HandedArg, OutputStorage};
use crate::ffi::codec::{
    ArrayCount, CallbackScope, Codec, Encoder as _, StringLength, ViewAccess,
    empty_array_arguments, validate_call_signature, validate_callback_signature,
};
use crate::ffi::match_info::MatchInfoPlan;
use crate::value::External;

#[derive(Clone)]
pub struct FunctionSignature(Rc<FunctionPlan>);

impl FromNapiValue for FunctionSignature {
    unsafe fn from_napi_value(env: sys::napi_env, value: sys::napi_value) -> Result<Self> {
        let value = unsafe { Unknown::from_napi_value(env, value)? };
        crate::value::read_external::<Self>(value).cloned()
    }
}

pub struct FunctionPlan {
    pub(crate) label: String,
    pub(crate) arg_codecs: Vec<Codec>,
    pub(crate) return_codec: Codec,
    pub(crate) cif: Cif,
    pub(crate) native_arg_count: usize,
    pub(crate) arg_order: Vec<usize>,
    pub(crate) user_data_index: Option<usize>,
    pub(crate) can_throw: bool,
    /// The argument a call that can fail writes its `GError` to.
    pub(crate) error_index: Option<usize>,
    /// The argument holding the one-shot callback that reports a call's completion, which keeps
    /// the memory the call was given until it runs.
    pub(crate) completion_index: Option<usize>,
    /// The return word of a callback call that cannot run JavaScript.
    pub(crate) fallback_return: u64,
    /// The argument a callback call that cannot run JavaScript returns, with the ownership its C
    /// caller passed it with, instead of `fallback_return`.
    pub(crate) fallback_arg_index: Option<usize>,
    /// The argument that holds the values of the signal emission a call is for.
    pub(crate) emission_values_index: Option<usize>,
    /// The return word a callback that can throw reports a thrown error with, zero when absent.
    pub(crate) error_return: Option<u64>,
    /// The return word that tells the C caller of a callback that the call failed.
    pub(crate) failure_return: Option<u64>,
    /// Whether the C caller of a callback reads the result without checking for null.
    pub(crate) is_return_required: bool,
    pub(crate) match_info: Option<MatchInfoPlan>,
    pub(crate) view_access: Option<ViewAccess>,
    /// Whether a record the call fills or returns can point into an instance the call receives,
    /// which then stays alive for as long as that record.
    pub(crate) keeps_received_alive: bool,
    /// The element counts a call takes from the arrays it encodes.
    pub(crate) call_counts: Vec<ArrayCount>,
    /// The element counts a callback takes from the arrays it returns and writes back.
    pub(crate) callback_counts: Vec<ArrayCount>,
    /// The storage a callback's C caller provides for the outputs written through a reference.
    pub(crate) reference_outputs: Vec<OutputStorage>,
    /// The storage a callback's C caller provides for the records the callback fills.
    pub(crate) record_outputs: Vec<OutputStorage>,
    /// The string arguments a call checks lengths against, with the arguments holding those lengths.
    pub(crate) string_lengths: Vec<(usize, StringLength)>,
    /// The arguments that a call takes only as an empty array.
    pub(crate) empty_arrays: Vec<usize>,
    /// The arguments whose values a callback's C caller transfers, which
    /// [`FunctionSignature::ensure_callback`] resolves.
    pub(crate) handed_args: OnceCell<Vec<HandedArg>>,
    call_error: Option<String>,
    callback_error: Option<String>,
}

impl FunctionSignature {
    pub(crate) fn ensure_callable(&self) -> Result<()> {
        if self.can_throw {
            return Err(Error::from_reason(
                "A callback signature with an implicit error argument cannot be called",
            ));
        }
        if let Some(plan) = &self.match_info {
            plan.validate(&self.arg_codecs)
                .map_err(|error| Error::from_reason(error.to_string()))?;
        }
        match &self.call_error {
            Some(error) => Err(Error::from_reason(error.clone())),
            None => Ok(()),
        }
    }

    /// Checks that the signature can be a callback's, and resolves what the C caller of such a
    /// callback transfers with its arguments.
    pub(crate) fn ensure_callback(&self) -> Result<()> {
        if let Some(error) = &self.callback_error {
            return Err(Error::from_reason(error.clone()));
        }
        self.handed_args.get_or_init(|| HandedArg::resolve(self));
        Ok(())
    }
}

impl Deref for FunctionSignature {
    type Target = FunctionPlan;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl std::fmt::Debug for FunctionSignature {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("FunctionSignature")
            .field("label", &self.label)
            .finish_non_exhaustive()
    }
}

/// Callback-specific interpretation of a signature's arguments and error result.
#[napi(object, object_to_js = false)]
#[derive(Clone, Copy)]
pub struct CallbackOptions {
    pub user_data_index: Option<u32>,
    pub can_throw: Option<bool>,
    /// The integer a call returns when it is skipped instead of running JavaScript, zero when
    /// absent.
    pub fallback_return: Option<f64>,
    /// The argument a call returns when it is skipped instead of running JavaScript, as a filter
    /// that lets its item through does. The argument and the return value must hold an instance
    /// of the same type with the same ownership.
    pub fallback_arg_index: Option<u32>,
    /// The argument that holds the values of the signal emission a call is for, the emitter first.
    /// A call for an emitter whose wrapper was collected is skipped.
    pub emission_values_index: Option<u32>,
    /// The integer a call that can throw returns when its JavaScript throws, zero when absent.
    pub error_return: Option<i32>,
    /// The integer that tells the C caller that the call failed, where zero also stands for `false`
    /// and null. A call that returns it without throwing sets an error.
    pub failure_return: Option<i32>,
    /// Whether the C caller reads the result without checking for null. A virtual function that
    /// transfers an object and is called without running JavaScript, as on an instance whose wrapper
    /// was collected, or that throws then returns the object it last returned on that instance, for
    /// as long as that object exists. One that transfers a `GBytes` returns an empty one.
    pub is_return_required: Option<bool>,
}

/// The native argument positions of the values encoded by the descriptors, including callback
/// data and destroy arguments. A variadic fixed count is expressed after this expansion.
#[napi(object, object_to_js = false)]
pub struct CallLayout {
    pub arg_order: Vec<u32>,
    pub fixed_arg_count: Option<u32>,
    /// The descriptor of the output reference a call that can fail writes its `GError` to.
    pub error_index: Option<u32>,
    /// The descriptor of the one-shot callback that reports a call's completion, which keeps the
    /// memory the call was given until it runs.
    pub completion_index: Option<u32>,
}

fn build_arg_types(arg_codecs: &[Codec]) -> Vec<Type> {
    let mut arg_types = Vec::with_capacity(arg_codecs.len());
    for codec in arg_codecs {
        codec.append_ffi_arg_types(&mut arg_types);
    }
    arg_types
}

fn validate_argument_order(layout: CallLayout, count: usize) -> Result<Vec<usize>> {
    if layout.arg_order.len() != count {
        return Err(Error::from_reason(
            "Argument order must contain every native argument",
        ));
    }
    let mut seen = vec![false; count];
    let mut order = Vec::with_capacity(count);
    for index in layout.arg_order {
        let index = index as usize;
        let slot = seen.get_mut(index).ok_or_else(|| {
            Error::from_reason("Argument order index exceeds the native signature")
        })?;
        if std::mem::replace(slot, true) {
            return Err(Error::from_reason("Argument order indices must be unique"));
        }
        order.push(index);
    }
    if layout
        .fixed_arg_count
        .is_some_and(|fixed| fixed as usize > count)
    {
        return Err(Error::from_reason(
            "fixedArgCount exceeds the number of native arguments",
        ));
    }
    Ok(order)
}

/// Refuses a variadic callback, and an error index that matches no output reference to a record of
/// a call. Returns the argument a call that can fail writes its `GError` to.
fn validate_layout(
    layout: &CallLayout,
    arg_codecs: &[Codec],
    is_callback: bool,
) -> Result<Option<usize>> {
    if is_callback && layout.fixed_arg_count.is_some() {
        return Err(Error::from_reason(
            "A callback cannot have a variadic signature",
        ));
    }
    let error_index = layout.error_index.map(|index| index as usize);
    if error_index.is_some_and(|index| {
        is_callback
            || !matches!(
                arg_codecs.get(index),
                Some(Codec::Ref(reference)) if reference.inner_codec().is_handle_backed()
            )
    }) {
        return Err(Error::from_reason(
            "The error index must name an output reference to a record of a call",
        ));
    }
    Ok(error_index)
}

/// Refuses a completion index that matches no one-shot callback argument.
fn completion_index(layout: &CallLayout, arg_codecs: &[Codec]) -> Result<Option<usize>> {
    let Some(index) = layout.completion_index.map(|index| index as usize) else {
        return Ok(None);
    };
    if !matches!(arg_codecs.get(index), Some(Codec::Callback(callback)) if callback.scope == CallbackScope::Async)
    {
        return Err(Error::from_reason(format!(
            "arg {index} must hold a one-shot callback to retain the call's memory"
        )));
    }
    Ok(Some(index))
}

/// The return word a callback reports a thrown error with, when its options give one.
fn error_return_word(
    callback: Option<&CallbackOptions>,
    return_codec: &Codec,
) -> Result<Option<u64>> {
    return_word(
        callback.and_then(|options| options.error_return),
        return_codec,
    )
}

/// The return word a callback reports a failure with, when its options give one.
fn failure_return_word(
    callback: Option<&CallbackOptions>,
    return_codec: &Codec,
) -> Result<Option<u64>> {
    return_word(
        callback.and_then(|options| options.failure_return),
        return_codec,
    )
}

/// The word that returns an integer, where zero also stands for `false` and null.
fn return_word(value: Option<i32>, return_codec: &Codec) -> Result<Option<u64>> {
    match (value, return_codec) {
        (None, _) => Ok(None),
        (Some(0), _) => Ok(Some(0)),
        (Some(value), Codec::Integer(kind)) => kind.return_word(f64::from(value)).map(Some),
        (Some(value), Codec::BigInt(kind)) => kind.return_word(i128::from(value)).map(Some),
        (Some(_), _) => Err(anyhow::anyhow!(
            "A callback error or failure return other than zero requires an integer return type"
        )),
    }
    .map_err(|error| Error::from_reason(error.to_string()))
}

/// The word a skipped call returns. Refuses a fallback return of a callback that returns no integer.
fn fallback_return_word(callback: Option<&CallbackOptions>, return_codec: &Codec) -> Result<u64> {
    match (
        callback.and_then(|options| options.fallback_return),
        return_codec,
    ) {
        (None, _) => Ok(0),
        (Some(value), Codec::Integer(kind)) => kind
            .return_word(value)
            .map_err(|error| Error::from_reason(error.to_string())),
        (Some(_), _) => Err(Error::from_reason(
            "A callback fallback return requires an integer return type",
        )),
    }
}

/// Refuses a fallback argument index of a callback whose argument or return value holds no
/// instance.
fn fallback_arg_index(
    callback: Option<&CallbackOptions>,
    arg_codecs: &[Codec],
    return_codec: &Codec,
) -> Result<Option<usize>> {
    let index = callback
        .and_then(|options| options.fallback_arg_index)
        .map(|index| index as usize);
    if index.is_some_and(|index| {
        !return_codec.is_handle_backed()
            || !arg_codecs.get(index).is_some_and(Codec::is_handle_backed)
    }) {
        return Err(Error::from_reason(
            "A callback fallback argument requires an argument and a return value that hold an \
             instance",
        ));
    }
    Ok(index)
}

/// Refuses an emission values index of a callback whose argument is no array.
fn emission_values_index(
    callback: Option<&CallbackOptions>,
    arg_codecs: &[Codec],
) -> Result<Option<usize>> {
    let index = callback
        .and_then(|options| options.emission_values_index)
        .map(|index| index as usize);
    if index.is_some_and(|index| !matches!(arg_codecs.get(index), Some(Codec::Array(_)))) {
        return Err(Error::from_reason(
            "The emission values of a callback must be an array argument",
        ));
    }
    Ok(index)
}

/// Refuses a required return of a callback that transfers neither an object, on an instance that
/// can keep it, nor a `GBytes`.
fn is_return_required(
    callback: Option<&CallbackOptions>,
    arg_codecs: &[Codec],
    return_codec: &Codec,
) -> Result<bool> {
    let is_required = callback
        .and_then(|options| options.is_return_required)
        .unwrap_or(false);
    let can_replace = match return_codec {
        Codec::Object(object) => {
            object.ownership.is_full() && matches!(arg_codecs.first(), Some(Codec::Object(_)))
        }
        Codec::Boxed(boxed) => boxed.ownership.is_full() && boxed.type_name == "GBytes",
        _ => false,
    };
    if is_required && !can_replace {
        return Err(Error::from_reason(
            "A required return must transfer an object from a virtual function, or a GBytes",
        ));
    }
    Ok(is_required)
}

pub(crate) fn prepare(
    label: String,
    arg_codecs: Vec<Codec>,
    return_codec: Codec,
    mut layout: CallLayout,
    callback: Option<CallbackOptions>,
) -> Result<FunctionSignature> {
    let can_throw = callback
        .as_ref()
        .and_then(|options| options.can_throw)
        .unwrap_or(false);
    let user_data_index = callback
        .as_ref()
        .and_then(|options| options.user_data_index)
        .map(|index| index as usize);
    let fallback_return = fallback_return_word(callback.as_ref(), &return_codec)?;
    let fallback_arg_index = fallback_arg_index(callback.as_ref(), &arg_codecs, &return_codec)?;
    let emission_values_index = emission_values_index(callback.as_ref(), &arg_codecs)?;
    let error_return = error_return_word(callback.as_ref(), &return_codec)?;
    let failure_return = failure_return_word(callback.as_ref(), &return_codec)?;
    let is_return_required = is_return_required(callback.as_ref(), &arg_codecs, &return_codec)?;
    if user_data_index.is_some_and(|index| index >= arg_codecs.len()) {
        return Err(Error::from_reason(
            "Callback user data index exceeds its argument descriptors",
        ));
    }
    let error_index = validate_layout(&layout, &arg_codecs, callback.is_some())?;
    let completion_index = completion_index(&layout, &arg_codecs)?;
    let call_error = validate_call_signature(&arg_codecs, &return_codec)
        .err()
        .map(|error| error.to_string());
    let callback_error = if layout.fixed_arg_count.is_some() {
        Some("A callback cannot have a variadic signature".to_owned())
    } else {
        validate_callback_signature(&arg_codecs, &return_codec)
            .err()
            .map(|error| error.to_string())
    };
    if let Some(error) = if callback.is_some() {
        &callback_error
    } else {
        &call_error
    } {
        return Err(Error::from_reason(error.clone()));
    }
    let mut arg_types = build_arg_types(&arg_codecs);
    if can_throw {
        let error_index = u32::try_from(arg_types.len())
            .map_err(|_| Error::from_reason("The signature has too many native arguments"))?;
        layout.arg_order.push(error_index);
        arg_types.push(Type::pointer());
    }
    let native_arg_count = arg_types.len();
    let fixed_arg_count = layout.fixed_arg_count;
    let arg_order = validate_argument_order(layout, native_arg_count)?;
    let arg_types: Vec<Type> = arg_order
        .iter()
        .map(|&index| arg_types[index].clone())
        .collect();
    let return_type = return_codec.libffi_type();
    let cif = match fixed_arg_count {
        Some(fixed) => Cif::new_variadic(arg_types, fixed as usize, return_type),
        None => Builder::new().res(return_type).args(arg_types).into_cif(),
    };
    let match_info = MatchInfoPlan::compile(&arg_codecs, &return_codec);
    let view_access = ViewAccess::of_call(&arg_codecs);
    let keeps_received_alive =
        return_codec.may_borrow_pointers() || arg_codecs.iter().any(Codec::writes_borrowing_record);
    let call_counts = ArrayCount::for_call(&arg_codecs);
    let callback_counts = ArrayCount::for_callback(&arg_codecs, &return_codec);
    let reference_outputs = OutputStorage::references(&arg_codecs);
    let record_outputs = OutputStorage::records(&arg_codecs);
    let string_lengths = StringLength::for_call(&arg_codecs);
    let empty_arrays = empty_array_arguments(&arg_codecs);

    Ok(FunctionSignature(Rc::new(FunctionPlan {
        label,
        arg_codecs,
        return_codec,
        cif,
        native_arg_count,
        arg_order,
        user_data_index,
        can_throw,
        error_index,
        completion_index,
        fallback_return,
        fallback_arg_index,
        emission_values_index,
        error_return,
        failure_return,
        is_return_required,
        match_info,
        view_access,
        keeps_received_alive,
        call_counts,
        callback_counts,
        reference_outputs,
        record_outputs,
        string_lengths,
        empty_arrays,
        handed_args: OnceCell::new(),
        call_error,
        callback_error,
    })))
}

/// Validates compiled descriptors for calls and callbacks and prepares their shared ABI/CIF
/// without resolving a call target. `layout` supplies the native argument ordering and expanded
/// variadic fixed count.
#[napi(catch_unwind)]
pub fn bind_function(
    #[napi(ts_arg_type = "Array<ExternalObject<CompiledDescriptor>>")] arg_descriptors: Vec<
        CompiledDescriptor,
    >,
    #[napi(ts_arg_type = "ExternalObject<CompiledDescriptor>")]
    return_descriptor: CompiledDescriptor,
    label: String,
    layout: CallLayout,
    callback: Option<CallbackOptions>,
) -> Result<External<FunctionSignature>> {
    let arg_codecs = arg_descriptors
        .into_iter()
        .map(CompiledDescriptor::into_codec)
        .collect();
    let return_codec = return_descriptor.into_codec();
    let signature = prepare(label, arg_codecs, return_codec, layout, callback)?;
    Ok(External::new(signature))
}
