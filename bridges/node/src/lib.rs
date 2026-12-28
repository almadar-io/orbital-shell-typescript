//! The kernel as a native Node add-on. Every export is the `orbital-wasm` host API (`orbital_wasm::api`)
//! under the name the wasm module gives it, so a host loads either one behind the same ports. Marshalling only: every
//! decision is `orbital_core::embed`'s.

use napi::bindgen_prelude::Error;
use napi::threadsafe_function::{
    ErrorStrategy, ThreadSafeCallContext, ThreadsafeFunction, ThreadsafeFunctionCallMode,
};
use napi::{Env, JsFunction};
use napi_derive::napi;
use orbital_core::embed::wire::{CallSiteWire, Settled};
use orbital_core::js_readable::to_js_readable_json;
use orbital_core::runtime::kernel::schedule::Schedule;
use orbital_core::runtime::os::{OsError, OsOp};
use orbital_core::runtime::os_grants::{EnvSnapshot, OsAnchors, OsGrants};
use orbital_core::runtime::os_host::completion::OsCompletionSink;
use orbital_core::runtime::os_host::{answer_os, OsHandles, OsHost as KernelOsHost};
use orbital_core::runtime::resumable::{CallSite, IoAnswer, IoRequest};
use orbital_core::Value;
use orbital_wasm::api;
use orbital_wasm::stored::{ServerHandle, Slot};

fn js(error: impl std::fmt::Display) -> Error {
    Error::from_reason(error.to_string())
}

/// A server refusal thrown as a JS `Error` in the kernel's one wording, carrying its `code` and `status`, as the wasm
/// module throws it.
fn refused(env: Env, refusal: orbital_core::embed::ServerRefusal) -> Error {
    let thrown = (|| {
        let mut error = env.create_error(js(&refusal))?;
        error.set_named_property("code", env.create_string(refusal.code)?)?;
        error.set_named_property("status", env.create_uint32(u32::from(refusal.status))?)?;
        env.throw(error)
    })();
    match thrown {
        Ok(()) => Error::new(napi::Status::PendingException, refusal.to_string()),
        Err(failed) => failed,
    }
}

fn flight_id(flight: f64) -> napi::Result<u64> {
    if flight.is_finite()
        && flight >= 0.0
        && flight.fract() == 0.0
        && flight <= 9_007_199_254_740_991.0
    {
        Ok(flight as u64)
    } else {
        Err(js(format!("{flight} is not a flight id")))
    }
}

fn millis(ms: f64) -> u64 {
    // saturating: a negative or NaN instant is 0
    ms as u64
}

/// The credentials a `os/send` segment list names, for the host to read before it sends.
#[napi]
pub fn credential_reads(op: String, args_json: String, principal: Option<String>) -> napi::Result<String> {
    api::credential_reads(&op, &args_json, principal.as_deref()).map_err(js)
}

/// `args_json` with each credential segment replaced by the bytes the host read for it.
#[napi]
pub fn resolve_credential_segments(op: String, args_json: String, principal: Option<String>, held_json: String) -> napi::Result<String> {
    api::resolve_credential_segments(&op, &args_json, principal.as_deref(), &held_json).map_err(js)
}

/// Lazy orbital files read from the folder the program was registered from: raw file reads, no decisions.
struct DirLazySource {
    dir: std::path::PathBuf,
}

impl orbital_wasm::LazySource for DirLazySource {
    fn read(&self, file: &str) -> Result<orbital_wasm::LazyProgram, String> {
        let path = self.dir.join(file);
        let text =
            std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        let schema: orbital_wasm::OrbitalSchema =
            serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
        Ok(orbital_wasm::LazyProgram { schema })
    }
}

/// The server role: `start` a request, answer the I/O it asks for, `resume` the flight until it is done.
#[napi]
pub struct Server {
    api: Slot<ServerHandle>,
    schedule: std::sync::Mutex<Option<std::sync::Arc<Schedule>>>,
}

#[napi]
impl Server {
    /// `halves`: `"whole"` or `"split"`, the host's statement of whether another kernel runs the other half (EXEC-TICK-3).
    /// `lazy_dir`: the folder the program's `uses lazy` files sit beside; the kernel loads each on the first dispatch that
    /// reaches it (EXEC-LOAD-2). Absent, a lazy page is the client's to open.
    #[napi(constructor)]
    pub fn new(resolved_schema_json: String, halves: String, lazy_dir: Option<String>) -> napi::Result<Self> {
        let handle = match lazy_dir {
            Some(dir) => ServerHandle::plain_lazy(
                &resolved_schema_json,
                &halves,
                std::sync::Arc::new(DirLazySource { dir: dir.into() }),
            ),
            None => ServerHandle::plain(&resolved_schema_json, &halves),
        };
        Ok(Self {
            api: Slot::new(handle.map_err(js)?),
            schedule: std::sync::Mutex::new(None),
        })
    }

