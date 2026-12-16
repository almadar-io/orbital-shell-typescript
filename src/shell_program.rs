//! `orb-shell-typescript`: the TypeScript shell as a program (`orbital_core::shell_protocol`).

use crate::{
    express_shell, ExtraComponentMapping, TypeProjection, TypeScriptBackend,
};
use orbital_core_base::project::{copy_public, resolve_public_dir, write_project};
use orbital_core_base::shell_protocol::{
    GenerateRequest, GenerateResponse, IrVersions, ShellDescription, ShellFailure, ShellOption, ShellProgram,
    CODE_BAD_REQUEST, CODE_GENERATE_FAILED, IR_VERSION,
};
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;

pub struct TypeScriptProgram;

const SCHEMA_LANGUAGE: &str = "schemaLanguage";
const DEV_LOGS: &str = "devLogs";
const BACKEND_URL: &str = "backendUrl";
const PROJECT_PATTERNS: &str = "projectPatterns";
const HOST: &str = "host";
const TYPE_PROJECTION: &str = "typeProjection";

fn option(name: &str, description: &str, values: Option<&[&str]>, default: Option<&str>) -> ShellOption {
    ShellOption {
        name: name.to_string(),
        description: description.to_string(),
        values: values.map(|v| v.iter().map(|s| s.to_string()).collect()),
        default: default.map(str::to_string),
    }
}

fn string_option<'a>(request: &'a GenerateRequest, name: &str) -> Result<Option<&'a str>, ShellFailure> {
    match request.options.get(name) {
        None => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        Some(other) => Err(ShellFailure::new(CODE_BAD_REQUEST, format!("option {name} must be a string, got {other}"))),
    }
}

/// A project's `patterns.json` as component mappings: each pattern's `component`
/// (else its PascalCase name) and `category` (else `display`).
pub fn component_mappings(patterns: &Value) -> Option<HashMap<String, ExtraComponentMapping>> {
    let mappings: HashMap<String, ExtraComponentMapping> = patterns
        .get("patterns")
        .and_then(Value::as_object)?
        .iter()
        .map(|(name, def)| {
            let component = def
                .get("component")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| orbital_core_base::str_utils::kebab_to_pascal(name));
            let category = def.get("category").and_then(Value::as_str).unwrap_or("display").to_string();
            (name.clone(), ExtraComponentMapping { component, category })
        })
        .collect();
    (!mappings.is_empty()).then_some(mappings)
}


/// The `backendUrl` value that declares the client has no server: the program runs wholly in the browser.
pub const NO_SERVER: &str = "none";

/// Set `VITE_API_URL` in `{output}/.env`, keeping every other line; [`NO_SERVER`] writes nothing: `client.json` declares it.
pub fn write_backend_url(output: &Path, url: &str) -> std::io::Result<()> {
    if url == NO_SERVER {
        Ok(())
    } else {
        write_env_line(output, "VITE_API_URL", url, "Backend API URL (auto-generated)")
    }
}

fn write_env_line(output: &Path, key: &str, value: &str, comment: &str) -> std::io::Result<()> {
    let path = output.join(".env");
    let prefix = format!("{key}=");
    let line = format!("{key}={value}");
    let content = if path.exists() {
        let existing = std::fs::read_to_string(&path)?;
        if existing.lines().any(|l| l.starts_with(&prefix)) {
            existing
                .lines()
                .map(|l| if l.starts_with(&prefix) { line.clone() } else { l.to_string() })
                .collect::<Vec<_>>()
                .join("\n")
        } else {
            format!("{}\n# {comment}\n{line}\n", existing.trim())
        }
    } else {
        format!("# {comment}\n{line}\n")
    };
    std::fs::write(path, content)
}

