use std::ptr::NonNull;

use anyhow::Context as _;
use libffi::middle as libffi;
use napi::Env;
use napi::bindgen_prelude::*;
use napi_derive::napi;
use smallvec::SmallVec;

use super::argument_native_result;
use super::bind::FunctionSignature;
use super::reference::ReferenceRequest;
use crate::ffi::closure::{CallbackArgs, ClosureData};
use crate::ffi::codec::{
    ArgumentRangeError, ArgumentTypeError, BytesCodec, Codec, Decoder as _, Encoder as _,
    Ownership, RefCodec, ViewScope,
};
use crate::ffi::{self};
use crate::handle::Handle;
use crate::host::callback_error::CallbackErrorScope;

/// What each reference argument of a call received, in argument order: the decoded value, or what
/// was given in place of a cell.
type Outputs<'e> = SmallVec<[Unknown<'e>; 4]>;

/// The values of a call's arguments: given in order after its options and collector, or produced one at a time
/// by a function that takes an argument's index.
#[derive(Clone, Copy)]
enum Values<'v, 'e> {
    Given(&'v FunctionCallContext<'v>),
    Produced(Function<'e, u32, Unknown<'e>>),
}

fn execute_call<'e>(
    env: &'e Env,
    signature: &FunctionSignature,
    target: &Handle,
    values: Values<'_, 'e>,
    outputs: &mut Outputs<'e>,
) -> anyhow::Result<Unknown<'e>> {
    let _errors = CallbackErrorScope::open(*env);
    let result = execute_call_inner(env, signature, target, values, outputs);
    anyhow::ensure!(
        !CallbackErrorScope::has_error(),
        "A native callback threw an exception"
    );
    result
}

/// Turns the `TypeError` or `RangeError` refusing the value of the argument at an index into the
/// error the call throws.
type ArgumentRejection<'a> = Function<'a, FnArgs<(u32, Unknown<'a>)>, Unknown<'a>>;

/// The argument of a call whose value failed to encode, the context of the error it failed with.
#[derive(Debug)]
struct EncodedArgument {
    index: usize,
    label: String,
}

impl std::fmt::Display for EncodedArgument {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "encoding arg {} of {}", self.index, self.label)
    }
}

/// The error to throw for an argument whose value `error` refuses as of the wrong type or length:
/// what `reject_argument` returns for the argument's index and a `TypeError` or `RangeError` with
/// the refusal's message. `None` for any other error.
fn rejected_argument<'e>(
    env: &'e Env,
    error: &anyhow::Error,
    reject_argument: &ArgumentRejection<'e>,
) -> Option<Result<Unknown<'e>>> {
    let argument = error.downcast_ref::<EncodedArgument>()?;
    let message = error
        .chain()
        .skip(1)
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join(": ");
    let refusal = Error::new(Status::InvalidArg, message);
    let thrown = if error.downcast_ref::<ArgumentTypeError>().is_some() {
        JsTypeError::from(refusal).into_unknown(*env)
    } else if error.downcast_ref::<ArgumentRangeError>().is_some() {
        JsRangeError::from(refusal).into_unknown(*env)
    } else {
        return None;
    };

    Some(
        u32::try_from(argument.index)
            .map_err(|error| Error::from_reason(error.to_string()))
            .and_then(|index| reject_argument.call(FnArgs::from((index, thrown)))),
    )
}

/// The arguments of a call, encoded in order.
type Stashes = SmallVec<[ffi::Stash; 8]>;

/// The number of elements each array argument of a call was encoded with, in argument order.
type Extents = SmallVec<[Option<usize>; 8]>;