    #[napi]
    pub fn free(&self) {
        self.api.take();
    }

    /// A server holding this one's registered program and none of its session.
    #[napi]
    pub fn fork(&self) -> napi::Result<Server> {
        Ok(Server {
            api: Slot::new(self.api.get().map_err(js)?.fork().map_err(js)?),
            schedule: std::sync::Mutex::new(None),
        })
    }

    #[napi]
    pub fn fork_program(&self, program_json: String) -> napi::Result<Server> {
        Ok(Server {
            api: Slot::new(
                self.api
                    .get()
                    .map_err(js)?
                    .fork_program(&program_json)
                    .map_err(js)?,
            ),
            schedule: std::sync::Mutex::new(None),
        })
    }

    #[napi]
    pub fn os_allows(
        &self,
        requirement_json: String,
        orbital: Option<String>,
    ) -> napi::Result<bool> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .os_allows(&requirement_json, orbital.as_deref())
            .map_err(js)
    }

    #[napi]
    pub fn egress_allows(&self, url: String) -> napi::Result<bool> {
        Ok(self.api.get().map_err(js)?.api().egress_allows(&url))
    }

    #[napi]
    pub fn set_os_anchors(&self, anchors_json: String) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .set_os_anchors(&anchors_json)
            .map_err(js)
    }

    #[napi]
    pub fn os_resolve_args(&self, op: String, args_json: String) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .os_resolve_args(&op, &args_json)
            .map_err(js)
    }

    #[napi]
    pub fn tls_complete(&self, key: String, outcome_json: String) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .tls_complete(&key, &outcome_json)
            .map_err(js)
    }

    #[napi]
    pub fn start(&self, env: Env, orbital: String, request_json: String) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .start(&orbital, &request_json)
            .map_err(|refusal| refused(env, refusal))
    }

    /// [`Self::start`] as a caller the request does not describe: core's `RequestCaller` as JSON.
    #[napi]
    pub fn start_as(&self, env: Env, orbital: String, request_json: String, caller_json: String) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .start_as(&orbital, &request_json, &caller_json)
            .map_err(|refusal| refused(env, refusal))
    }

    #[napi]
    pub fn browser_completion_payload(&self, trait_name: String, payload_json: String) -> napi::Result<String> {
        self.api.get().map_err(js)?.api().browser_completion_payload(&trait_name, &payload_json).map_err(js)
    }

    #[napi]
    pub fn route_requests(&self, route_path: String) -> napi::Result<String> {
        self.api.get().map_err(js)?.api().route_requests(&route_path).map_err(js)
    }

    #[napi]
    pub fn browser_runs(&self, trait_name: String) -> napi::Result<bool> {
        Ok(self.api.get().map_err(js)?.api().browser_runs(&trait_name))
    }

    #[napi]
    pub fn drop_held_payload(&self, held_payload: f64) -> napi::Result<bool> {
        Ok(self.api.get().map_err(js)?.api().embedded().drop_held_payload(flight_id(held_payload)?))
    }

    #[napi]
    pub fn live_items(&self, response_json: String, client_id: Option<String>) -> napi::Result<String> {
        self.api.get().map_err(js)?.api().live_items(&response_json, client_id.as_deref()).map_err(js)
    }

    #[napi]
    pub fn live_message_item(&self, trait_name: String, event: String, payload_json: String, client_id: Option<String>, ran_as_ref: Option<String>) -> napi::Result<String> {
        self.api.get().map_err(js)?.api().live_message_item(&trait_name, &event, &payload_json, client_id.as_deref(), ran_as_ref.as_deref()).map_err(js)
    }

    #[napi]
    pub fn live_items_completion(&self, ran_json: String, response_json: String, client_id: Option<String>) -> napi::Result<String> {
        self.api.get().map_err(js)?.api().live_items_completion(&ran_json, &response_json, client_id.as_deref()).map_err(js)
    }

    #[napi]
    pub fn open_live_stream(&self, client: String, since: Option<String>) -> napi::Result<f64> {
        self.api.get().map_err(js)?.api().open_live_stream(&client, since.as_deref()).map(|id| id as f64).map_err(js)
    }

    #[napi]
    pub fn live_stream_next(&self, id: f64) -> napi::Result<String> {
        self.api.get().map_err(js)?.api().live_stream_next(flight_id(id)?).map_err(js)
    }

    #[napi]
    pub fn close_live_stream(&self, id: f64) -> napi::Result<bool> {
        Ok(self.api.get().map_err(js)?.api().close_live_stream(flight_id(id)?))
    }

    #[napi]
    pub fn live_publish(&self, item_json: String) -> napi::Result<String> {
        self.api.get().map_err(js)?.api().live_publish(&item_json).map_err(js)
    }

    #[napi]
    pub fn live_release(&self, item_json: String) -> napi::Result<String> {
        self.api.get().map_err(js)?.api().live_release(&item_json).map_err(js)
    }

    #[napi]
    pub fn live_direct_answered(&self, delta_json: String) -> napi::Result<String> {
        self.api.get().map_err(js)?.api().live_direct_answered(&delta_json).map_err(js)
    }

    #[napi]
    pub fn start_client(&self, orbital: String, request_json: String) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .start_client(&orbital, &request_json)
            .map_err(js)
    }

    #[napi]
    pub fn live_item_for_client(
        &self,
        item_json: String,
        client_id: Option<String>,
    ) -> napi::Result<Option<String>> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .live_item_for_client(&item_json, client_id.as_deref())
            .map_err(js)
    }

    #[napi]
    pub fn dispatch_stream(&self) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .dispatch_stream()
            .map_err(js)
    }

    #[napi]
    pub fn resume(&self, env: Env, flight: f64, replies_json: String) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .resume(flight_id(flight)?, &replies_json)
            .map_err(|refusal| refused(env, refusal))
    }

    #[napi]
    pub fn next(&self, env: Env) -> napi::Result<String> {
        self.api.get().map_err(js)?.next().map_err(|refusal| refused(env, refusal))
    }

    #[napi]
    pub fn holds_process(&self, flight: f64) -> napi::Result<bool> {
        Ok(self.api.get().map_err(js)?.holds_process(flight_id(flight)?))
    }

    #[napi]
    pub fn open_session_stream(&self, client: String) -> napi::Result<f64> {
        Ok(self.api.get().map_err(js)?.open_session_stream(&client) as f64)
    }

    #[napi]
    pub fn close_session_stream(&self, id: f64) -> napi::Result<bool> {
        Ok(self
            .api
            .get()
            .map_err(js)?
            .close_session_stream(flight_id(id)?))
    }

    #[napi]
    pub fn resolve_rows(
        &self,
        env: Env,
        ref_json: String,
        client_id: Option<String>,
    ) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .resolve_rows(&ref_json, client_id.as_deref())
            .map_err(|refusal| refused(env, refusal))
    }

    #[napi]
    pub fn read_entity_rows(
        &self,
        env: Env,
        entity: String,
        viewer_json: Option<String>,
    ) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .read_entity_rows(&entity, viewer_json.as_deref())
            .map_err(|refusal| refused(env, refusal))
    }

    #[napi]
    pub fn resume_resolve(&self, env: Env, flight: f64, replies_json: String) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .resume_resolve(flight_id(flight)?, &replies_json)
            .map_err(|refusal| refused(env, refusal))
    }

    /// `on_ready()` once resolve `flight`, which awaited no host request, has the reply it is parked on (the kernel's wake); `false` when none waits as `flight`.
    #[napi]
    pub fn resolve_ready(&self, env: Env, flight: f64, on_ready: JsFunction) -> napi::Result<bool> {
        let mut tsfn: ThreadsafeFunction<(), ErrorStrategy::Fatal> =
            on_ready.create_threadsafe_function(0, |_ctx: ThreadSafeCallContext<()>| Ok(Vec::<napi::JsUnknown>::new()))?;
        tsfn.unref(&env)?;
        Ok(self.api.get().map_err(js)?.when_resolve_ready(
            flight_id(flight)?,
            Box::new(move || {
                let _ = tsfn.call((), ThreadsafeFunctionCallMode::NonBlocking);
            }),
        ))
    }

    /// `told()` on the event loop each time `next` has something to take (the kernel's wake); it keeps no loop alive.
    #[napi]
    pub fn on_ready(&self, env: Env, told: JsFunction) -> napi::Result<()> {
        let mut tsfn: ThreadsafeFunction<(), ErrorStrategy::Fatal> =
            told.create_threadsafe_function(0, |_ctx: ThreadSafeCallContext<()>| Ok(Vec::<napi::JsUnknown>::new()))?;
        tsfn.unref(&env)?;
        self.api.get().map_err(js)?.api().on_ready(std::sync::Arc::new(move || {
            let _ = tsfn.call((), ThreadsafeFunctionCallMode::NonBlocking);
        }));
        Ok(())
    }

    #[napi]
    pub fn abandon(&self, flight: f64) -> napi::Result<bool> {
        Ok(self.api.get().map_err(js)?.abandon(flight_id(flight)?))
    }

    #[napi]
    pub fn in_flight(&self) -> napi::Result<u32> {
        Ok(self.api.get().map_err(js)?.api().in_flight() as u32)
    }

    #[napi]
    pub fn get_state(&self, trait_name: String, entity_id: Option<String>) -> napi::Result<String> {
        Ok(self
            .api
            .get()
            .map_err(js)?
            .api()
            .get_state(&trait_name, entity_id.as_deref()))
    }

    #[napi]
    pub fn set_managed_program(&self, program_json: String) -> napi::Result<()> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .set_managed_program(&program_json)
            .map_err(js)
    }

    #[napi]
    pub fn mount(&self, traits_json: String) -> napi::Result<()> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .mount(&traits_json)
            .map_err(js)
    }

    #[napi]
    pub fn boot_requests(&self, side: String) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .boot_requests(&side)
            .map_err(js)
    }

    #[napi]
    pub fn end_keyed_ask(&self, site_json: String, key: String) -> napi::Result<()> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .end_keyed_ask(&site_json, &key)
            .map_err(js)
    }

    #[napi]
    pub fn completion_request(&self, completion_json: String) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .completion_request(&completion_json)
            .map_err(js)
    }

    #[napi]
    pub fn route_mounts(&self, route_path: String) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .route_mounts(&route_path)
            .map_err(js)
    }

    #[napi]
    pub fn page_circuit(
        &self,
        page: Option<String>,
        route: Option<String>,
    ) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .page_circuit(page.as_deref(), route.as_deref())
            .map_err(js)
    }

    /// One question about the registered program (a `ContractQuery` as JSON): its answer as JSON.
    #[napi]
    pub fn contract_query(&self, query_json: String) -> napi::Result<String> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .contract_query(&query_json)
            .map_err(js)
    }

    #[napi]
    pub fn remount(&self, traits_json: String) -> napi::Result<()> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .remount(&traits_json)
            .map_err(js)
    }

    #[napi]
    pub fn load_lazy_files(&self, files: Vec<String>, resolved_schema_jsons: Vec<String>) -> napi::Result<String> {
        self.api.get().map_err(js)?.api().load_lazy_files(&files, &resolved_schema_jsons).map_err(js)
    }

    #[napi]
    pub fn set_capabilities(
        &self,
        entity_type: String,
        query_json: String,
        write_json: String,
    ) -> napi::Result<()> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .set_capabilities(&entity_type, &query_json, &write_json)
            .map_err(js)
    }

    #[napi]
    pub fn mount_client(
        &self,
        client: String,
        orbital: String,
        traits_json: String,
    ) -> napi::Result<()> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .mount_client(&client, &orbital, &traits_json)
            .map_err(js)
    }

    #[napi]
    pub fn unmount_client(
        &self,
        client: String,
        orbital: String,
        traits_json: String,
    ) -> napi::Result<()> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .unmount_client(&client, &orbital, &traits_json)
            .map_err(js)
    }

    #[napi]
    pub fn release_client(&self, client: String) -> napi::Result<()> {
        self.api.get().map_err(js)?.api().release_client(&client);
        Ok(())
    }

    #[napi]
    pub fn set_unconnected_session_expiry(&self, expiry_ms: Option<f64>) -> napi::Result<()> {
        self.api
            .get()
            .map_err(js)?
            .api()
            .set_unconnected_session_expiry(expiry_ms.map(millis));
        Ok(())
    }

    #[napi]
    pub fn wake(&self, now_ms: f64) -> napi::Result<String> {
        self.api.get().map_err(js)?.api().wake(millis(now_ms)).map_err(js)
    }

    #[napi]
    pub fn drive_due(&self, now_ms: f64) -> napi::Result<String> {
        self.api.get().map_err(js)?.api().drive_due(millis(now_ms)).map_err(js)
    }

    /// `answered(answer, failure)` on the event loop once the kernel has the delivery's answer. This thread answers the
    /// kernel's asks, so it never waits for one.
    #[napi]
    pub fn inbound_hold(&self, hold_json: String, now_ms: f64, answered: JsFunction) -> napi::Result<()> {
        let tsfn: ThreadsafeFunction<Result<String, String>, ErrorStrategy::Fatal> = answered.create_threadsafe_function(0, |ctx: ThreadSafeCallContext<Result<String, String>>| {
            let env = ctx.env;
            Ok(match ctx.value {
                Ok(answer) => vec![env.create_string(&answer)?.into_unknown(), env.get_undefined()?.into_unknown()],
                Err(failure) => vec![env.get_undefined()?.into_unknown(), env.create_string(&failure)?.into_unknown()],
            })
        })?;
        let heard = Box::new(move |answer: Result<String, String>| {
            let _ = tsfn.call(answer, ThreadsafeFunctionCallMode::NonBlocking);
        });
        self.api.get().map_err(js)?.api().inbound_hold(&hold_json, millis(now_ms), heard).map_err(js)
    }

    #[napi]
    pub fn inbound_settle(&self, settle_json: String, now_ms: f64) -> napi::Result<()> {
        self.api.get().map_err(js)?.api().inbound_settle(&settle_json, millis(now_ms)).map_err(js)
    }

    #[napi]
    pub fn next_wake_in_ms(&self, now_ms: f64) -> napi::Result<Option<f64>> {
        Ok(self.api.get().map_err(js)?.api().next_wake_in_ms(millis(now_ms)).map(|ms| ms as f64))
    }

    #[napi]
    pub fn set_stateful(&self, stateful: bool) -> napi::Result<()> {
        self.api.get().map_err(js)?.api().set_stateful(stateful);
        Ok(())
    }

    #[napi]
    pub fn pending_background_ticks(&self) -> napi::Result<String> {
        self.api.get().map_err(js)?.api().pending_background_ticks().map_err(js)
    }

    #[napi]
    pub fn declares_ticks(&self) -> napi::Result<bool> {
        Ok(self.api.get().map_err(js)?.api().declares_ticks())
    }

    #[napi]
    pub fn tick_pause(&self) -> napi::Result<()> {
        self.api.get().map_err(js)?.api().tick_pause();
        Ok(())
    }

    #[napi]
    pub fn tick_resume(&self) -> napi::Result<()> {
        self.api.get().map_err(js)?.api().tick_resume();
        Ok(())
    }

    #[napi]
    pub fn tick_paused(&self) -> napi::Result<bool> {
        Ok(self.api.get().map_err(js)?.api().tick_paused())
    }

    /// Record the order this server's processes start their messages (EXEC-CONC-2): the kernel follows a one-slot
    /// picking schedule that runs free, the canonical schedule every host reports (host twins, G-CROSS-993).
    #[napi]
    pub fn record_schedule(&self) -> napi::Result<()> {
        let schedule = Schedule::new();
        schedule.pick_runnables();
        schedule.run_free();
        self.api
            .get()
            .map_err(js)?
            .api()
            .embedded()
            .kernel()
            .follow_schedule(schedule.clone(), "program");
        *self.schedule.lock().map_err(js)? = Some(schedule);
        Ok(())
    }

    /// The messages the processes started since `record_schedule`, in order, as `RecordedEntry` JSON.
    #[napi]
    pub fn recorded_schedule(&self) -> napi::Result<String> {
        let held = self.schedule.lock().map_err(js)?;
        let schedule = held
            .as_ref()
            .ok_or_else(|| js("recordSchedule was not called on this server"))?;
        serde_json::to_string(&schedule.recorded()).map_err(js)
    }

    #[napi]
    pub fn last_error(&self) -> napi::Result<String> {
        Ok(self.api.get().map_err(js)?.api().last_error())
    }
}

