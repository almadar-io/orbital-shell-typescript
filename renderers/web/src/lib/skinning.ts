/**
 * skinning — pure 2D skeletal mesh deformation (linear blend skinning).
 *
 * A skinned mesh is a bind-pose triangle mesh whose vertices carry bone weights;
 * a pose rotates each bone about its own pivot (degrees, relative to bind) and
 * every vertex follows as a weighted blend of its bones' transforms. Bones form
 * an FK chain by `parent` name: a child's world transform composes its parent's,
 * so rotating a limb root swings the whole chain while a child still rotates
 * about its own pivot. The pure math lives in orbital-core-base; this module
 * crosses the installed kernel bridge for the painter and hit tests.
 *
 * Convention: all coordinates (pivots, tips, vertex x/y) live in ONE shared
 * local space (the drawable's world-unit space); `u`/`v` are normalized 0..1
 * texture coordinates. The bind pose is `pose = {}` (every angle 0).
 */

import { kernelEvaluator } from '@almadar/core';
import {
    decodeAffineAnswer,
    decodePointAnswer,
    decodeSkinnedVertices,
    decodeTriangleAffine,
    decodeVertexBoundsAnswer,
    decodeWorldMatrices,
    type VertexBounds,
} from '@almadar/core/kernel-wire';
import { createLogger } from '@almadar/logger';

/** Column-major-free 2D affine: maps `(x,y)` → `(a·x + c·y + e, b·x + d·y + f)`. */
export type Affine2D = [number, number, number, number, number, number];

export interface SkinWeight {
    /** Index into the drawable's `bones` array. */
    bone: number;
    w: number;
}

export interface SkinVertex {
    x: number;
    y: number;
    /** Normalized 0..1 texture coordinates. */
    u: number;
    v: number;
    weights: SkinWeight[];
}

export interface SkinMesh {
    vertices: SkinVertex[];
    triangles: [number, number, number][];
}

export interface BoneDef {
    name: string;
    parent: string | null;
    /** Rotation pivot in local space (the joint the bone turns about). */
    pivot: [number, number];
    /** Bone end point in local space (render/inspect hint; no skinning role). */
    tip: [number, number];
}

/** Bone name → rotation in degrees relative to the bind pose. */
export type Pose = Record<string, number>;

/** Pure rig math is owned by orbital-core-base and crossed through the installed kernel. */
export function composeAffine(a: Affine2D, b: Affine2D): Affine2D {
    return decodeAffineAnswer(JSON.parse(kernelEvaluator().skinComposeAffine(JSON.stringify(a), JSON.stringify(b))));
}

/** `bone` is the index the kernel names when the matrix is singular. */
export function invertAffine(m: Affine2D, bone: number): Affine2D {
    return decodeAffineAnswer(JSON.parse(kernelEvaluator().skinInvertAffine(JSON.stringify(m), bone)));
}

export function applyAffine(m: Affine2D, x: number, y: number): [number, number] {
    return decodePointAnswer(JSON.parse(kernelEvaluator().skinApplyAffine(JSON.stringify(m), x, y)));
}

export function computeWorldMatrices(bones: BoneDef[], pose: Pose): Affine2D[] {
    return decodeWorldMatrices(JSON.parse(kernelEvaluator().skinWorldMatrices(JSON.stringify(bones), JSON.stringify(pose))));
}

export function skinVertices(mesh: SkinMesh, bindWorld: Affine2D[], curWorld: Affine2D[]): [number, number][] {
    return decodeSkinnedVertices(JSON.parse(kernelEvaluator().skinVertices(JSON.stringify(mesh), JSON.stringify(bindWorld), JSON.stringify(curWorld))));
}

export function triangleAffine(
    src: [[number, number], [number, number], [number, number]],
    dst: [[number, number], [number, number], [number, number]],
): Affine2D | null {
    return decodeTriangleAffine(JSON.parse(kernelEvaluator().skinTriangleAffine(JSON.stringify(src), JSON.stringify(dst))));
}