fn encode_arguments(
    env: Env,
    signature: &FunctionSignature,
    values: &[Unknown<'_>],
    references: &[Option<ReferenceRequest<'_, '_>>],
    retained: bool,
    stashes: &mut Stashes,
) -> anyhow::Result<Extents> {
    let mut extents: Extents = smallvec::smallvec![None; values.len()];
    for (i, ((codec, &value), reference)) in signature
        .arg_codecs
        .iter()
        .zip(values)
        .zip(references)
        .enumerate()
    {
        let encoded = if signature
            .call_counts
            .iter()
            .any(|count| count.replaces_input() && count.length_index == i)
        {
            Ok(ffi::Stash::Void)
        } else if let Some(reference) = reference {
            reference.prepare(&env, retained).map(|(stash, extent)| {
                extents[i] = extent;
                stash
            })
        } else if let Codec::Array(array) = codec {
            let counted = if retained {
                array.encode_owned_counted(env, value)
            } else {
                array.encode_counted(env, value)
            };
            counted.map(|(stash, extent)| {
                extents[i] = Some(extent);
                stash
            })
        } else if retained {
            codec.encode_owned(&env, value)
        } else {
            codec.encode(&env, value)
        };
        stashes.push(encoded.with_context(|| EncodedArgument {
            index: i,
            label: signature.label.clone(),
        })?);
    }
    for &index in &signature.empty_arrays {
        anyhow::ensure!(
            extents[index] == Some(0),
            "encoding arg {index} of {}: Inline resource items cannot outlive their source values",
            signature.label
        );
    }
    for count in &signature.call_counts {
        let extent = count.call_extent(&extents, &signature.label)?;
        let codec = &signature.arg_codecs[count.length_index];
        stashes[count.length_index] = codec.count_stash(extent).with_context(|| {
            format!("encoding arg {} of {}", count.length_index, signature.label)
        })?;
    }
    for (index, length) in &signature.string_lengths {
        length.check(
            BytesCodec::encoded_text(&stashes[*index])?,
            stashes,
            &signature.label,
        )?;
    }
    Ok(extents)
}

fn execute_call_inner<'e>(
    env: &'e Env,
    signature: &FunctionSignature,
    target: &Handle,
    values: Values<'_, 'e>,
    outputs: &mut Outputs<'e>,
) -> anyhow::Result<Unknown<'e>> {
    let _leases = crate::handle::LeaseScope::open();
    let label = &signature.label;
    let return_codec = &signature.return_codec;
    let arg_codecs = &signature.arg_codecs;
    let subjects = signature
        .match_info
        .as_ref()
        .map(ffi::match_info::SubjectScope::open);

    if let Values::Given(context) = values {
        anyhow::ensure!(
            context.length() - 2 == arg_codecs.len(),
            "{label}: expected {} arguments, received {}",
            arg_codecs.len(),
            context.length() - 2
        );
    }
    let mut parsed_values: SmallVec<[Unknown<'e>; 8]> = SmallVec::new();
    let mut references: SmallVec<[Option<ReferenceRequest<'_, '_>>; 8]> = SmallVec::new();
    for (index, codec) in arg_codecs.iter().enumerate() {
        let value = match &values {
            Values::Given(context) => context.get(index + 2)?,
            Values::Produced(produce) => produce.call(u32::try_from(index)?).map_err(|error| {
                CallbackErrorScope::deliver(*env, error);
                anyhow::anyhow!("Argument production failed")
            })?,
        };
        if let Some(subjects) = &subjects {
            subjects.capture(index, value)?;
        }
        let reference = match codec {
            Codec::Ref(reference)
                if !reference.inner_codec().is_scalar()
                    && !matches!(value.get_type()?, ValueType::Null | ValueType::Undefined) =>
            {
                Some(
                    ReferenceRequest::capture(reference, value)
                        .with_context(|| format!("preparing arg {index} of {label}"))?,
                )
            }
            _ => None,
        };
        parsed_values.push(value);
        references.push(reference);
    }
    let views = signature.view_access.map(ViewScope::open);
    let mut stashes = Stashes::new();
    let extents = encode_arguments(
        *env,
        signature,
        &parsed_values,
        &references,
        signature.completion_index.is_some(),
        &mut stashes,
    )?;
    if let Some(subjects) = &subjects {
        subjects.validate()?;
    }
    if let Some(views) = &views {
        views.seal(*env)?;
    }

    let completion =
        AsyncCompletion::resolve(signature.completion_index, arg_codecs, &stashes, &extents)
            .with_context(|| format!("calling {label}"))?;

    let mut ffi_args: SmallVec<[libffi::Arg<'_>; 8]> =
        SmallVec::with_capacity(signature.native_arg_count);
    for stash in &stashes {
        stash.append_libffi_args(&mut ffi_args);
    }

    anyhow::ensure!(
        signature.native_arg_count == ffi_args.len(),
        "{label}: the call interface declares {} native arguments but {} were marshalled",
        signature.native_arg_count,
        ffi_args.len()
    );

    if !signature.arg_order.is_sorted() {
        ffi_args = signature
            .arg_order
            .iter()
            .map(|&index| ffi_args[index].clone())
            .collect();
    }

    let symbol = libffi::CodePtr(target.begin_function_call()?);
    let called = return_codec.call_cif(&signature.cif, symbol, &ffi_args);
    drop(ffi_args);

    let result = called.with_context(|| format!("calling {label}"))?;
    let restored = views.as_ref().map_or(Ok(()), |views| views.restore(*env));

    commit_pending_transfers(completion.as_ref(), signature, &stashes);

    let return_value = decode_results(env, signature, &parsed_values, &result, &stashes, outputs);

    if let Some(completion) = completion {
        completion.retain(stashes.into_vec());
    }

    restored.with_context(|| format!("restoring the views lent to {label}"))?;

    return_value
}

/// The argument a call wrote its `GError` to, when it failed.
fn written_error_index(signature: &FunctionSignature, stashes: &[ffi::Stash]) -> Option<usize> {
    signature
        .error_index
        .filter(|&index| !RefCodec::written_pointer(&stashes[index]).is_null())
}

/// Gives C the callbacks a call has returned from, which C may keep past it.
///
/// After a call that fails with a `GError`, a callback that runs once and has not run is dropped,
/// and a later call from C does nothing: the JavaScript function and what it captures are
/// released, while the native record C was given stays alive and inert for the life of the
/// process. Such a call returns the callback's fallback value, releases the arguments C gives it
/// ownership of, and empties its outputs, as a call GTKX cannot run does.
fn commit_pending_transfers(
    completion: Option<&AsyncCompletion>,
    signature: &FunctionSignature,
    stashes: &[ffi::Stash],
) {
    let failed = written_error_index(signature, stashes).is_some();
    for (index, (codec, stash)) in signature.arg_codecs.iter().zip(stashes).enumerate() {
        let releases_with_completion = matches!(
            codec,
            Codec::Callback(callback) if callback.can_release_with_async_completion()
        );

        if releases_with_completion && completion.is_some_and(|value| value.index != index) {
            continue;
        }

        if releases_with_completion {
            stash.retain_forever();
        } else if failed {
            stash.drop_unrun_oneshot();
        }

        stash.disarm_pending_transfer();
    }
}

fn completion_callback(stash: &ffi::Stash) -> anyhow::Result<&ffi::CallbackValue> {
    match stash {
        ffi::Stash::Callback(callback) => Ok(callback),
        _ => anyhow::bail!("the completion callback was marshalled as {stash}"),
    }
}

fn lends_element_buffer(codec: &Codec, stash: &ffi::Stash, extent: Option<usize>) -> bool {
    let borrows_a_buffer = match codec {
        Codec::Array(array) => {
            array.ownership.is_borrowed() && !(extent == Some(0) && array.is_unread_when_empty())
        }
        Codec::Ref(_) | Codec::Buffer(_) => true,
        _ => false,
    };

    borrows_a_buffer && stash.owns_element_buffer()
}

struct AsyncCompletion {
    index: usize,
    data: NonNull<ClosureData>,
}

impl AsyncCompletion {
    fn resolve(
        completion_index: Option<usize>,
        arg_codecs: &[Codec],
        stashes: &[ffi::Stash],
        extents: &[Option<usize>],
    ) -> anyhow::Result<Option<Self>> {
        let Some(index) = completion_index else {
            return Ok(None);
        };
        let stash = stashes
            .get(index)
            .with_context(|| format!("arg {index} takes the completion callback of the call"))?;

        if let Some(data) = completion_callback(stash)?.closure_data() {
            return Ok(Some(Self {
                index,
                data: NonNull::from(data),
            }));
        }

        for (i, (codec, stash)) in arg_codecs.iter().zip(stashes).enumerate() {
            anyhow::ensure!(
                i == index || !lends_element_buffer(codec, stash, extents[i]),
                "arg {i} lends the callee a buffer that is freed when the call returns, and the \
                 completion callback in arg {index} is null, so nothing reports the moment the \
                 callee is done reading it; pass a completion callback"
            );
        }

        Ok(None)
    }

    fn retain(self, mut stashes: Vec<ffi::Stash>) {
        let completion = stashes.remove(self.index);
        let data = unsafe { self.data.as_ref() };

        for stash in stashes {
            data.retain_container(stash);
        }

        drop(completion);
    }
}

fn release_sized_array_return(return_codec: &Codec, result: &ffi::Stash) {
    let Codec::Array(array_codec) = return_codec else {
        return;
    };
    if !array_codec.ownership.is_full() || !array_codec.is_length_bounded() {
        return;
    }
    if let ffi::Stash::Ptr(ptr) = result
        && !ptr.is_null()
    {
        unsafe { glib::ffi::g_free(*ptr) };
    }
}

/// The instance a call is made on, its first argument, when a running callback is lent it and the
/// call lends its result for as long.
fn lent_receiver<'v>(
    signature: &FunctionSignature,
    values: &[Unknown<'v>],
) -> anyhow::Result<Option<&'v Handle>> {
    let Some(&receiver) = values.first() else {
        return Ok(None);
    };
    if !signature.return_codec.is_lent_with_receiver()
        || receiver.get_type()? != ValueType::External
    {
        return Ok(None);
    }
    let receiver = crate::value::read_handle(receiver)?;

    Ok(receiver.is_lent().then_some(receiver))
}

