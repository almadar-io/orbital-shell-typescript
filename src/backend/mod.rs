//! TypeScript Backend Implementation
//!
//! Generates the kernel-hosted TypeScript app from Orbital IR: the client's runtime files and the server's program.
//!
//! Output structure matches KFlow shell convention:
//! - packages/shared/src/types/entities.ts - Entity interfaces
//! - packages/shared/src/schemas/entities.ts - Zod schemas
//! - packages/client - the web client around `@almadar/kernel`, fetching `public/program.client.orb`; packages/server - the Node host running
//!   `generated/program.orb` (the app composed with `std-http-server`) on the native kernel add-on (`kernel/kernel.node`)

pub(crate) use orbital_core_base::generate::{Backend, GeneratedFile, GeneratedOutput};
pub(crate) use orbital_core_base::ir::{
    OirCardinality, OirConstraint, OirEntity, OirModule, OirTrait,
    OirType, OirValue,
};
pub(crate) use std::collections::HashMap;

pub(crate) const NAMED_SCHEMA_MODULE_BINDING: &str = "__orbitalNamedSchemas";

pub(crate) use crate::codegen::{generate_env_manifest, ts_member_name};

/// A project-specific component mapping loaded from patterns.json
#[derive(Debug, Clone)]
pub struct ExtraComponentMapping {
    /// React component name (e.g., "SignatureCapture")
    pub component: String,
    /// Pattern category (e.g., "form", "display")
    pub category: String,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum TypeProjection {
    #[default]
    Wire,
    HostInput,
}

/// TypeScript code generation backend
pub struct TypeScriptBackend {
    pub type_projection: TypeProjection,
    /// Use strict TypeScript mode
    pub strict: bool,
    /// Generate JSDoc comments
    pub jsdoc: bool,
    /// Target: "client", "server", or "full"
    pub target: String,
    /// Extra component mappings from project patterns.json (pattern_type -> mapping)
    pub extra_mappings: Option<HashMap<String, ExtraComponentMapping>>,
    /// Schema language code (e.g. "en", "ar", "sl"): drives i18n locale/direction in generated App.tsx
    pub schema_language: String,
    /// When true, inject structured logging into generated host files
    pub dev_logs: bool,
    /// The resolved schema, bundled into the client for its browser-store legs.
    pub browser_schema: Option<orbital_core_base::schema::types::OrbitalSchema>,
    /// The resolved program composed with `std-http-server`: what the server runs.
    pub served_schema: Option<orbital_core_base::schema::types::OrbitalSchema>,
    /// The `uses lazy` behaviors of `browser_schema`, each written beside the client program at its `orbRef`.
    pub browser_lazy: Vec<orbital_core_base::shell_protocol::LazyProgram>,
    /// The program's compiled themes sheet (`std-theme-boot`'s THEME_SHEET), which the client's `themes.css` and theme list are written from; a client-writing generate without one is refused.
    pub theme_sheet: Option<orbital_core_base::theme::ThemeSheet>,
    /// The compiled islands of `browser_schema` and its lazy programs, written beside the client program.
    pub browser_islands: Vec<orbital_core_base::ir::step::island::IslandSpec>,
    /// False when the program was compiled with no server (`backendUrl: none`): written into `client.json`.
    pub server: bool,
}

impl Default for TypeScriptBackend {
    fn default() -> Self {
        Self {
            type_projection: TypeProjection::Wire,
            strict: true,
            jsdoc: true,
            target: "full".to_string(),
            extra_mappings: None,
            schema_language: "en".to_string(),
            dev_logs: false,
            browser_schema: None,
            served_schema: None,
            browser_lazy: Vec::new(),
            theme_sheet: None,
            browser_islands: Vec::new(),
            server: true,
        }
    }
}

/// File type for internal tracking
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(dead_code)]
pub(crate) enum GeneratedFileType {
    Entity,
    Trait,
    Page,
    Route,
    Hook,
    Handler,
    Test,
    Barrel,
    Config,
}

/// Internal generated file with type info
pub(crate) struct InternalFile {
    pub(crate) path: String,
    pub(crate) content: String,
    #[allow(dead_code)]
    pub(crate) file_type: GeneratedFileType,
}

impl InternalFile {
    pub(crate) fn new(
        path: impl Into<String>,
        content: impl Into<String>,
        file_type: GeneratedFileType,
    ) -> Self {
        Self {
            path: path.into(),
            content: content.into(),
            file_type,
        }
    }

    pub(crate) fn into_generated_file(self) -> GeneratedFile {
        GeneratedFile::new(self.path, self.content)
    }
}

