/**
 * Loading-form shapes — what a component draws while its own data loads
 * (`Skeleton`).
 */
import { z } from "zod";

/** The skeleton shapes every shell can draw. */
export const SKELETON_VARIANTS = ["header", "table", "list", "grid", "detail", "stats", "form", "card", "text"] as const;
export type SkeletonVariant = (typeof SKELETON_VARIANTS)[number];
export const SkeletonVariantSchema = z.enum(SKELETON_VARIANTS);