/// Decodes the result of a call. One the call lends for as long as the instance it was made on, and
/// that instance is lent to a running callback, ends when that callback returns.
fn decode_return<'e>(
    env: &'e Env,
    signature: &FunctionSignature,
    values: &[Unknown<'_>],
    result: &ffi::Stash,
    stashes: &[ffi::Stash],
) -> anyhow::Result<Unknown<'e>> {
    let codec = &signature.return_codec;
    let Some(receiver) = lent_receiver(signature, values)? else {
        return codec.decode_with_context(env, result, stashes, &signature.arg_codecs);
    };
    let Some(ptr) = result.as_non_null_ptr("lent result")? else {
        return Ok(crate::value::js_null(env)?);
    };
    // SAFETY: the callee returned `ptr` from the instance `receiver` lends, which keeps it valid
    // until the callback that instance is lent to returns, and the result ends with it.
    let value = unsafe { codec.read_lent_value(env, ptr, "lent result", Ownership::Borrowed) }?;
    crate::value::read_handle(value)?.keep_alive_within(receiver);

    Ok(value)
}

/// The instances a call received as arguments that a record it fills or returns may point into:
/// an object only as the first argument, the instance a method is called on, and a record or
/// fundamental in any position. An object passed further along, such as an asynchronous result or
/// a cancellable, is one the callee only consults. Empty when no such record can point into them.
fn received_handles<'v>(
    signature: &FunctionSignature,
    values: &[Unknown<'v>],
) -> anyhow::Result<SmallVec<[&'v Handle; 4]>> {
    let mut received = SmallVec::new();
    if !signature.keeps_received_alive {
        return Ok(received);
    }
    for (index, (codec, &value)) in signature.arg_codecs.iter().zip(values).enumerate() {
        if codec.is_handle_backed()
            && !codec.is_caller_allocated()
            && (index == 0 || !matches!(codec, Codec::Object(_)))
            && value.get_type()? == ValueType::External
        {
            received.push(crate::value::read_handle(value)?);
        }
    }

    Ok(received)
}