impl TypeScriptBackend {
        pub fn new() -> Self {
        Self::default()
    }

    /// Generate the kernel-hosted TypeScript app from an OIR module (internal): the host glue around
    /// `@almadar/kernel`, the shared types and the resolved program.
    fn generate_internal(&self, module: &OirModule, warnings: &mut Vec<String>) -> Vec<InternalFile> {
        let mut files = Vec::new();

        // Dedup entities by name: `[runtime]` entities may share a name across orbitals (they are
        // per-orbital singletons with no persistence collection), and codegen emits one declaration
        // per distinct name.
        let entities_dedup: Vec<OirEntity> = module.distinct_entities();
        let entities = &entities_dedup[..];

        files.push(self.generate_shared_entities(entities, &module.named_types));
        files.push(self.generate_shared_schemas(entities, &module.named_types));
        files.push(self.generate_shared_event_types(module));
        files.push(self.generate_shared_trait_configs(module));
        files.push(self.generate_shared_index_kernel(&module.named_types));
        files.extend(self.generate_shared_dispatch());
        files.push(self.generate_shared_package_json());

        if self.target == "client" || self.target == "full" {
            files.extend(self.generate_kernel_client(module, warnings));
        }

        if self.target == "server" || self.target == "full" {
            files.extend(self.generate_served_program());
            // Credential manifest for the services this schema invokes.
            if let Some((env_example, secrets_md)) = generate_env_manifest(module) {
                files.push(InternalFile::new(
                    "packages/server/.env.example",
                    env_example,
                    GeneratedFileType::Config,
                ));
                files.push(InternalFile::new(
                    "SECRETS.md",
                    secrets_md,
                    GeneratedFileType::Config,
                ));
            }
        }

        files
    }
}

/// Implement the compiler's Backend trait
impl Backend for TypeScriptBackend {
    fn generate(&self, module: &OirModule) -> GeneratedOutput {
        let mut warnings = self.kernel_host_warnings();
        let internal_files = self.generate_internal(module, &mut warnings);
        GeneratedOutput {
            files: internal_files
                .into_iter()
                .map(|f| f.into_generated_file())
                .collect(),
            warnings,
        }
    }

    fn generate_with_mode(
        &self,
        module: &OirModule,
        mode: orbital_core_base::generate::ShellMode,
    ) -> GeneratedOutput {
        use orbital_core_base::generate::ShellMode;

        // Create a new backend with the appropriate target based on mode
        let target = match mode {
            ShellMode::Full => "full",
            ShellMode::Client => "client",
            ShellMode::Server => "server",
        };

        let mode_backend = TypeScriptBackend {
            type_projection: self.type_projection,
            strict: self.strict,
            jsdoc: self.jsdoc,
            target: target.to_string(),
            extra_mappings: self.extra_mappings.clone(),
            schema_language: self.schema_language.clone(),
            dev_logs: self.dev_logs,
            browser_schema: self.browser_schema.clone(),
            browser_islands: self.browser_islands.clone(),
            served_schema: self.served_schema.clone(),
            browser_lazy: self.browser_lazy.clone(),
            theme_sheet: self.theme_sheet.clone(),
            server: self.server,
        };

        // Use the mode-aware backend to generate
        mode_backend.generate(module)
    }

    fn name(&self) -> &'static str {
        "typescript"
    }

    /// Browser legs run the resolved schema in-process, so the client needs it.
    fn supports_browser_stored_entities(&self) -> bool {
        self.browser_schema.is_some()
    }
}

// ============================================================================
// Submodules (module-split of the former monolithic backend.rs).
// Public API is preserved: TypeScriptBackend and ExtraComponentMapping
// are re-exported below so `pub use backend::{...}` in lib.rs
// keeps resolving. Inherent methods live in these submodules' `impl
// TypeScriptBackend` blocks and resolve via the type regardless of module.
// ============================================================================
pub mod kernel_host;
mod shared;
mod types;
pub(crate) use types::{map_type_ts, map_type_ts_with_projection};
mod utils;

// Free helpers / case converters used across submodules.
pub(crate) use utils::*;
// Shared entity/schema helpers used by client codegen + the pattern registry.
pub use shared::EntityFieldInfo;
pub use types::classify_oir_type;

#[cfg(test)]
mod tests {
    use super::*;
    use orbital_core_base::ir::OirPersistence;
    use orbital_core_base::ir::OirField;

    #[test]
    fn test_to_camel_case() {
        assert_eq!(to_camel_case("TaskLifecycle"), "taskLifecycle");
        assert_eq!(to_camel_case("Task"), "task");
    }