impl ShellProgram for TypeScriptProgram {
    fn describe(&self) -> ShellDescription {
        ShellDescription {
            name: "typescript".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            ir_versions: IrVersions { min: IR_VERSION, max: IR_VERSION },
            needs_resolved: true,
            needs_served: true,
            options: vec![
                option(SCHEMA_LANGUAGE, "Language the program is written in", None, Some("en")),
                option(TYPE_PROJECTION, "Declared type projection", Some(&["wire", "hostInput"]), Some("wire")),
                option(DEV_LOGS, "Emit development logging", Some(&["true", "false"]), Some("false")),
                option(BACKEND_URL, "Backend URL written to .env as VITE_API_URL; `none`: no server (client.json server: false), the client runs the program in the browser", None, None),
                option(PROJECT_PATTERNS, "The project's patterns.json (component mappings)", None, None),
                option(
                    HOST,
                    "Who runs the app's execution steps: the embedded @almadar/kernel",
                    Some(&["kernel"]),
                    Some("kernel"),
                ),
            ],
            web_client: crate::shell::web_client(),
            language_problem: None,
        }
    }

    fn language_problem(&self) -> Option<ShellFailure> {
        language_ready(orbital_core_eval::language_loader::preflight).err()
    }

    fn generate(&self, request: &GenerateRequest, output: &Path) -> Result<GenerateResponse, ShellFailure> {
        language_ready(orbital_core_eval::language_loader::preflight)?;
        served_ready(request)?;
        let backend = backend(request, true)?;
        let generated = write_project(&request.module, output, &express_shell(), &backend, &request.write)?;
        let failed = |what: &str, e: std::io::Error| ShellFailure::new(CODE_GENERATE_FAILED, format!("{what}: {e}"));
        if let Some(source) = &request.source_path {
            if let Some(public) = request.resolved.as_ref().and_then(|r| r.public_dir.as_deref()) {
                let from = resolve_public_dir(source, public).map_err(|m| ShellFailure::new(CODE_GENERATE_FAILED, m))?;
                copy_public(&from, &output.join("packages/client/public")).map_err(|e| failed("copy public folder", e))?;
            }
        }
        let warnings = generated.warnings;
        let mut next_steps = Vec::new();
        if let Some(url) = string_option(request, BACKEND_URL)? {
            write_backend_url(output, url).map_err(|e| failed("write .env", e))?;
            next_steps.push(if url == NO_SERVER { "Configured no server: the client runs the program in the browser".to_string() } else { format!("Configured backend URL: {url}") });
        }
        Ok(GenerateResponse {
            files: generated.files.iter().map(|f| f.path.clone()).collect(),
            warnings,
            next_steps,
        })
    }

    fn emit(&self, request: &GenerateRequest) -> Result<orbital_core_base::generate::GeneratedOutput, ShellFailure> {
        use orbital_core_base::generate::Backend as _;
        language_ready(orbital_core_eval::language_loader::preflight)?;
        Ok(backend(request, false)?.generate(&request.module))
    }
}

/// The installed core and std must load for this shell before it generates: an incompatible
/// install (a std naming operators this shell predates) is a structured failure, never a panic.
fn language_ready(
    preflight: impl FnOnce() -> Result<(), orbital_core_base::language_data::LanguageDataError>,
) -> Result<(), ShellFailure> {
    preflight().map_err(|e| ShellFailure::new(e.code(), e.to_string()))
}

/// A project with a server runs the served program, so a full or server generate must be sent one.
fn served_ready(request: &GenerateRequest) -> Result<(), ShellFailure> {
    if request.write.mode != orbital_core_base::generate::ShellMode::Client && request.served.is_none() {
        return Err(ShellFailure::new(CODE_BAD_REQUEST, "a full or server generate needs the served program (the app composed with std-http-server), and none was sent"));
    }
    Ok(())
}

