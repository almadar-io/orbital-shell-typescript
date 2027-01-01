'use client';
/**
 * TourSpotlight Molecule
 *
 * One step of a guided tour, pinned to an element the page already shows: the
 * element whose `id` is `targetId` is scrolled into view, ringed, and left lit
 * in a hole of a dimmed page, and the step's card opens beside it. The card's
 * body (`content`) carries the tour's own text and buttons.
 */
import type { EventEmit, A11yProps } from "@almadar/core";
import React, { useEffect } from "react";
import { cn } from '../../../core';
import { useEventBus } from '../../../core';
import { ThemedPortal } from "../../../lib/ThemedPortal";
import { Typography } from '../../../core';
import { Button } from '../../../core';
import { useTranslate } from '../../../core';
import { Coachmark, useAnchorRect, type CoachmarkPlacement } from "./Coachmark";

export interface TourSpotlightProps extends A11yProps {
  /** The `id` of the element this step explains. */
  targetId: string;
  /** Side of the element the card sits on. @default 'bottom' */
  placement?: CoachmarkPlacement;
  /** The card's heading. */
  title?: string;
  /** The card's body: the step's text, progress and buttons. */
  content: React.ReactNode;
  /** Emitted as UI:{dismissEvent} when the card's close button or Escape is pressed. */
  dismissEvent?: EventEmit<Record<string, never>>;
  /** Dim everything but the element. @default true */
  dim?: boolean;
  /** Space between the element and its ring, in px. @default 6 */
  cutoutPadding?: number;
  /** Keep the card in a fixed corner above the page's bottom bar instead of beside the element, so it stays in view while the reader works on the page. @default false */
  docked?: boolean;
}

const DIM = "fixed z-[45] bg-scrim pointer-events-none";

export const TourSpotlight: React.FC<TourSpotlightProps> = ({
  targetId,
  placement = "bottom",
  title,
  content,
  dismissEvent,
  dim = true,
  cutoutPadding = 6,
  docked = false,
  ...rest
}) => {
  const eventBus = useEventBus();
  const { t } = useTranslate();
  const anchor = `[id="${targetId}"]`;
  const rect = useAnchorRect(anchor, targetId !== "");

  useEffect(() => {
    if (targetId === "" || typeof document === "undefined") return;
    document.getElementById(targetId)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [targetId]);

  if (targetId === "" || typeof document === "undefined") return null;

  const dismiss = (): void => {
    if (dismissEvent) eventBus.emit(`UI:${dismissEvent}`, {});
  };

  const p = cutoutPadding;
  const hole = rect
    ? { top: Math.max(0, rect.top - p), left: Math.max(0, rect.left - p), right: rect.right + p, bottom: rect.bottom + p }
    : null;

  return (
    <>
      <ThemedPortal>
        {dim && hole && (
          <>
            <div className={DIM} style={{ top: 0, left: 0, right: 0, height: hole.top }} />
            <div className={DIM} style={{ top: hole.bottom, left: 0, right: 0, bottom: 0 }} />
            <div className={DIM} style={{ top: hole.top, left: 0, width: hole.left, height: hole.bottom - hole.top }} />
            <div className={DIM} style={{ top: hole.top, left: hole.right, right: 0, height: hole.bottom - hole.top }} />
          </>
        )}
        {hole && (
          <div
            data-tour-ring
            className={cn("fixed z-[46] pointer-events-none rounded-lg ring-2 ring-primary")}
            style={{ top: hole.top, left: hole.left, width: hole.right - hole.left, height: hole.bottom - hole.top }}
          />
        )}
      </ThemedPortal>
      {docked ? (
        <ThemedPortal>
          <div
            data-tour-docked
            role="dialog"
            aria-label={rest["aria-label"] ?? title}
            className={cn(
              "fixed z-50 bottom-20 right-4 w-80 max-w-[calc(100vw-2rem)]",
              "rounded-lg border border-border bg-surface p-4 shadow-elevation-popover",
            )}
          >
            <Button
              variant="ghost"
              size="sm"
              icon="close"
              aria-label={t('aria.dismiss')}
              onClick={dismiss}
              className="absolute top-1 right-1 text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
            />
            {title ? (
              <Typography variant="body1" weight="semibold" className="pr-6 mb-1">
                {title}
              </Typography>
            ) : null}
            <Typography variant="body2" color="muted" as="div">
              {content}
            </Typography>
          </div>
        </ThemedPortal>
      ) : (
        <Coachmark open anchor={anchor} placement={placement} fallbackCentered title={title} onDismiss={dismiss} {...rest}>
          {content}
        </Coachmark>
      )}
    </>
  );
};

TourSpotlight.displayName = "TourSpotlight";