const log = createLogger('almadar:ui:skinning');

interface UrlCache<T> {
    loaded: Map<string, T>;
    requested: Set<string>;
    failed: Set<string>;
}

function createUrlCache<T>(): UrlCache<T> {
    return { loaded: new Map(), requested: new Set(), failed: new Set() };
}

/** One fetch per url: a failure is recorded in `failed` and never stored as a payload. */
function fetchOnce<T>(cache: UrlCache<T>, url: string, accepts: (json: T | null) => boolean, onReady: () => void): T | undefined {
    if (cache.requested.has(url)) return cache.loaded.get(url);
    cache.requested.add(url);
    fetch(url)
        .then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.json();
        })
        .then((json: T) => {
            if (!accepts(json)) throw new Error('payload has the wrong shape');
            cache.loaded.set(url, json);
        })
        .then(onReady, (error: Error) => {
            log.error('skin fetch failed', { url, error: error.message });
            cache.failed.add(url);
            onReady(); // repaint so fallback art shows
        });
    return undefined;
}

/** One named clip inside a rigbundle (`clips[name]`): fps metadata + pose frames. */
export interface RigBundleClip {
    fps?: number;
    frames: Pose[];
}

/** The exporter's full rig payload: mesh + skeleton + named clips in one JSON. */
export interface RigBundle {
    mesh?: SkinMesh;
    bones?: BoneDef[];
    clips?: Record<string, RigBundleClip>;
}

/** True when fetched JSON is a rigbundle (nested `mesh`/`bones`/`clips`) rather than a bare SkinMesh. */
export function isRigBundle(json: RigBundle | SkinMesh): json is RigBundle {
    return (json as RigBundle).mesh !== undefined || (json as RigBundle).bones !== undefined;
}

function isSkinMesh(json: RigBundle | SkinMesh | null): json is SkinMesh {
    return json !== null && 'vertices' in json && Array.isArray(json.vertices)
        && 'triangles' in json && Array.isArray(json.triangles);
}

function isRigPayload(json: RigBundle | SkinMesh | null): boolean {
    if (json === null) return false;
    if (!isRigBundle(json)) return isSkinMesh(json);
    return (json.mesh === undefined || isSkinMesh(json.mesh))
        && (json.bones === undefined || Array.isArray(json.bones));
}

const meshCache = createUrlCache<SkinMesh>();
const rigCache = createUrlCache<RigBundle | SkinMesh>();

/**
 * Get a parsed rigbundle (or bare SkinMesh) by URL, fetching+caching on first
 * request. Returns undefined until loaded; `onReady` fires once when the fetch
 * resolves so the caller can trigger a re-render. Accepts BOTH shapes: a bare
 * `{vertices, triangles}` mesh and a full `{mesh, bones, clips}` rigbundle.
 */
export function getRigBundle(url: string, onReady: () => void): RigBundle | SkinMesh | undefined {
    return fetchOnce(rigCache, url, isRigPayload, onReady);
}

/**
 * Get a parsed skin mesh by URL, fetching+caching on first request. Returns
 * undefined until loaded; `onReady` fires once when the fetch resolves so the
 * caller can trigger a re-render. Mirrors the atlas manifest cache in `atlasSlice`.
 */
export function getSkinMesh(url: string, onReady: () => void): SkinMesh | undefined {
    return fetchOnce(meshCache, url, isSkinMesh, onReady);
}

/** True when the mesh fetch for `url` has failed. */
export function skinMeshFailed(url: string): boolean {
    return meshCache.failed.has(url);
}

/** True when the rigbundle fetch for `url` has failed. */
export function rigBundleFailed(url: string): boolean {
    return rigCache.failed.has(url);
}

/** Axis-aligned bounds of skinned (or bind) vertices; null when empty. */
export function vertexBounds(points: [number, number][]): VertexBounds | null {
    return decodeVertexBoundsAnswer(JSON.parse(kernelEvaluator().skinVertexBounds(JSON.stringify(points))));
}
