'use client';
import React from 'react';
import type { A11yProps, AssetUrl, EventEmit } from '@almadar/core';
import { cn, domPassthrough, getTraitPresence, useEventBus, useTranslate } from '../../../core';
import { outputRect, traitOutputAt, type InspectedTrait } from '../../../hooks/useTraitInspector';

export type AnnotatedMediaType = 'image' | 'video' | 'content';

export interface AnnotatedPin {
  /** Row id the pin stands for */
  id: string;
  /** Horizontal position as a percentage of the media width (0-100) */
  x?: number;
  /** Vertical position as a percentage of the media height (0-100) */
  y?: number;
  /** Playback second the pin belongs to (video) */
  time?: number;
  /** Short text shown on hover */
  label?: string;
  /** A resolved pin is drawn muted */
  resolved?: boolean;
}

export type AnnotatedPlacePayload = { x: number; y: number; time: number; trait?: string; pattern?: string; text?: string };
export type AnnotatedPinPayload = { id: string };

/**
 * An image, a video or a live piece of content reviewers comment on in place: numbered pins sit where each comment was left, and a click on the media asks for a new one at that spot (and, for video, at that second).
 * @capabilities review an image, comment on a design, pin feedback, markup, annotate a video at a timestamp, proofing
 * @accessibleName title
 */
