'use client';
/**
 * PageHint Molecule
 *
 * Explains the part of the page the reader is pointing at, in one strip pinned
 * across the top of the page. Every shown hint joins one list; the strip shows
 * the last one that joined, so a part inside another (a dot inside a chart)
 * wins over the part around it, and leaving it shows the outer one again.
 * A `Tooltip` with `position="page"` joins the same list while it is shown.
 */
import type { A11yProps, ClassString } from "@almadar/core";
import React, { useEffect, useId, useSyncExternalStore } from "react";
import { Typography } from "../../../core";
import { cn } from "../../../core";
import { ThemedPortal } from "../../../lib/ThemedPortal";

export interface PageHintProps extends A11yProps {
  /** The part's name. */
  title?: string;
  /** What the part is and why it matters. */
  message: React.ReactNode;
  /** Additional CSS classes for the strip. */
  className?: ClassString;
}

interface Entry {
  id: string;
  title?: string;
  message: React.ReactNode;
  className?: ClassString;
}

let entries: Entry[] = [];
const listeners = new Set<() => void>();

function announce(): void {
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

function topEntry(): Entry | null {
  return entries.length === 0 ? null : entries[entries.length - 1];
}

/** Show or update a hint; a hint already shown keeps its place in the list. */
export function showPageHint(entry: Entry): void {
  const i = entries.findIndex((e) => e.id === entry.id);
  entries = i === -1 ? [...entries, entry] : entries.map((e, j) => (j === i ? entry : e));
  announce();
}

export function hidePageHint(id: string): void {
  if (!entries.some((e) => e.id === id)) return;
  entries = entries.filter((e) => e.id !== id);
  announce();
}

/** The strip, drawn by whichever hint is on top of the list. */
export function PageHintStrip({ id }: { id: string }): React.ReactElement | null {
  const entry = useSyncExternalStore(subscribe, topEntry, topEntry);
  if (entry === null || entry.id !== id || typeof document === "undefined") return null;
  return (
    <ThemedPortal>
      <div
        data-page-hint
        role="status"
        aria-live="polite"
        className={cn(
          "fixed top-0 left-0 right-0 z-[1250] pointer-events-none",
          "flex items-baseline gap-2 px-4 py-2",
          "bg-surface border-b border-border shadow-elevation-popover",
          entry.className,
        )}
      >
        {entry.title ? (
          <Typography variant="body2" weight="semibold" className="shrink-0">
            {entry.title}
          </Typography>
        ) : null}
        <Typography variant="body2" color="muted" as="div" className="min-w-0">
          {entry.message}
        </Typography>
      </div>
    </ThemedPortal>
  );
}

export const PageHint: React.FC<PageHintProps> = ({ title, message, className }) => {
  const id = useId();
  useEffect(() => {
    showPageHint({ id, title, message, className });
  }, [id, title, message, className]);
  useEffect(() => () => hidePageHint(id), [id]);
  return <PageHintStrip id={id} />;
};

PageHint.displayName = "PageHint";
