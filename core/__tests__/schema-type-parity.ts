/**
 * Compile-time-only check (gap G-CORE-001): for every hand-written Zod
 * schema paired with a hand-written TS type/interface of the same name,
 * assert the schema's declared keys are a SUPERSET of the type's keys.
 *
 * This package never derives either side from the other (`z.infer` is not
 * used anywhere in src/types/), so a schema can silently drop a field the
 * type still declares — it has happened twice (`OrbitalEntitySchema` missing
 * `id`, `OrbitalDefinitionSchema` missing `auxiliaryEntities`), both fixed
 * additively. This file is the standing prevention: `pnpm typecheck` fails
 * with the exact missing key name(s) the moment a THIRD instance lands.
 *
 * Not a runtime test — no assertions execute. `SchemaCoversType<T, S>`
 * resolves to the literal type `true` when `keyof T` is covered by
 * `keyof z.infer<S>`, or to a `{ MISSING_KEYS_ON_SCHEMA: ... }` object type
 * naming the gap otherwise — assigning `true` to that then fails to
 * typecheck, pointing straight at the offending line and the missing key(s).
 * A schema with EXTRA fields the type doesn't declare is fine (superset
 * check only, not exact-shape equality).
 *
 * Lives in `__tests__/` (not `src/`) so it never ships in `dist/`, but is
 * NOT named `*.test.ts` — vitest fails a matched file with zero test blocks
 * ("No test suite found"), and this file has none by design. `tsc --noEmit`
 * (this package's `include` is `./**\/*.ts`, so `__tests__/` is in scope)
 * is what actually enforces it.
 */
import type { z } from 'zod';

type SchemaCoversType<TType, TSchema extends z.ZodTypeAny> =
  Exclude<keyof TType, keyof z.infer<TSchema>> extends never
    ? true
    : { MISSING_KEYS_ON_SCHEMA: Exclude<keyof TType, keyof z.infer<TSchema>> };

import type { AnimationDef, AssetCatalogEntry, Camera, ManifestEntry, ScenePos, SemanticAssetRef, SoundEntry, SpriteSheetAtlas, SubTexture, TextureAtlas, Tilesheet } from '../src/types/asset.js';
import { AnimationDefSchema, AssetCatalogEntrySchema, CameraSchema, ManifestEntrySchema, ScenePosSchema, SemanticAssetRefSchema, SoundEntrySchema, SpriteSheetAtlasSchema, SubTextureSchema, TextureAtlasSchema, TilesheetSchema } from '../src/types/asset.js';
import type { BusEventSource, EmittedEvent } from '../src/types/bus.js';
import { BusEventSourceSchema, EmittedEventSchema } from '../src/types/bus.js';
import type { ColorTokens, DensityTokens, ElevationTokens, GeometryTokens, IconographyTokens, IllustrationTokens, DiagramTokens, SceneTokens, SurfaceTokens, MotionDurationPalette, MotionEasingPalette, MotionIntent, MotionIntentMap, MotionTokens, SpacingScale, ThemeDefinition, ThemeTokens, ThemeVariant, TypeIntent, TypeIntentMap, TypeScale, TypeScaleEntry, TypeScaleTokens } from '../src/types/domain.js';
import { ColorTokensSchema, DensityTokensSchema, ElevationTokensSchema, GeometryTokensSchema, IconographyTokensSchema, IllustrationTokensSchema, DiagramTokensSchema, SceneTokensSchema, SurfaceTokensSchema, MotionDurationPaletteSchema, MotionEasingPaletteSchema, MotionIntentSchema, MotionIntentMapSchema, MotionTokensSchema, SpacingScaleSchema, ThemeDefinitionSchema, ThemeTokensSchema, ThemeVariantSchema, TypeIntentSchema, TypeIntentMapSchema, TypeScaleSchema, TypeScaleEntrySchema, TypeScaleTokensSchema } from '../src/types/domain.js';
import type { ServerBatchSummary, ServerEffectResult } from '../src/types/effect-result.js';
import { ServerBatchSummarySchema, ServerEffectResultSchema } from '../src/types/effect-result.js';
import type { FileValue } from '../src/types/field.js';
import { FileValueSchema } from '../src/types/field.js';
import type { PayloadField, PayloadTypeWhen } from '../src/types/state-machine.js';
import { PayloadFieldSchema, PayloadTypeWhenSchema } from '../src/types/state-machine.js';

// ─── asset.ts ───
const _checkAnimationDef: SchemaCoversType<AnimationDef, typeof AnimationDefSchema> = true;
void _checkAnimationDef;
const _checkAssetCatalogEntry: SchemaCoversType<AssetCatalogEntry, typeof AssetCatalogEntrySchema> = true;
void _checkAssetCatalogEntry;
const _checkCamera: SchemaCoversType<Camera, typeof CameraSchema> = true;
void _checkCamera;
const _checkManifestEntry: SchemaCoversType<ManifestEntry, typeof ManifestEntrySchema> = true;
void _checkManifestEntry;
const _checkScenePos: SchemaCoversType<ScenePos, typeof ScenePosSchema> = true;
void _checkScenePos;
const _checkSemanticAssetRef: SchemaCoversType<SemanticAssetRef, typeof SemanticAssetRefSchema> = true;
void _checkSemanticAssetRef;
const _checkSoundEntry: SchemaCoversType<SoundEntry, typeof SoundEntrySchema> = true;
void _checkSoundEntry;
const _checkSpriteSheetAtlas: SchemaCoversType<SpriteSheetAtlas, typeof SpriteSheetAtlasSchema> = true;
void _checkSpriteSheetAtlas;
const _checkSubTexture: SchemaCoversType<SubTexture, typeof SubTextureSchema> = true;
void _checkSubTexture;
const _checkTextureAtlas: SchemaCoversType<TextureAtlas, typeof TextureAtlasSchema> = true;
void _checkTextureAtlas;
const _checkTilesheet: SchemaCoversType<Tilesheet, typeof TilesheetSchema> = true;
void _checkTilesheet;