type Completion = (String, String, String);

fn settled_json(outcome: Result<Value, OsError>) -> String {
    let settled: Settled<Value, OsError> = outcome.into();
    to_js_readable_json(&settled).unwrap_or_else(|message| {
        serde_json::json!({ "error": { "kind": "io", "message": message } }).to_string()
    })
}

/// Hands each completion the kernel's `os_host` produces to the host's callback as `(key, kind, json)`, `kind` being
/// `complete`, `message` or `ended`; the host owns the call site of each key and what it fires.
struct JsSink(ThreadsafeFunction<Completion, ErrorStrategy::Fatal>);

impl JsSink {
    fn tell(&self, key: &str, kind: &str, json: String) {
        let _ = self.0.call(
            (key.to_string(), kind.to_string(), json),
            ThreadsafeFunctionCallMode::NonBlocking,
        );
    }
}

impl OsCompletionSink for JsSink {
    fn complete(&self, _: &CallSite, key: &str, outcome: Result<Value, OsError>) {
        self.tell(key, "complete", settled_json(outcome));
    }

    fn message(&self, _: &CallSite, key: &str, event: Value) {
        self.tell(key, "message", settled_json(Ok(event)));
    }

    fn ended(&self, _: &CallSite, key: &str) {
        self.tell(key, "ended", "null".to_string());
    }
}