export interface AnnotatedMediaProps extends A11yProps {
  /** Image or video URL (unused for content) */
  src?: AssetUrl;
  /** What is annotated: an image or video at the URL, or the live content passed as children */
  mediaType?: AnnotatedMediaType;
  /** Accessible name of the media */
  title?: string;
  /** Comments to draw as numbered pins, in order */
  pins?: AnnotatedPin[];
  /** The pin to highlight */
  activePinId?: string;
  /** Whether a click on the media places a new pin; for content, the content is only interactive while this is off */
  placing?: boolean;
  /** Event fired when the media is clicked to place a pin; the payload carries x and y as percentages and the playback second (0 for an image) */
  placeEvent?: EventEmit<AnnotatedPlacePayload>;
  /** Traits whose output the inspector outlines while a pin is placed on content; the click then names the trait under it, its pattern and the clicked text */
  inspectTraits?: string[];
  /** Event fired when a pin is clicked; the payload names the pin's id */
  pinSelectEvent?: EventEmit<AnnotatedPinPayload>;
  /** Additional class names */
  className?: string;
  /** The live content to annotate when mediaType is content */
  children?: React.ReactNode;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
const clamp = (n: number): number => Math.min(100, Math.max(0, n));

export const AnnotatedMedia: React.FC<AnnotatedMediaProps> = ({
  src,
  mediaType = 'image',
  title,
  pins = [],
  activePinId,
  placing = true,
  placeEvent,
  pinSelectEvent,
  inspectTraits,
  className,
  children,
  ...rest
}) => {
  const eventBus = useEventBus();
  const { t } = useTranslate();
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = React.useState(0);

  const content = mediaType === 'content';
  const regionRef = React.useRef<HTMLDivElement>(null);
  const [inspected, setInspected] = React.useState<InspectedTrait | null>(null);
  const traitKey = (inspectTraits ?? []).join('\u0000');
  const inspecting = content && placing && placeEvent !== undefined && traitKey !== '';

  React.useEffect(() => {
    if (!inspecting) {
      setInspected(null);
      return undefined;
    }
    return getTraitPresence().watch(traitKey.split('\u0000'));
  }, [inspecting, traitKey]);

  const underPointer = React.useCallback(
    (clientX: number, clientY: number): { output: Element; target: Element } | null => {
      const region = regionRef.current;
      if (!inspecting || region === null || typeof document.elementsFromPoint !== 'function') return null;
      const picks = new Set(traitKey.split('\u0000'));
      const target = document.elementsFromPoint(clientX, clientY).find((el) => !el.hasAttribute('data-annotated-overlay') && !el.hasAttribute('data-annotated-inspect') && region.contains(el));
      if (target === undefined) return null;
      const output = traitOutputAt(target, picks);
      return output === null ? null : { output, target };
    },
    [inspecting, traitKey],
  );

  const inspect = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const hit = underPointer(event.clientX, event.clientY);
      const trait = hit?.output.getAttribute('data-trait-presence');
      const rect = hit === null ? null : outputRect(hit.output);
      setInspected(hit === null || trait == null || rect === null ? null : { trait, rect });
    },
    [underPointer],
  );

  const place = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!placing || !placeEvent) return;
      const frame = event.currentTarget;
      const box = frame.getBoundingClientRect();
      const width = content ? frame.scrollWidth || box.width : box.width;
      const height = content ? frame.scrollHeight || box.height : box.height;
      if (width === 0 || height === 0) return;
      const video = videoRef.current;
      if (video) video.pause();
      const spot = {
        x: round1(clamp(((event.clientX - box.left) / width) * 100)),
        y: round1(clamp(((event.clientY - box.top) / height) * 100)),
        time: video ? round1(video.currentTime) : 0,
      };
      const hit = underPointer(event.clientX, event.clientY);
      const trait = hit?.output.getAttribute('data-trait-presence');
      eventBus.emit(
        `UI:${placeEvent}`,
        hit === null || trait == null
          ? spot
          : { ...spot, trait, pattern: hit.target.closest('[data-pattern]')?.getAttribute('data-pattern') ?? '', text: (hit.target.textContent ?? '').trim() },
      );
      setInspected(null);
    },
    [placing, placeEvent, eventBus, content, underPointer],
  );

  const select = React.useCallback(
    (pin: AnnotatedPin) => (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      const video = videoRef.current;
      if (video && pin.time !== undefined) {
        video.currentTime = pin.time;
        video.pause();
      }
      if (pinSelectEvent) eventBus.emit(`UI:${pinSelectEvent}`, { id: pin.id });
    },
    [pinSelectEvent, eventBus],
  );

  const pinClass = (pin: AnnotatedPin): string =>
    cn(
      'flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-[length:var(--border-width)] border-background text-xs font-semibold shadow-elevation-interactive focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
      pin.resolved ? 'bg-muted text-muted-foreground' : 'bg-primary text-primary-foreground',
      pin.id === activePinId && 'ring-2 ring-ring ring-offset-2 ring-offset-background',
    );

  const placed = pins.filter((pin) => pin.x !== undefined && pin.y !== undefined);
  const timed = mediaType === 'video' ? pins.filter((pin) => pin.time !== undefined) : [];

  return (
    <div {...domPassthrough(rest)} className={cn('flex w-full flex-col gap-2', className)} data-pattern="annotated-media">
      <div
        ref={regionRef}
        className={cn('relative w-full', content ? '' : 'overflow-hidden rounded-md bg-muted', placing && placeEvent && 'cursor-crosshair')}
        onClick={place}
        role="region"
        aria-label={title || t('aria.annotatedMedia')}
      >
        {content ? (
          children
        ) : mediaType === 'video' ? (
          <video
            ref={videoRef}
            src={src}
            controls
            className="block w-full"
            onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
            onClick={(event) => event.preventDefault()}
          />
        ) : (
          <img src={src} alt={title || ''} className="block w-full select-none" draggable={false} />
        )}
        {content && placing && placeEvent ? (
          <div className="absolute inset-0 z-10 cursor-crosshair" data-annotated-overlay="" onMouseMove={inspecting ? inspect : undefined} onMouseLeave={() => setInspected(null)} />
        ) : null}
        {inspected !== null ? (
          <div
            className="pointer-events-none fixed z-30 rounded-sm border-2 border-primary bg-primary/10"
            style={{ left: inspected.rect.left, top: inspected.rect.top, width: inspected.rect.width, height: inspected.rect.height }}
          >
            <span className="absolute -top-6 left-0 rounded-sm bg-primary px-1.5 py-0.5 text-xs font-medium text-primary-foreground" data-annotated-inspect="">
              {inspected.trait}
            </span>
          </div>
        ) : null}
        {placed.map((pin) => (
          <button
            key={pin.id}
            type="button"
            className={cn('absolute', content && 'z-20', pinClass(pin))}
            style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
            onClick={select(pin)}
            title={pin.label}
            aria-label={pin.label || String(pins.indexOf(pin) + 1)}
            aria-pressed={pin.id === activePinId}
          >
            {pins.indexOf(pin) + 1}
          </button>
        ))}
      </div>
      {timed.length > 0 && duration > 0 ? (
        <div className="relative h-8 w-full rounded-md bg-muted" aria-label={t('aria.annotatedTimeline')}>
          {timed.map((pin) => (
            <button
              key={pin.id}
              type="button"
              className={cn('absolute top-1/2', pinClass(pin))}
              style={{ left: `${clamp(((pin.time ?? 0) / duration) * 100)}%` }}
              onClick={select(pin)}
              title={pin.label}
              aria-label={pin.label || String(pins.indexOf(pin) + 1)}
            >
              {pins.indexOf(pin) + 1}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
};

AnnotatedMedia.displayName = 'AnnotatedMedia';
