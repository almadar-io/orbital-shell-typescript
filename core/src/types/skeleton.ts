/**
 * Loading-form shapes — what a component draws while its own data loads
 * (`Skeleton`, the registry's universal `skeleton` prop).
 */
import { z } from "zod";

/** The skeleton shapes every shell can draw. */
export const SKELETON_VARIANTS = ["header", "table", "list", "grid", "detail", "stats", "form", "card", "text"] as const;
export type SkeletonVariant = (typeof SKELETON_VARIANTS)[number];
export const SkeletonVariantSchema = z.enum(SKELETON_VARIANTS);

/** A sized shape. `rows` for table/list/text, cards for grid, field pairs for detail; `columns` for table/stats; `fields` for form. */
export type SkeletonShape = {
  variant: SkeletonVariant;
  rows?: number;
  columns?: number;
  fields?: number;
};

export const SkeletonShapeSchema = z.object({
  variant: SkeletonVariantSchema,
  rows: z.number().int().positive().optional(),
  columns: z.number().int().positive().optional(),
  fields: z.number().int().positive().optional(),
});

/**
 * The universal `skeleton` prop value on a render-ui node: a shape name, a
 * sized shape, or `none` (this element contributes no skeleton).
 */
export type SkeletonSpec = SkeletonVariant | "none" | SkeletonShape;

export const SkeletonSpecSchema = z.union([SkeletonVariantSchema, z.literal("none"), SkeletonShapeSchema]);