fn anchors_of(json: &str) -> Result<OsAnchors, String> {
    let wire: serde_json::Value =
        serde_json::from_str(json).map_err(|e| format!("anchors_json: {e}"))?;
    let path = |name: &str| {
        wire.get(name)
            .and_then(serde_json::Value::as_str)
            .map(std::path::PathBuf::from)
    };
    let mut env = Vec::new();
    if let Some(pairs) = wire.get("env").and_then(serde_json::Value::as_object) {
        for (name, value) in pairs {
            let text = value
                .as_str()
                .ok_or_else(|| format!("anchors_json: env {name} is not text"))?;
            env.push((name.clone(), text.to_string()));
        }
    }
    Ok(OsAnchors {
        home: path("home"),
        start: path("start"),
        exe_dir: path("exeDir"),
        exe: path("exe"),
        env: EnvSnapshot::from_pairs(env),
        ..OsAnchors::default()
    })
}

/// The `os/` answerer of the native kernel: `orbital-core`'s `os_host`, answering under the grants a `Server` holds. The
/// handles it opens (fds, sockets, processes) live as long as this object; a keyed ask completes through the callback.
#[napi]
pub struct OsHost {
    handles: std::sync::Arc<OsHandles>,
}

#[napi]
impl OsHost {
    /// `anchors_json`: where `~/` and `./` paths resolve (the `Server.setOsAnchors` shape). `on_completion(key, kind, json)`:
    /// a deferred keyed ask finished (`complete`), a stream produced an event (`message`) or ended (`ended`).
    #[napi(constructor)]
    pub fn new(env: Env, anchors_json: String, on_completion: JsFunction) -> napi::Result<Self> {
        let anchors = anchors_of(&anchors_json).map_err(js)?;
        let mut tsfn: ThreadsafeFunction<Completion, ErrorStrategy::Fatal> = on_completion
            .create_threadsafe_function(0, |ctx: ThreadSafeCallContext<Completion>| {
                Ok(vec![
                    ctx.env.create_string(&ctx.value.0)?,
                    ctx.env.create_string(&ctx.value.1)?,
                    ctx.env.create_string(&ctx.value.2)?,
                ])
            })?;
        tsfn.unref(&env)?;
        let handles = std::sync::Arc::new(OsHandles {
            anchors,
            ..OsHandles::default()
        });
        handles
            .completions
            .set_sink(std::sync::Arc::new(JsSink(tsfn)));
        Ok(Self { handles })
    }

