/**
 * Shared Renderer Module
 *
 * Provides unified rendering logic for both Builder preview and compiled shells.
 * This is the core of the runtime unification - both systems use this same code.
 *
 * Key components:
 * - Types: Shared type definitions for effects, patterns, responses
 * - Pattern Resolver: Pattern → Component resolution
 * - Data Resolver: Entity data resolution with filtering
 * - Slot Definitions: Inline vs portal slot configuration
 *
 * @packageDocumentation
 */

// ============================================================================
// Types
// ============================================================================

export type {
  // Effect types
  ClientEffect,
  ClientEffectExecutorConfig,

  // Pattern types
  PatternConfig,
  MappedPattern,

  // Slot types
  UISlot,
  SlotType,
  SlotDefinition,

  // Data types
  DataContext,
  DataResolution,
} from '../types/renderer-types';

// The server's answer to an event is the generated kernel wire type, one copy.
export type { EventResponse } from '@almadar/core';

// ============================================================================
// Pattern Resolution
// ============================================================================

export {
  resolvePattern,
  isKnownPattern,
  getKnownPatterns,
  getPatternsByCategory,
  getPatternMapping,
  getPatternDefinition,
  initializePatternResolver,
  setComponentMapping,
  setPatternRegistry,
} from '../lib/pattern-resolver';

// ============================================================================
// Slot Definitions
// ============================================================================

export {
  SLOT_DEFINITIONS,
  getSlotDefinition,
  isPortalSlot,
  getInlineSlots,
  ALL_SLOTS,
} from '../lib/slot-definitions';

// ============================================================================
// Schema-Driven Navigation
// ============================================================================




// ============================================================================
// Initialization
// ============================================================================

export { initializePatterns } from '../lib/init';
