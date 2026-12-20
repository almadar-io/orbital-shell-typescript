'use client';
import React from 'react';
import type { A11yProps, AssetUrl, EventEmit, ClassString } from '@almadar/core';
import { cn, domPassthrough, getTraitPresence, placeInPage, useEventBus, useTranslate } from '../../../core';
import { outputRect, traitOutputAt, type InspectedTrait } from '../../../hooks/useTraitInspector';
import { renderAddressOf, type RenderAddress } from '../../../lib/derive-edit-focus';

const NO_ADDRESS: RenderAddress = { orbital: '', state: '', event: '', slot: '', path: '' };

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
  /** A short state shown as a chip beside the pin (for example "queued · 2nd" or "ready") */
  status?: string;
  /** Whether the pin is in the selection (with selectable) */
  selected?: boolean;
}

export type AnnotatedPlacePayload = { x: number; y: number; time: number; trait?: string; pattern?: string; text?: string; orbital?: string; state?: string; event?: string; slot?: string; path?: string };
export type AnnotatedPinPayload = { id: string };
export type AnnotatedSelectionPayload = { selectedIds: string[] };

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
  /** Whether pins can be selected: each placed pin gets a checkbox and shift-click toggles it */
  selectable?: boolean;
  /** Event fired when the selection changes; the payload lists the selected pins' ids (the data grid's selection contract) */
  selectionEvent?: EventEmit<AnnotatedSelectionPayload>;
  /** Content shown in a card anchored at the draft pin, for example the comment form of a pin just placed */
  draftContent?: React.ReactNode;
  /** The id of the pin the draft card is anchored to */
  draftPinId?: string;
  /** Event fired when a pointer goes down outside the open card and not on a pin, so the composer can close it */
  dismissEvent?: EventEmit<Record<string, never>>;
  /** Additional class names */
  className?: ClassString;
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
  selectable = false,
  selectionEvent,
  draftContent,
  draftPinId = 'draft',
  dismissEvent,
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
  const cardRef = React.useRef<HTMLDivElement>(null);
  const [inspected, setInspected] = React.useState<InspectedTrait | null>(null);
  const traitKey = (inspectTraits ?? []).join('\u0000');
  const inspectable = content && placeEvent !== undefined && traitKey !== '';
  const inspecting = inspectable && placing;

  // Watched for as long as the content can be annotated: a trait's output is wrapped while it is watched, so watching
  // only while placing would rebuild the content, and close what is open in it, each time placing is turned on.
  React.useEffect(() => (inspectable ? getTraitPresence().watch(traitKey.split('\u0000')) : undefined), [inspectable, traitKey]);
  React.useEffect(() => {
    if (!inspecting) setInspected(null);
  }, [inspecting]);

  const underPointer = React.useCallback(
    (clientX: number, clientY: number, pressed: EventTarget): { output: Element; target: Element; place: Element } | null => {
      const region = regionRef.current;
      if (!inspecting || region === null) return null;
      const picks = new Set(traitKey.split('\u0000'));
      if (pressed instanceof Element && !region.contains(pressed)) {
        const place = placeInPage(pressed);
        const output = traitOutputAt(place, picks);
        return output === null ? null : { output, target: pressed.closest('[role="menuitem"]') ?? pressed, place };
      }
      if (typeof document.elementsFromPoint !== 'function') return null;
      const target = document.elementsFromPoint(clientX, clientY).find((el) => !el.hasAttribute('data-annotated-overlay') && !el.hasAttribute('data-annotated-inspect') && region.contains(el));
      if (target === undefined) return null;
      const output = traitOutputAt(target, picks);
      return output === null ? null : { output, target, place: target };
    },
    [inspecting, traitKey],
  );

  const inspect = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const hit = underPointer(event.clientX, event.clientY, event.target);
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
      const hit = underPointer(event.clientX, event.clientY, event.target);
      const trait = hit?.output.getAttribute('data-trait-presence');
      eventBus.emit(
        `UI:${placeEvent}`,
        hit === null || trait == null
          ? spot
          : { ...spot, trait, pattern: (hit.target.closest('[data-pattern]') ?? hit.place.closest('[data-pattern]'))?.getAttribute('data-pattern') ?? '', text: (hit.target.textContent ?? '').trim(), ...(renderAddressOf(hit.place, trait) ?? NO_ADDRESS) },
      );
      setInspected(null);
    },
    [placing, placeEvent, eventBus, content, underPointer],
  );

  // Content opened from the annotated page (a menu, a popover) is drawn over the whole page, above the placing layer:
  // while placing, a press on it is a comment on it and never reaches it. The draft card's own overlays stay live.
  const overlayPress = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>): boolean => {
      const region = regionRef.current;
      const target = event.target;
      if (!inspecting || region === null || !(target instanceof Element) || region.contains(target)) return false;
      const place = placeInPage(target);
      return region.contains(place) && cardRef.current?.contains(place) !== true;
    },
    [inspecting],
  );
  const holdOverlay = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!overlayPress(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === 'click') place(event);
    },
    [overlayPress, place],
  );
  const inspectOverlay = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (overlayPress(event)) inspect(event);
    },
    [overlayPress, inspect],
  );

  const toggle = React.useCallback(
    (pin: AnnotatedPin) => {
      if (!selectionEvent) return;
      const selected = pins.filter((p) => p.selected === true).map((p) => p.id);
      const selectedIds = pin.selected === true ? selected.filter((id) => id !== pin.id) : pins.filter((p) => p.selected === true || p.id === pin.id).map((p) => p.id);
      eventBus.emit(`UI:${selectionEvent}`, { selectedIds });
    },
    [pins, selectionEvent, eventBus],
  );

  const select = React.useCallback(
    (pin: AnnotatedPin) => (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      if (selectable && event.shiftKey) {
        toggle(pin);
        return;
      }
      const video = videoRef.current;
      if (video && pin.time !== undefined) {
        video.currentTime = pin.time;
        video.pause();
      }
      if (pinSelectEvent) eventBus.emit(`UI:${pinSelectEvent}`, { id: pin.id });
    },
    [pinSelectEvent, eventBus, selectable, toggle],
  );

  const pinClass = (pin: AnnotatedPin): string =>
    cn(
      'flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-[length:var(--border-width)] border-background text-xs font-semibold shadow-elevation-interactive focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
      pin.resolved ? 'bg-muted text-muted-foreground' : 'bg-primary text-primary-foreground',
      (pin.id === activePinId || pin.selected === true) && 'ring-2 ring-ring ring-offset-2 ring-offset-background',
    );

  const placingActive = placing && placeEvent !== undefined;
  const placed = pins.filter((pin) => pin.x !== undefined && pin.y !== undefined);
  const draftPin = draftContent === undefined || draftContent === null ? undefined : placed.find((pin) => pin.id === draftPinId);
  const cardOpen = draftPin !== undefined;
  React.useEffect(() => {
    if (!cardOpen || !dismissEvent) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && cardRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest('[data-annotated-pin]')) return;
      eventBus.emit(`UI:${dismissEvent}`, {});
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [cardOpen, dismissEvent, eventBus]);
  const timed = mediaType === 'video' ? pins.filter((pin) => pin.time !== undefined) : [];

  return (
    <div {...domPassthrough(rest)} className={cn('flex w-full flex-col gap-2', className)} data-pattern="annotated-media">
      <div
        ref={regionRef}
        className={cn('relative w-full', content ? '' : 'overflow-hidden rounded-md bg-muted', placing && placeEvent && 'cursor-crosshair')}
        onClick={place}
        onClickCapture={inspecting ? holdOverlay : undefined}
        onPointerDownCapture={inspecting ? holdOverlay : undefined}
        onMouseDownCapture={inspecting ? holdOverlay : undefined}
        onMouseMove={inspecting ? inspectOverlay : undefined}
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
            className="pointer-events-none fixed z-30 rounded-sm border-[length:var(--border-width)] border-primary bg-primary/10"
            style={{ left: inspected.rect.left, top: inspected.rect.top, width: inspected.rect.width, height: inspected.rect.height }}
          >
            <span className="absolute -top-6 left-0 rounded-sm bg-primary px-1.5 py-0.5 text-xs font-medium text-primary-foreground" data-annotated-inspect="">
              {inspected.trait}
            </span>
          </div>
        ) : null}
        {placed.map((pin) => (
          <React.Fragment key={pin.id}>
            <button
              type="button"
              className={cn('absolute', content && 'z-20', placingActive && 'pointer-events-none', pinClass(pin))}
              style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
              onClick={select(pin)}
              data-annotated-pin=""
              title={pin.label}
              aria-label={pin.label || String(pins.indexOf(pin) + 1)}
              aria-pressed={pin.id === activePinId}
            >
              {pins.indexOf(pin) + 1}
            </button>
            {selectable && pin.id !== draftPinId ? (
              <input
                type="checkbox"
                className={cn('absolute h-4 w-4 -translate-y-1/2 cursor-pointer accent-primary', content && 'z-20', placingActive && 'pointer-events-none')}
                style={{ left: `calc(${pin.x}% + 1.25rem)`, top: `${pin.y}%` }}
                checked={pin.selected === true}
                aria-label={t('aria.selectComment', { n: pins.indexOf(pin) + 1 })}
                onClick={(event) => event.stopPropagation()}
                onChange={() => toggle(pin)}
              />
            ) : null}
            {pin.status ? (
              <span
                className={cn('pointer-events-none absolute -translate-y-1/2 whitespace-nowrap rounded-full bg-card px-2 py-0.5 text-xs text-foreground shadow-elevation-card', content && 'z-20')}
                style={{ left: selectable && pin.id !== draftPinId ? `calc(${pin.x}% + 2.75rem)` : `calc(${pin.x}% + 1.25rem)`, top: `${pin.y}%` }}
              >
                {pin.status}
              </span>
            ) : null}
          </React.Fragment>
        ))}
        {draftPin !== undefined ? (
          <div
            className={cn(
              'absolute z-30 w-80 max-w-[90%] rounded-container border-[length:var(--border-width)] border-border bg-card p-3 text-card-foreground shadow-elevation-popover',
              (draftPin.x ?? 0) > 55 ? '-translate-x-full -ml-5' : 'ml-5',
              (draftPin.y ?? 0) > 60 ? '-translate-y-full' : '',
            )}
            style={{ left: `${draftPin.x}%`, top: `${draftPin.y}%` }}
            ref={cardRef}
            onClick={(event) => event.stopPropagation()}
            data-annotated-draft=""
          >
            {draftContent}
          </div>
        ) : null}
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
              data-annotated-pin=""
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