    /// One `os/` ask, under the grants of `orbital` in `server`, answered on the libuv thread pool so a blocking op
    /// (`os/wait`, `os/recv`) never stalls the event loop: a promise of a `Settled<value, OsError>` as JSON.
    #[napi(ts_return_type = "Promise<string>")]
    pub fn answer(
        &self,
        server: &Server,
        op: String,
        args_json: String,
        orbital: Option<String>,
    ) -> napi::Result<napi::bindgen_prelude::AsyncTask<AnswerTask>> {
        let request = os_request(&op, &args_json, None, None, orbital.clone())?;
        let grants = self.grants(server, orbital.as_deref())?;
        Ok(napi::bindgen_prelude::AsyncTask::new(AnswerTask {
            handles: std::sync::Arc::clone(&self.handles),
            grants,
            request,
        }))
    }

    /// A keyed ask from the call site `site_json` (a `CallSiteWire`): `{"deferred":true}` when it runs in the background
    /// and completes through the callback, else the in-place `Settled` answer (a stream answers once, then messages).
    #[napi]
    pub fn answer_keyed(
        &self,
        server: &Server,
        op: String,
        args_json: String,
        key: String,
        site_json: String,
        orbital: Option<String>,
    ) -> napi::Result<String> {
        let request = os_request(
            &op,
            &args_json,
            Some(key),
            Some(&site_json),
            orbital.clone(),
        )?;
        self.ask(server, &request, orbital.as_deref())
    }