/// Keeps every instance a call received alive for as long as a record it filled or returned
/// exists, when that record can point into them without holding them itself. A record the call
/// filled in storage the caller provided, or returned without a copy, also ends when a record it
/// received is released.
fn keep_received_alive(
    codec: &Codec,
    value: Unknown<'_>,
    received: &[&Handle],
) -> anyhow::Result<()> {
    if received.is_empty()
        || !codec.may_borrow_pointers()
        || value.get_type()? != ValueType::External
    {
        return Ok(());
    }
    let dependent = crate::value::read_handle(value)?;
    for owner in received {
        if codec.is_caller_allocated() || dependent.is_borrowed() {
            dependent.keep_alive_within(owner);
        } else {
            dependent.keep_alive(owner);
        }
    }

    Ok(())
}

/// Passes the release of a struct the callee filled in storage the caller allocated to the struct's
/// free function, which also frees what the callee stored in it, as `gst_rtsp_transport_parse`
/// stores copies of strings.
fn release_filled_storage(codec: &Codec, value: Unknown<'_>) -> anyhow::Result<()> {
    if let Codec::Struct(codec) = codec
        && let Some(free_fn) = codec.free_fn()?
        && value.get_type()? == ValueType::External
    {
        crate::value::read_handle(value)?.release_struct_with(free_fn);
    }

    Ok(())
}