    #[test]
    fn test_type_mapping() {
        let backend = TypeScriptBackend::new();
        assert_eq!(backend.map_type(&OirType::String), "string");
        assert_eq!(backend.map_type(&OirType::Number), "number");
        assert_eq!(backend.map_type(&OirType::Boolean), "boolean");
    }

    // ---------------------------------------------------------------------
    // Characterization matrix for the `OirType → TS` walk (now the shared
    // `orbital_core::render_type` + `TsRenderer`). Pins the EXACT string for
    // every arm × every disturbable axis — the aliased
    // and payload wrappers, and the enum-sidecar union — so a future edit to
    // the walker or a backend leaf can't silently collapse a mode (the
    // CG-SWEEP-1 Inferred→Declared regression class). Every value below is the
    // pre-refactor output; the trait migration must keep it byte-identical.
    // ---------------------------------------------------------------------

    fn ev(vals: &[&str]) -> Vec<String> {
        vals.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn char_declared_leaves() {
        let b = TypeScriptBackend::new();
        let d = |t: &OirType| b.map_type_with_enum(t, None);
        assert_eq!(d(&OirType::String), "string");
        assert_eq!(d(&OirType::Number), "number");
        assert_eq!(d(&OirType::Integer), "number");
        assert_eq!(d(&OirType::Boolean), "boolean");
        // Honest at-rest domains (C-COMPILED-PATH-RED §25): dates are ISO
        // strings or epoch-ms numbers; a relation field stores the row's id.
        assert_eq!(d(&OirType::Date), "string | number");
        assert_eq!(d(&OirType::DateTime), "string | number");
        assert_eq!(d(&OirType::Bytes), "string");
        assert_eq!(d(&OirType::String), "string");
        assert_eq!(d(&OirType::Trait), "TraitFieldRef");
        assert_eq!(d(&OirType::SExpr), "SExpr");
        assert_eq!(d(&OirType::Node), "PatternValue");
        assert_eq!(d(&OirType::array(OirType::Node)), "PatternValue[]");
        assert_eq!(d(&OirType::enum_type("Status")), "string");
        assert_eq!(d(&OirType::reference("User")), "string");
    }

    #[test]
    fn char_declared_enum_sidecar_union() {
        let b = TypeScriptBackend::new();
        // A lolo `format:` union lowers to String + enum_values → literal union.
        assert_eq!(
            b.map_type_with_enum(&OirType::String, Some(&ev(&["active", "done"]))),
            "'active' | 'done'"
        );
        // Enum variant with the sidecar renders the same union.
        assert_eq!(
            b.map_type_with_enum(&OirType::enum_type("Status"), Some(&ev(&["a", "b"]))),
            "'a' | 'b'"
        );
    }

    #[test]
    fn char_declared_recursive() {
        let b = TypeScriptBackend::new();
        let d = |t: &OirType| b.map_type_with_enum(t, None);
        assert_eq!(d(&OirType::array(OirType::Number)), "number[]");
        assert_eq!(
            d(&OirType::map(OirType::String, OirType::Number)),
            "Record<string, number>"
        );
        assert_eq!(d(&OirType::optional(OirType::Number)), "number | null");
        assert_eq!(
            d(&OirType::optional(OirType::optional(OirType::Integer))),
            "number | null"
        );
    }

    #[test]
    fn char_declared_struct_honors_optional_and_enum() {
        let b = TypeScriptBackend::new();
        let st = OirType::Struct {
            additional: None,
            fields: vec![
                OirField::new("title", OirType::String),
                {
                    let mut count = OirField::new("count", OirType::Number);
                    count.required = false;
                    count
                },
                OirField::optional("note", OirType::Number),
            ].into(),
        };
        assert_eq!(
            b.map_type_with_enum(&st, None),
            "{ title: string; count?: number; note?: number | null }"
        );
        let mut enum_field = OirField::new("kind", OirType::String);
        enum_field.enum_values = Some(ev(&["x", "y"]));
        let st2 = OirType::Struct {
            additional: None,
            fields: vec![enum_field].into(),
        };
        assert_eq!(b.map_type_with_enum(&st2, None), "{ kind: 'x' | 'y' }");
    }

    #[test]
    fn char_payload_wrapper_date_optional_and_enum_struct() {
        let b = TypeScriptBackend::new();
        assert_eq!(b.payload_struct_ts(&OirType::Date), "string | number");
        assert_eq!(b.payload_struct_ts(&OirType::Number), "number");
        // Nullability is the value type's `| null` in every position; presence is `required`.
        assert_eq!(
            b.payload_struct_ts(&OirType::optional(OirType::Number)),
            "number | null"
        );
        // A payload reference carries the ROW, not an id — so it must NOT
        // render as `string`. That is the entity relation-FIELD rule (a
        // relation stores an id at rest), and it leaked into payload positions
        // because both share the renderer: an event declaring
        // `{ row : BoardView }` emitted `row: string` in `events.ts` while a
        // row object arrived on the bus, and it typechecked — while
        // `handlers.ts` rendered the same OirType as the entity type, so the
        // two generated files disagreed. This assertion previously encoded the
        // bug (`== "string"`), which is why nothing caught the regression.
        assert_eq!(
            b.payload_struct_ts(&OirType::reference("User")),
            "EntityRow"
        );
        assert_eq!(b.payload_struct_ts(&OirType::Trait), "TraitFieldRef");
        assert_eq!(b.payload_struct_ts(&OirType::Node), "PatternValue");
        // Payload structs keep a field's declared enum as its literal union (native record shapes, 4ea7817).
        let mut enum_field = OirField::new("kind", OirType::String);
        enum_field.enum_values = Some(ev(&["x", "y"]));
        let st = OirType::Struct {
            additional: None,
            fields: vec![enum_field].into(),
        };
        assert_eq!(b.payload_struct_ts(&st), "{ kind: 'x' | 'y' }");
    }

    #[test]
    fn test_generate_shared_entities_with_descriptions() {
        let backend = TypeScriptBackend::new();
        let entities = vec![OirEntity {
            shared: false,
            identity: false,
            browser: false,
            id: None,
            name: "User".to_string(),
            description: Some("Represents a user account".to_string()),
            collection: "users".to_string(),
            persistence: OirPersistence::Persistent,
            fields: vec![OirField::new("id", OirType::String), {
                let mut f = OirField::new("email", OirType::String);
                f.description = Some("User's email address".to_string());
                f.constraints = vec![OirConstraint::Email];
                f
            }].into(),
            defaults: None,
            instances: None,
            used_by_traits: vec![],
            orbital_name: String::new(),
            used_by_pages: vec![],
            read_policy: None,
            create_policy: None,
            update_policy: None,
            delete_policy: None,
        }];
        let file = backend.generate_shared_entities(&entities, &Default::default());
        let content = file.into_generated_file().content;
        assert!(
            content.contains("Represents a user account"),
            "Entity description should appear in JSDoc"
        );
        assert!(
            content.contains("User's email address"),
            "Field description should appear in JSDoc"
        );
    }

    #[test]
    fn test_generate_shared_schemas_with_constraints() {
        let backend = TypeScriptBackend::new();
        let entities = vec![OirEntity {
            shared: false,
            identity: false,
            browser: false,
            id: None,
            name: "User".to_string(),
            description: None,
            collection: "users".to_string(),
            persistence: OirPersistence::Persistent,
            fields: vec![
                OirField::new("id", OirType::String),
                {
                    let mut f = OirField::new("email", OirType::String);
                    f.constraints = vec![
                        OirConstraint::Email,
                        OirConstraint::MaxLength { value: 255 },
                    ];
                    f
                },
                {
                    let mut f = OirField::new("age", OirType::Number);
                    f.constraints = vec![
                        OirConstraint::Min { value: 0.0 },
                        OirConstraint::Max { value: 150.0 },
                    ];
                    f
                },
            ].into(),
            defaults: None,
            instances: None,
            used_by_traits: vec![],
            orbital_name: String::new(),
            used_by_pages: vec![],
            read_policy: None,
            create_policy: None,
            update_policy: None,
            delete_policy: None,
        }];
        let file = backend.generate_shared_schemas(&entities, &Default::default());
        let content = file.into_generated_file().content;
        assert!(
            content.contains(".email()"),
            "Should contain .email() constraint"
        );
        assert!(
            content.contains(".max(255)"),
            "Should contain .max(255) constraint"
        );
        assert!(
            content.contains(".min(0)"),
            "Should contain .min(0) constraint"
        );
        assert!(
            content.contains(".max(150)"),
            "Should contain .max(150) constraint"
        );
    }

    /// A `required: false` field is absent-allowed; a `T?` type is nullable. Constraints chain
    /// onto the base type BEFORE `.nullable()`/`.optional()`, since zod's wrapper types carry no
    /// `.email()`/`.regex()` refinements.
    #[test]
    fn test_generate_shared_schemas_optional_field_with_constraint() {
        let backend = TypeScriptBackend::new();
        let entities = vec![OirEntity {
            shared: false,
            identity: false,
            browser: false,
            id: None,
            name: "ServiceEmail".to_string(),
            description: None,
            collection: "service_emails".to_string(),
            persistence: OirPersistence::Runtime,
            fields: vec![OirField::new("id", OirType::String), {
                let mut f = OirField::new("htmlBody", OirType::String);
                f.required = false;
                f.constraints = vec![OirConstraint::Email];
                f
            }].into(),
            defaults: None,
            instances: None,
            used_by_traits: vec![],
            orbital_name: String::new(),
            used_by_pages: vec![],
            read_policy: None,
            create_policy: None,
            update_policy: None,
            delete_policy: None,
        }];
        let file = backend.generate_shared_schemas(&entities, &Default::default());
        let content = file.into_generated_file().content;
        assert!(
            content.contains("htmlBody: z.string().email().optional()"),
            "constraint must chain before the single .optional(), got: {}",
            content
        );
        assert!(
            !content.contains(".optional().email()"),
            "must never chain a refinement method onto an already-optional zod type, got: {}",
            content
        );
    }

    #[test]
    fn control_a_nullable_optional_constrained_field_refines_before_nullable() {
        let backend = TypeScriptBackend::new();
        let mut f = OirField::optional("htmlBody", OirType::String);
        f.constraints = vec![OirConstraint::Email];
        let mut entity = OirEntity::new("ServiceEmail");
        entity.fields = vec![OirField::new("id", OirType::String), f];
        let content = backend
            .generate_shared_schemas(&[entity], &Default::default())
            .into_generated_file()
            .content;
        assert!(
            content.contains("htmlBody: z.string().email().nullable().optional()"),
            "{content}"
        );
    }

    #[test]
    fn test_generate_shared_schemas_update_schema() {
        let backend = TypeScriptBackend::new();
        let entities = vec![OirEntity {
            shared: false,
            identity: false,
            browser: false,
            id: None,
            name: "Task".to_string(),
            description: None,
            collection: "tasks".to_string(),
            persistence: OirPersistence::Persistent,
            fields: vec![
                OirField::new("id", OirType::String),
                OirField::new("title", OirType::String),
            ].into(),
            defaults: None,
            instances: None,
            used_by_traits: vec![],
            orbital_name: String::new(),
            used_by_pages: vec![],
            read_policy: None,
            create_policy: None,
            update_policy: None,
            delete_policy: None,
        }];
        let file = backend.generate_shared_schemas(&entities, &Default::default());
        let content = file.into_generated_file().content;
        assert!(
            content.contains("taskUpdateSchema = taskInputSchema.partial()"),
            "Should generate UpdateSchema"
        );
    }

    #[test]
    fn test_input_schema_omits_timestamps() {
        let backend = TypeScriptBackend::new();
        let entities = vec![OirEntity {
            shared: false,
            identity: false,
            browser: false,
            id: None,
            name: "Task".to_string(),
            description: None,
            collection: "tasks".to_string(),
            persistence: OirPersistence::Persistent,
            fields: vec![
                OirField::new("id", OirType::String),
                OirField::new("title", OirType::String),
                OirField::new("createdAt", OirType::DateTime),
                OirField::new("updatedAt", OirType::DateTime),
            ].into(),
            defaults: None,
            instances: None,
            used_by_traits: vec![],
            orbital_name: String::new(),
            used_by_pages: vec![],
            read_policy: None,
            create_policy: None,
            update_policy: None,
            delete_policy: None,
        }];
        let file = backend.generate_shared_schemas(&entities, &Default::default());
        let content = file.into_generated_file().content;
        assert!(
            content.contains("createdAt: true"),
            "InputSchema should omit createdAt"
        );
        assert!(
            content.contains("updatedAt: true"),
            "InputSchema should omit updatedAt"
        );
    }

    #[test]
    fn test_capitalize_first_for_field_alias() {
        assert_eq!(capitalize_first("type"), "Type");
        assert_eq!(capitalize_first("unitType"), "UnitType");
        assert_eq!(capitalize_first("status"), "Status");
    }

    // ========================================================================
    // @trait.X binding → compiled-path codegen
    //
    // Stage 4 of the `@trait.X` binding plan (docs/Almadar_Std_Gaps.md §3.8).
    // The compiled path emits a direct view-component reference
    // (`<{TraitName}View />`) at the embed position instead of routing
    // through the slot manager. Tests verify:
    //   1. `parse_trait_binding` accepts the canonical form and rejects
    //      the forms the validator turns away.
    //   2. `generate_pattern_from_registry` emits `<XView />` inline when
    //      a pattern's `children:` array contains `@trait.X`.
    //   3. `collect_nested_pattern_imports` picks up the matching
    //      `@/components/traits/XView` import so the generated file
    //      header includes it.
    // ========================================================================
}