    /// Drop the pending completion of `key`, or stop its stream; `false` when none is open.
    #[napi]
    pub fn cancel(&self, key: String) -> bool {
        self.handles.cancel_completion(&key)
    }

    /// Close every handle this host holds.
    #[napi]
    pub fn close(&self) {
        self.handles.close_all();
    }

    fn grants(&self, server: &Server, orbital: Option<&str>) -> napi::Result<OsGrants> {
        Ok(server
            .api
            .get()
            .map_err(js)?
            .api()
            .embedded()
            .os_grants_for(orbital))
    }

    fn ask(
        &self,
        server: &Server,
        request: &IoRequest,
        orbital: Option<&str>,
    ) -> napi::Result<String> {
        let grants = self.grants(server, orbital)?;
        answered_json(&self.handles, &grants, request)
    }
}

fn answered_json(handles: &OsHandles, grants: &OsGrants, request: &IoRequest) -> napi::Result<String> {
    let host = KernelOsHost {
        grants,
        handles,
        secrets: None,
    };
    match answer_os(Some(&host), request) {
        IoAnswer::Os(answer) => Ok(settled_json(answer.map(|secret| secret.into_inner()))),
        IoAnswer::ServiceDeferred => Ok(r#"{"deferred":true}"#.to_string()),
        other => Err(js(format!("an os ask answered as {other:?}"))),
    }
}

/// One unkeyed `os/` ask run off the event loop: it holds what it answers from, never the `Server`.
pub struct AnswerTask {
    handles: std::sync::Arc<OsHandles>,
    grants: OsGrants,
    request: IoRequest,
}

impl napi::Task for AnswerTask {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> napi::Result<String> {
        answered_json(&self.handles, &self.grants, &self.request)
    }

    fn resolve(&mut self, _env: Env, output: String) -> napi::Result<String> {
        Ok(output)
    }
}

fn os_request(
    op: &str,
    args_json: &str,
    key: Option<String>,
    site_json: Option<&str>,
    orbital: Option<String>,
) -> napi::Result<IoRequest> {
    let op = OsOp::from_name(op).ok_or_else(|| js(format!("{op} is not an os operation")))?;
    let args: Vec<Value> =
        orbital_core::json_value::parse_deep_json(args_json, "args_json").map_err(js)?;
    let site = match site_json {
        Some(text) => Some(CallSite::from(
            orbital_core::json_value::parse_deep_json::<CallSiteWire>(text, "site_json")
                .map_err(js)?,
        )),
        None => None,
    };
    Ok(IoRequest::Os {
        op,
        args,
        key,
        site,
        principal: None,
        orbital,
    })
}

#[napi]
pub fn install_language(bundle_json: String) -> napi::Result<()> {
    api::install_language(&bundle_json).map_err(js)
}

#[napi]
pub fn os_glob_matches(glob: String, path: String) -> bool {
    api::os_glob_matches(&glob, &path)
}

/// The typed event request a `program/dispatch` call names, as an object; a record that is no event request throws the reason.
#[napi(ts_return_type = "EventRequest")]
pub fn parse_event_request(
    env: Env,
    payload_json: String,
    options_json: String,
) -> napi::Result<napi::JsUnknown> {
    let request = api::parse_event_request(&payload_json, &options_json).map_err(js)?;
    let json: napi::JsObject = env.get_global()?.get_named_property("JSON")?;
    let parse: napi::JsFunction = json.get_named_property("parse")?;
    parse.call(Some(&json), &[env.create_string(&request)?])
}

/// The program's emitter-to-listener wire table (`EventWire[]` as JSON), by the source rule the kernel delivers by.
#[napi]
pub fn event_wires(schema_json: String) -> napi::Result<String> {
    api::event_wires(&schema_json).map_err(js)
}

/// The traits each of a `TraitDefinition[]` (as JSON) embeds, by the kernel: `string[][]` as JSON, in the order given.
#[napi]
pub fn embedded_trait_refs(traits_json: String) -> napi::Result<String> {
    api::embedded_trait_refs(&traits_json).map_err(js)
}

#[napi]
pub fn skin_world_matrices(bones_json: String, pose_json: String) -> napi::Result<String> {
    api::skin_world_matrices(&bones_json, &pose_json).map_err(js)
}

#[napi]
pub fn skin_vertices(
    mesh_json: String,
    bind_json: String,
    current_json: String,
) -> napi::Result<String> {
    api::skin_vertices(&mesh_json, &bind_json, &current_json).map_err(js)
}

#[napi]
pub fn skin_compose_affine(a_json: String, b_json: String) -> napi::Result<String> {
    api::skin_compose_affine(&a_json, &b_json).map_err(js)
}

#[napi]
pub fn skin_invert_affine(matrix_json: String, bone: u32) -> napi::Result<String> {
    api::skin_invert_affine(&matrix_json, bone).map_err(js)
}

#[napi]
pub fn skin_apply_affine(matrix_json: String, x: f64, y: f64) -> napi::Result<String> {
    api::skin_apply_affine(&matrix_json, x, y).map_err(js)
}

#[napi]
pub fn skin_triangle_affine(src_json: String, dst_json: String) -> napi::Result<String> {
    api::skin_triangle_affine(&src_json, &dst_json).map_err(js)
}

#[napi]
pub fn skin_vertex_bounds(points_json: String) -> napi::Result<String> {
    api::skin_vertex_bounds(&points_json).map_err(js)
}

/// The kernel's verdict on language packs (`[{ package, definition }]` as JSON): throws the refusal that names each pack, section and word.
#[napi]
pub fn validate_packs(packs_json: String) -> napi::Result<()> {
    api::validate_packs(&packs_json).map_err(js)
}

#[napi]
pub fn tab_url_matches(pattern: String, url: String) -> bool {
    api::tab_url_matches(&pattern, &url)
}

#[napi]
pub fn contract_query_without_program(query_json: String) -> napi::Result<String> {
    api::contract_query_without_program(&query_json).map_err(js)
}

#[napi]
pub fn os_deferring_ops() -> napi::Result<String> {
    api::os_deferring_ops().map_err(js)
}

#[napi]
pub fn os_stream_ops() -> napi::Result<String> {
    api::os_stream_ops().map_err(js)
}

#[napi]
pub fn fx_hash01(seed: String, salt: u32) -> f64 {
    api::fx_hash01(&seed, salt)
}

/// A host's refused answer as the kernel reads it (`RefusalWire` as JSON): whether it ends the session, and why.
#[napi]
pub fn refusal_of_answer(status: u32, body: String) -> napi::Result<String> {
    api::refusal_of_answer(u16::try_from(status).map_err(js)?, &body).map_err(js)
}

#[napi]
pub fn evaluate_many(context_json: String, expressions_json: String) -> napi::Result<String> {
    api::evaluate_many(&context_json, &expressions_json).map_err(js)
}

#[napi]
pub fn resolve_values(context_json: String, values_json: String) -> napi::Result<String> {
    api::resolve_values(&context_json, &values_json).map_err(js)
}

#[napi]
pub fn evaluate_guards(context_json: String, guards_json: String) -> napi::Result<String> {
    api::evaluate_guards(&context_json, &guards_json).map_err(js)
}

#[napi]
pub fn evaluate_traced(context_json: String, expression_json: String) -> napi::Result<String> {
    api::evaluate_traced(&context_json, &expression_json).map_err(js)
}

#[napi]
pub fn trace_effects(context_json: String, effects_json: String) -> napi::Result<String> {
    api::trace_effects(&context_json, &effects_json).map_err(js)
}

#[napi]
pub fn map_listen_payload(mapping_json: String, payload_json: String) -> napi::Result<String> {
    api::map_listen_payload(&mapping_json, &payload_json).map_err(js)
}

#[napi]
pub fn row_template(lambda_json: String, row_json: String, index: u32) -> napi::Result<String> {
    api::row_template(&lambda_json, &row_json, index).map_err(js)
}

#[napi]
pub fn row_actions_shown(actions_json: String, row_json: String, bindings_json: String) -> napi::Result<String> {
    api::row_actions_shown(&actions_json, &row_json, &bindings_json).map_err(js)
}

#[napi]
pub fn row_action_payload(action_json: String, row_json: String, bindings_json: String) -> napi::Result<String> {
    api::row_action_payload(&action_json, &row_json, &bindings_json).map_err(js)
}

#[napi]
pub fn row_action_route(destination_json: String, row_json: String, bindings_json: String) -> napi::Result<String> {
    api::row_action_route(&destination_json, &row_json, &bindings_json).map_err(js)
}

use orbital_wasm::MemoryStoreApi;

#[derive(Default)]
#[napi]
pub struct MemoryStore {
    api: MemoryStoreApi,
}

#[napi]
impl MemoryStore {
    #[napi(constructor)]
    pub fn new() -> Self {
        Self {
            api: MemoryStoreApi::new(),
        }
    }
    #[napi]
    pub fn get_by_id(&self, entity_type: String, id: String) -> Result<String, Error> {
        self.api.get_by_id(&entity_type, &id).map_err(js)
    }
    #[napi]
    pub fn list(&self, entity_type: String, limit: Option<u32>) -> Result<String, Error> {
        self.api.list_limited(&entity_type, limit.map(|n| n as usize)).map_err(js)
    }
    #[napi]
    pub fn create(&self, entity_type: String, data_json: String) -> Result<String, Error> {
        self.api.create(&entity_type, &data_json).map_err(js)
    }
    #[napi]
    pub fn update(
        &self,
        entity_type: String,
        id: String,
        data_json: String,
    ) -> Result<String, Error> {
        self.api.update(&entity_type, &id, &data_json).map_err(js)
    }
    #[napi]
    pub fn delete(&self, entity_type: String, id: String) -> Result<(), Error> {
        self.api.delete(&entity_type, &id).map_err(js)
    }
    #[napi]
    pub fn query_page(&self, entity_type: String, query_json: String) -> Result<String, Error> {
        self.api.query_page(&entity_type, &query_json).map_err(js)
    }
    #[napi]
    pub fn query_ids(&self, entity_type: String, query_json: String) -> Result<String, Error> {
        self.api.query_ids(&entity_type, &query_json).map_err(js)
    }
    #[napi]
    pub fn write_where(&self, op_json: String) -> Result<String, Error> {
        self.api.write_where(&op_json).map_err(js)
    }
    #[napi]
    pub fn write_batch(&self, batch_json: String) -> Result<String, Error> {
        self.api.write_batch(&batch_json).map_err(js)
    }
    #[napi]
    pub fn query_capabilities(&self) -> Result<String, Error> {
        self.api.query_capabilities().map_err(js)
    }
    #[napi]
    pub fn write_capabilities(&self) -> Result<String, Error> {
        self.api.write_capabilities().map_err(js)
    }
    #[napi]
    pub fn snapshot(&self) -> Result<String, Error> {
        self.api.snapshot().map_err(js)
    }
    #[napi]
    pub fn bind_collection(&self, entity_type: String, collection: String) {
        self.api.bind_collection(&entity_type, &collection);
    }
    #[napi]
    pub fn clear(&self) -> napi::Result<()> {
        self.api.clear().map_err(js)
    }
}