/// Adds what each reference argument received to `outputs`, and returns the instances the call
/// received once every record it filled or wrote out keeps them alive.
fn decode_outputs<'env>(
    env: &'env Env,
    signature: &FunctionSignature,
    values: &[Unknown<'env>],
    stashes: &[ffi::Stash],
    outputs: &mut Outputs<'env>,
) -> anyhow::Result<SmallVec<[&'env Handle; 4]>> {
    let arg_codecs = &signature.arg_codecs;
    let (received, mut first_error) = match received_handles(signature, values) {
        Ok(received) => (received, None),
        Err(error) => (SmallVec::new(), Some(error)),
    };

    for (i, (codec, &value)) in arg_codecs.iter().zip(values).enumerate() {
        let decoded = match codec {
            Codec::Ref(reference) if reference.has_cell(value)? => codec
                .decode_with_context(env, &stashes[i], stashes, arg_codecs)
                .and_then(|output| {
                    keep_received_alive(reference.inner_codec(), output, &received)?;
                    outputs.push(output);
                    Ok(())
                }),
            Codec::Ref(_) => {
                outputs.push(value);
                Ok(())
            }
            _ if codec.is_caller_allocated() => release_filled_storage(codec, value)
                .and_then(|()| keep_received_alive(codec, value, &received)),
            _ => Ok(()),
        };
        if let Err(error) = decoded
            && first_error.is_none()
        {
            first_error = Some(error);
        }
    }

    first_error.map_or(Ok(received), Err)
}

/// Adds what a call wrote to `outputs`, and returns its result, which keeps alive the instances the
/// call received when it is a record that can point into them. After a call that failed, only the
/// `GError` it wrote is read.
fn decode_results<'env>(
    env: &'env Env,
    signature: &FunctionSignature,
    values: &[Unknown<'env>],
    result: &ffi::Stash,
    stashes: &[ffi::Stash],
    outputs: &mut Outputs<'env>,
) -> anyhow::Result<Unknown<'env>> {
    if let Some(error_index) = written_error_index(signature, stashes) {
        return decode_failure(env, signature, error_index, values, stashes, outputs);
    }

    let return_codec = &signature.return_codec;
    let received = decode_outputs(env, signature, values, stashes, outputs);
    let return_value = decode_return(env, signature, values, result, stashes)
        .with_context(|| format!("decoding return value of {}", signature.label));
    release_sized_array_return(return_codec, result);

    let return_value = return_value?;
    keep_received_alive(return_codec, return_value, &received?)?;
    Ok(return_value)
}

/// Adds to `outputs` the `GError` a failed call wrote at `error_index` and the unset value of every
/// other output, and returns the unset value of its result. A match info is still decoded, since
/// `GLib` creates one however the match ends. A record in storage the caller allocated keeps the
/// instances the call received alive, and is released as storage alone.
fn decode_failure<'env>(
    env: &'env Env,
    signature: &FunctionSignature,
    error_index: usize,
    values: &[Unknown<'env>],
    stashes: &[ffi::Stash],
    outputs: &mut Outputs<'env>,
) -> anyhow::Result<Unknown<'env>> {
    let received = received_handles(signature, values)?;

    for (index, (codec, &value)) in signature.arg_codecs.iter().zip(values).enumerate() {
        match codec {
            Codec::Ref(reference)
                if index == error_index
                    || matches!(reference.inner_codec(), Codec::MatchInfo(_)) =>
            {
                outputs.push(codec.decode(env, &stashes[index])?);
            }
            Codec::Ref(reference) => outputs.push(reference.inner_codec().unset_value(env)?),
            _ if codec.is_caller_allocated() && value.get_type()? == ValueType::External => {
                crate::value::read_handle(value)?.release_storage_only();
                keep_received_alive(codec, value, &received)?;
            }
            _ => {}
        }
    }

    signature.return_codec.unset_value(env)
}