/// The backend `request`'s options describe. A sheet is required when `writes_client` (a generate that writes the client);
/// an emit, which only prints sources, reads one when sent and otherwise writes no client runtime files.
fn backend(request: &GenerateRequest, writes_client: bool) -> Result<TypeScriptBackend, ShellFailure> {
    let dev_logs = match string_option(request, DEV_LOGS)?.unwrap_or("false") {
        "true" => true,
        "false" => false,
        other => return Err(ShellFailure::new(CODE_BAD_REQUEST, format!("devLogs must be true or false, got {other}"))),
    };
    match string_option(request, HOST)?.unwrap_or("kernel") {
        "kernel" => {}
        other => return Err(ShellFailure::new(CODE_BAD_REQUEST, format!("host must be kernel, got {other}: the generated handlers and hooks are retired"))),
    }
    let type_projection = match string_option(request, TYPE_PROJECTION)?.unwrap_or("wire") {
        "wire" => TypeProjection::Wire,
        "hostInput" => TypeProjection::HostInput,
        other => return Err(ShellFailure::new(CODE_BAD_REQUEST, format!("typeProjection must be wire or hostInput, got {other}"))),
    };
    let identifiers: Vec<String> = request.module.named_types.keys().map(|name| orbital_core_base::type_compat::type_identifier(name)).collect();
    let has_qualified_types = identifiers.iter().any(|name| name.contains('.'));
    for name in &identifiers {
        if name.contains('.') && name.split('.').any(|part| !crate::codegen::ts_ident::is_valid_declaration_identifier(part)) {
            return Err(ShellFailure::new(CODE_BAD_REQUEST, format!("named type {name} cannot be represented as TypeScript namespace/type identifiers")));
        }
        if has_qualified_types && name.split('.').next() == Some(crate::backend::NAMED_SCHEMA_MODULE_BINDING) {
            return Err(ShellFailure::new(CODE_BAD_REQUEST, format!("named type {name} conflicts with generated schema module binding {}", crate::backend::NAMED_SCHEMA_MODULE_BINDING)));
        }
    }
    let sheet_given = request.options.contains_key(orbital_core_base::theme::THEME_SHEET_OPTION);
    let theme_sheet = if sheet_given || (writes_client && request.write.mode != orbital_core_base::generate::ShellMode::Server) {
        Some(orbital_core_base::theme::ThemeSheet::from_options(&request.options).map_err(|e| ShellFailure::new(CODE_BAD_REQUEST, e))?)
    } else {
        None
    };
    Ok(TypeScriptBackend {
        type_projection,
        extra_mappings: request.options.get(PROJECT_PATTERNS).and_then(component_mappings),
        schema_language: string_option(request, SCHEMA_LANGUAGE)?.unwrap_or("en").to_string(),
        dev_logs,
        browser_schema: request.resolved.clone(),
        served_schema: request.served.clone(),
        browser_lazy: request.lazy.clone(),
        theme_sheet,
        browser_islands: request.islands.clone(),
        server: string_option(request, BACKEND_URL)? != Some(NO_SERVER),
        ..TypeScriptBackend::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pattern_without_a_component_takes_its_pascal_case_name() {
        let m = component_mappings(&serde_json::json!({"patterns": {"signature-pad": {}, "map": {"component": "GeoMap", "category": "display"}}})).unwrap();
        assert_eq!(m["signature-pad"].component, "SignaturePad");
        assert_eq!(m["signature-pad"].category, "display");
        assert_eq!(m["map"].component, "GeoMap");
    }

    #[test]
    fn control_no_patterns_is_no_mappings() {
        assert!(component_mappings(&serde_json::json!({"patterns": {}})).is_none());
        assert!(component_mappings(&serde_json::json!({})).is_none());
    }

    #[test]
    fn the_backend_url_replaces_an_existing_line_and_keeps_the_rest() {
        let dir = std::env::temp_dir().join(format!("orb-ts-env-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(".env"), "A=1\nVITE_API_URL=http://old\nB=2").unwrap();
        write_backend_url(&dir, "http://new").unwrap();
        assert_eq!(std::fs::read_to_string(dir.join(".env")).unwrap(), "A=1\nVITE_API_URL=http://new\nB=2");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_none_backend_leaves_the_env_alone() {
        let dir = std::env::temp_dir().join(format!("orb-ts-env-none-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(".env"), "A=1").unwrap();
        write_backend_url(&dir, NO_SERVER).unwrap();
        let env = std::fs::read_to_string(dir.join(".env")).unwrap();
        assert_eq!(env, "A=1");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn control_a_url_backend_writes_the_api_url() {
        let dir = std::env::temp_dir().join(format!("orb-ts-env-url-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        write_backend_url(&dir, "https://api.example").unwrap();
        let env = std::fs::read_to_string(dir.join(".env")).unwrap();
        assert!(env.lines().any(|l| l == "VITE_API_URL=https://api.example"), "{env}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn request_with(options: &[(&str, &str)]) -> GenerateRequest {
        GenerateRequest {
            ir_version: IR_VERSION,
            module: orbital_core_base::ir::OirModule::new("App", "1.0.0"),
            resolved: None,
            lazy: Vec::new(),
            islands: Vec::new(),
            served: None,
            source_path: None,
            write: Default::default(),
            options: options
                .iter()
                .map(|(k, v)| (k.to_string(), Value::String(v.to_string())))
                .chain(std::iter::once((
                    orbital_core_base::theme::THEME_SHEET_OPTION.to_string(),
                    serde_json::json!({ "css": "/* themes */", "files": [], "blocks": [], "themes": [], "definitions": [] }),
                )))
                .collect(),
        }
    }

    #[test]
    fn a_client_writing_generate_without_a_themes_sheet_is_refused_and_a_server_one_needs_none() {
        let mut request = request_with(&[]);
        request.options.remove(orbital_core_base::theme::THEME_SHEET_OPTION);
        request.write.mode = orbital_core_base::generate::ShellMode::Full;
        let refused = backend(&request, true).err().map(|e| e.message).unwrap_or_default();
        assert!(refused.contains("themeSheet"), "{refused}");
        request.write.mode = orbital_core_base::generate::ShellMode::Server;
        assert!(backend(&request, true).expect("a server writes no client").theme_sheet.is_none());
        assert!(backend(&request_with(&[]), true).expect("a sheet is read").theme_sheet.is_some(), "control: a carried sheet is read");
    }

    #[test]
    fn an_emit_without_a_themes_sheet_prints_and_writes_no_client() {
        let mut request = request_with(&[]);
        request.options.remove(orbital_core_base::theme::THEME_SHEET_OPTION);
        request.write.mode = orbital_core_base::generate::ShellMode::Full;
        assert!(backend(&request, false).expect("an emit needs no sheet").theme_sheet.is_none());
        assert!(backend(&request, true).is_err(), "control: a client-writing generate still needs one");
    }

    #[test]
    fn a_none_backend_url_is_a_client_with_no_server() {
        assert!(!backend(&request_with(&[(BACKEND_URL, NO_SERVER)]), true).expect("backend").server);
    }

    #[test]
    fn control_a_url_or_no_backend_url_has_a_server() {
        assert!(backend(&request_with(&[(BACKEND_URL, "https://api.example")]), true).expect("backend").server);
        assert!(backend(&request_with(&[]), true).expect("backend").server);
    }

    #[test]
    fn the_host_option_is_declared_with_the_kernel_as_its_only_value() {
        let host = TypeScriptProgram.describe().options.into_iter().find(|o| o.name == HOST).expect("host option");
        assert_eq!(host.default.as_deref(), Some("kernel"));
        assert_eq!(host.values, Some(vec!["kernel".to_string()]));
    }

    #[test]
    fn the_retired_generated_host_and_an_unknown_one_are_refused_and_a_kernel_is_served() {
        let code = |options: &[(&str, &str)]| backend(&request_with(options), true).err().map(|e| e.code);
        assert_eq!(code(&[(HOST, "generated")]), Some(CODE_BAD_REQUEST.to_string()));
        assert_eq!(code(&[(HOST, "wasm")]), Some(CODE_BAD_REQUEST.to_string()));
        assert!(backend(&request_with(&[(HOST, "kernel")]), true).is_ok());
        assert!(backend(&request_with(&[]), true).is_ok());
    }

    #[test]
    fn an_incompatible_language_install_is_a_structured_failure() {
        let failure = language_ready(|| {
            Err(orbital_core_base::language_data::LanguageDataError::Invalid {
                path: std::path::PathBuf::from("std"),
                reason: "declares csv/parse".to_string(),
            })
        })
        .expect_err("an install that does not load is refused");
        assert_eq!(failure.code, "ORB_LANGUAGE_DATA_INVALID");
        assert!(failure.message.contains("csv/parse"), "{}", failure.message);
        assert!(language_ready(|| Ok(())).is_ok(), "control: a loading install generates");
    }

    #[test]
    fn a_std_declaring_an_operator_this_shell_predates_is_an_incompatible_failure_naming_both() {
        let failure = language_ready(|| {
            Err(orbital_core_base::language_data::LanguageDataError::Unimplemented {
                package: "@almadar/std",
                version: "16.256.0".to_string(),
                operators: vec!["csv/parse".to_string()],
            })
        })
        .expect_err("an operator the shell does not implement is refused");
        assert_eq!(failure.code, "ORB_LANGUAGE_DATA_INCOMPATIBLE");
        assert!(failure.message.contains("@almadar/std@16.256.0") && failure.message.contains("csv/parse"), "{}", failure.message);
    }

    #[test]
    fn the_description_reports_an_unloadable_install_and_a_loading_one_reports_nothing() {
        let reported = language_ready(|| {
            Err(orbital_core_base::language_data::LanguageDataError::Unimplemented {
                package: "@almadar/std",
                version: "16.256.0".to_string(),
                operators: vec!["csv/parse".to_string()],
            })
        })
        .err()
        .expect("an install naming an unknown operator is reported");
        assert_eq!(reported.code, "ORB_LANGUAGE_DATA_INCOMPATIBLE");
        assert!(language_ready(|| Ok(())).err().is_none(), "control: a loading install reports nothing");
        assert!(TypeScriptProgram.describe().language_problem.is_none(), "describe leaves the report to the protocol's describe command");
    }

    #[test]
    fn the_templates_depend_on_no_retired_package() {
        use orbital_core_base::shell::Shell;
        const RETIRED: &[&str] = &["@almadar/patterns", "@almadar/evaluator"];
        for shell in [express_shell()] {
            for part in ["client", "server"] {
                let path = shell.template_path().join("packages").join(part).join("package.json");
                let manifest: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
                for kind in ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] {
                    for name in RETIRED {
                        assert!(manifest[kind].get(name).is_none(), "{} {kind} still names {name}", path.display());
                    }
                }
                if part == "client" {
                    assert!(manifest["dependencies"].get("@almadar/core").is_some(), "control: {} keeps @almadar/core", path.display());
                }
            }
        }
    }

    #[test]
    fn the_server_template_runs_the_served_program_on_the_node_host() {
        use orbital_core_base::shell::Shell;
        let root = express_shell().template_path().join("packages/server");
        let manifest: Value = serde_json::from_str(&std::fs::read_to_string(root.join("package.json")).unwrap()).unwrap();
        assert!(manifest["dependencies"].get("@almadar/shell-node").is_some(), "the server runs on the Node host");
        assert!(manifest["dependencies"].get("express").is_none(), "the retired express adapter is gone");
        let index = std::fs::read_to_string(root.join("src/index.ts")).unwrap();
        assert!(index.contains("'generated', 'program.orb'") && index.contains("'kernel.node'"), "{index}");
        for retired in ["src/app.ts", "src/live.ts", "src/kernel.ts"] {
            assert!(!root.join(retired).exists(), "{retired} is archived");
        }
    }

    #[test]
    fn a_full_generate_without_the_served_program_is_refused() {
        let full = request_with(&[]);
        let refused = served_ready(&full).expect_err("a full generate needs the served program");
        assert_eq!(refused.code, CODE_BAD_REQUEST);
        let client = GenerateRequest {
            write: orbital_core_base::project::WriteOptions { mode: orbital_core_base::generate::ShellMode::Client, ..Default::default() },
            ..request_with(&[])
        };
        assert!(served_ready(&client).is_ok(), "control: a client-only generate serves nothing");
    }

    fn projection_outputs(option: Option<&str>) -> (String, String) {
        use orbital_core_base::ir::OirType;
        let options = option.map(|value| vec![("typeProjection", value)]).unwrap_or_default();
        let backend = backend(&request_with(&options), true).expect("declared projection option");
        let types = std::collections::BTreeMap::from([
            ("Dates".to_string(), OirType::map(OirType::String, OirType::array(OirType::Date))),
            ("Fixed".to_string(), OirType::String),
        ]);
        (backend.generate_shared_entities(&[], &types).content, backend.generate_shared_schemas(&[], &types).content)
    }

    #[test]
    fn type_projection_default_and_explicit_wire_keep_dates_and_maps_on_json_values() {
        let default = projection_outputs(None);
        let wire = projection_outputs(Some("wire"));
        assert_eq!(default, wire);
        assert!(wire.0.contains("Record<string, (string | number)[]>"), "{}", wire.0);
        assert!(wire.1.contains("z.record(z.array(z.union([z.string(), z.number()])))"), "{}", wire.1);
        assert!(!wire.1.contains("z.date()"), "{}", wire.1);
    }

    #[test]
    fn type_projection_host_input_keeps_dates_and_optional_map_entries_but_required_array_items() {
        let host = projection_outputs(Some("hostInput"));
        assert!(host.0.contains("Record<string, (Date | string | number)[] | undefined>"), "{}", host.0);
        assert!(host.1.contains("z.record(z.array(z.union([z.date(), z.string(), z.number()])).optional())"), "{}", host.1);
        assert!(host.1.contains("FixedSchema: z.ZodType<Fixed> = z.lazy(() => z.string())"), "{}", host.1);
        assert!(!host.1.contains("z.array(z.union([z.date(), z.string(), z.number()]).optional())"), "{}", host.1);
    }

    #[test]
    fn qualified_native_namespace_identifiers_refuse_invalid_spelling_without_renaming() {
        for name in ["Bad-Name.Row", "Contract..Row", "class.Row", "Contract.default"] {
            let mut request = request_with(&[]);
            request.module.named_types.insert(name.to_string(), orbital_core_base::ir::OirType::String);
            let error = backend(&request, true).err().expect("invalid namespace/type identifier refuses");
            assert_eq!(error.code, CODE_BAD_REQUEST);
            assert!(error.message.contains(name), "{}", error.message);
        }
        for name in ["Contract.Row", "Second.Contract.Row", "FieldValue"] {
            let mut request = request_with(&[]);
            request.module.named_types.insert(name.to_string(), orbital_core_base::ir::OirType::String);
            assert!(backend(&request, true).is_ok(), "{name}");
        }
    }

    #[test]
    fn qualified_native_namespace_module_binding_collision_refuses_without_renaming() {
        for name in ["__orbitalNamedSchemas", "__orbitalNamedSchemas.Row"] {
            let mut request = request_with(&[]);
            request.module.named_types.insert("Contract.Row".to_string(), orbital_core_base::ir::OirType::String);
            request.module.named_types.insert(name.to_string(), orbital_core_base::ir::OirType::String);
            let error = backend(&request, true).err().expect("generated module binding collision refuses");
            assert_eq!(error.code, CODE_BAD_REQUEST);
            assert!(error.message.contains(name), "{}", error.message);
        }
    }

    #[test]
    fn type_projection_rejects_undeclared_option_values() {
        let error = backend(&request_with(&[("typeProjection", "anything")]), true).err().expect("invalid projection refuses");
        assert_eq!(error.code, CODE_BAD_REQUEST);
    }

}
