'use client';
/**
 * ActivationBlock Molecule Component
 *
 * Pre-lesson activation prompt, inline above the open lesson. Invites learners to
 * surface prior knowledge; the thoughts save when the box is left after a change.
 * Emits `UI:SAVE_ACTIVATION { response }`.
 *
 * Event Contract:
 * - Emits: UI:SAVE_ACTIVATION { response }
 * - entityAware: false
 */

import type { A11yProps, ClassString } from '@almadar/core';
import React, { useState } from 'react';
import { Lightbulb } from 'lucide-react';
import { useEventBus } from '../../../core';
import { useTranslate } from '../../../core';
import { cn } from '../../../core';

import { domPassthrough } from '../../../core';
export interface ActivationBlockProps extends A11yProps {
  /** The prior-knowledge question */
  question: string;
  /** Pre-filled response from saved state */
  savedResponse?: string;
  /** Event name emitted on save/skip (as `UI:<saveEvent>`). Defaults to 'SAVE_ACTIVATION'. */
  saveEvent?: string;
  /** Additional CSS classes */
  className?: ClassString;
}

export const ActivationBlock: React.FC<ActivationBlockProps> = ({
  question,
  savedResponse,
  saveEvent = 'SAVE_ACTIVATION',
  className,
  ...rest
}) => {
  const [response, setResponse] = useState(savedResponse ?? '');
  const [saved, setSaved] = useState(savedResponse ?? '');
  const { emit } = useEventBus();
  const { t } = useTranslate();

  const handleBlur = () => {
    if (response === saved) return;
    emit(`UI:${saveEvent}`, { response });
    setSaved(response);
  };

  return (
    <div
      {...domPassthrough(rest)}
      className={cn(
        'bg-primary/10 border-heavy border-primary rounded-container p-5 mb-6',
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <Lightbulb className="text-primary flex-shrink-0 mt-1" size={24} />
        <div className="flex-1">
          <h4 className="heading-voice text-primary mb-2">{t('activation.title')}</h4>
          <p className="text-foreground mb-3 text-sm md:text-base">{question}</p>
          <textarea
            className="w-full p-3 border border-input rounded-field bg-card text-foreground focus:ring-2 focus:ring-ring focus:border-transparent text-sm"
            placeholder={t('activation.placeholder')}
            aria-label={t('activation.title')}
            value={response}
            onChange={(e) => setResponse(e.target.value)}
            onBlur={handleBlur}
            rows={2}
          />
        </div>
      </div>
    </div>
  );
};

ActivationBlock.displayName = 'ActivationBlock';