/// The property `name` of the options of a call, when they and it are given.
fn option<T: FromNapiValue + ValidateNapiValue>(
    options: Unknown<'_>,
    name: &str,
) -> Result<Option<T>> {
    Option::<Object<'_>>::from_unknown(options)?.map_or(Ok(None), |options| {
        options.get_named_property::<Option<T>>(name)
    })
}

fn call_bound<'e>(
    env: &'e Env,
    signature: &FunctionSignature,
    target: &Handle,
    context: &FunctionCallContext<'_>,
) -> Result<Unknown<'e>> {
    let options: Unknown<'e> = context.get(0)?;
    let collect = if signature
        .arg_codecs
        .iter()
        .any(|codec| matches!(codec, Codec::Ref(_)))
    {
        Option::<Function<'e, CallbackArgs, Unknown<'e>>>::from_unknown(context.get(1)?)?
    } else {
        None
    };
    let produce = if context.length() - 2 == signature.arg_codecs.len() {
        None
    } else {
        option::<Function<'e, u32, Unknown<'e>>>(options, "produce")?
    };
    let values = produce.map_or(Values::Given(context), Values::Produced);
    let mut outputs = Outputs::new();
    let result = execute_call(env, signature, target, values, &mut outputs);
    if let Err(error) = &result
        && let Some(reject) = option::<ArgumentRejection<'e>>(options, "rejectArgument")?
        && let Some(rejection) = rejected_argument(env, error, &reject)
    {
        env.throw(rejection?)?;
        return Err(Error::new(Status::PendingException, format!("{error:#}")));
    }
    let result = argument_native_result(*env, "FFI call", result)?;
    match collect {
        Some(collect) => collect.call(CallbackArgs(
            std::iter::once(result)
                .chain(outputs)
                .map(|value| value.raw())
                .collect(),
        )),
        _ => Ok(result),
    }
}

/// Binds a compiled signature to the executable handle `target` and returns the function that calls
/// it, `(options, collect, ...values)`, which checks the handle's lifetime on every call and
/// returns the callee's result. `values` are the arguments in order; a reference to an integer,
/// bigint or float is given its seed in place of a cell, null for zeroed storage, and is given no
/// cell when the value is undefined. `options.produce`, given in place of them, normalizes the
/// arguments in order, and each reference seed is retained before it is asked for the next one;
/// native buffers are prepared after all arguments are normalized. When the signature has reference
/// arguments and `collect` is given, the call returns what `collect` returns given the callee's
/// result and then, for each reference argument in order, the value its cell received, or what was
/// given in place of a cell. After a call that sets its `GError`, the result and every output but
/// the error and a match info are zero for a number and null for any other type. A value refused as
/// of the wrong type or length throws what `options.rejectArgument` returns for the argument's index
/// and the `TypeError` or `RangeError` that refuses it. A signature that cannot be called throws
/// here.
#[napi(catch_unwind, ts_return_type = "BoundFunction")]
pub fn bind_call<'env>(
    env: &'env Env,
    #[napi(ts_arg_type = "ExternalObject<FunctionSignature>")] signature: Unknown<'env>,
    #[napi(ts_arg_type = "ExternalObject<Handle>")] target: Unknown<'env>,
) -> Result<Function<'env, Unknown<'env>, sys::napi_value>> {
    let signature = crate::value::read_external::<FunctionSignature>(signature)?.clone();
    let target = crate::value::read_handle(target)?.clone();
    signature.ensure_callable()?;
    let name = signature.label.clone();
    env.create_function_from_closure(&name, move |context| {
        let env = *context.env;
        call_bound(&env, &signature, &target, &context).map(|value| value.raw())
    })
}