// ─── bus.ts ───
const _checkBusEventSource: SchemaCoversType<BusEventSource, typeof BusEventSourceSchema> = true;
void _checkBusEventSource;
const _checkEmittedEvent: SchemaCoversType<EmittedEvent, typeof EmittedEventSchema> = true;
void _checkEmittedEvent;

// ─── domain.ts ───
const _checkColorTokens: SchemaCoversType<ColorTokens, typeof ColorTokensSchema> = true;
void _checkColorTokens;
const _checkDensityTokens: SchemaCoversType<DensityTokens, typeof DensityTokensSchema> = true;
void _checkDensityTokens;
const _checkElevationTokens: SchemaCoversType<ElevationTokens, typeof ElevationTokensSchema> = true;
void _checkElevationTokens;
const _checkGeometryTokens: SchemaCoversType<GeometryTokens, typeof GeometryTokensSchema> = true;
void _checkGeometryTokens;
const _checkIconographyTokens: SchemaCoversType<IconographyTokens, typeof IconographyTokensSchema> = true;
void _checkIconographyTokens;
const _checkIllustrationTokens: SchemaCoversType<IllustrationTokens, typeof IllustrationTokensSchema> = true;
void _checkIllustrationTokens;
const _checkDiagramTokens: SchemaCoversType<DiagramTokens, typeof DiagramTokensSchema> = true;
void _checkDiagramTokens;
const _checkSceneTokens: SchemaCoversType<SceneTokens, typeof SceneTokensSchema> = true;
void _checkSceneTokens;
const _checkSurfaceTokens: SchemaCoversType<SurfaceTokens, typeof SurfaceTokensSchema> = true;
void _checkSurfaceTokens;
const _checkMotionDurationPalette: SchemaCoversType<MotionDurationPalette, typeof MotionDurationPaletteSchema> = true;
void _checkMotionDurationPalette;
const _checkMotionEasingPalette: SchemaCoversType<MotionEasingPalette, typeof MotionEasingPaletteSchema> = true;
void _checkMotionEasingPalette;
const _checkMotionIntent: SchemaCoversType<MotionIntent, typeof MotionIntentSchema> = true;
void _checkMotionIntent;
const _checkMotionIntentMap: SchemaCoversType<MotionIntentMap, typeof MotionIntentMapSchema> = true;
void _checkMotionIntentMap;
const _checkMotionTokens: SchemaCoversType<MotionTokens, typeof MotionTokensSchema> = true;
void _checkMotionTokens;
const _checkSpacingScale: SchemaCoversType<SpacingScale, typeof SpacingScaleSchema> = true;
void _checkSpacingScale;
const _checkThemeDefinition: SchemaCoversType<ThemeDefinition, typeof ThemeDefinitionSchema> = true;
void _checkThemeDefinition;
const _checkThemeTokens: SchemaCoversType<ThemeTokens, typeof ThemeTokensSchema> = true;
void _checkThemeTokens;
const _checkThemeVariant: SchemaCoversType<ThemeVariant, typeof ThemeVariantSchema> = true;
void _checkThemeVariant;
const _checkTypeIntent: SchemaCoversType<TypeIntent, typeof TypeIntentSchema> = true;
void _checkTypeIntent;
const _checkTypeIntentMap: SchemaCoversType<TypeIntentMap, typeof TypeIntentMapSchema> = true;
void _checkTypeIntentMap;
const _checkTypeScale: SchemaCoversType<TypeScale, typeof TypeScaleSchema> = true;
void _checkTypeScale;
const _checkTypeScaleEntry: SchemaCoversType<TypeScaleEntry, typeof TypeScaleEntrySchema> = true;
void _checkTypeScaleEntry;
const _checkTypeScaleTokens: SchemaCoversType<TypeScaleTokens, typeof TypeScaleTokensSchema> = true;
void _checkTypeScaleTokens;

// ─── effect-result.ts ───
const _checkServerBatchSummary: SchemaCoversType<ServerBatchSummary, typeof ServerBatchSummarySchema> = true;
void _checkServerBatchSummary;
const _checkServerEffectResult: SchemaCoversType<ServerEffectResult, typeof ServerEffectResultSchema> = true;
void _checkServerEffectResult;

// ─── entity.ts ───

// ─── field.ts ───
const _checkFileValue: SchemaCoversType<FileValue, typeof FileValueSchema> = true;
void _checkFileValue;

// ─── identity.ts ───

// ─── orbital.ts ───

// ─── page.ts ───

// ─── schema.ts ───

// ─── service.ts ───

// ─── state-machine.ts ───
const _checkPayloadField: SchemaCoversType<PayloadField, typeof PayloadFieldSchema> = true;
void _checkPayloadField;
const _checkPayloadTypeWhen: SchemaCoversType<PayloadTypeWhen, typeof PayloadTypeWhenSchema> = true;
void _checkPayloadTypeWhen;

// ─── trait.ts ───

