import { kernelEvaluator, localeDirection, type OrbitalSchema } from '@almadar/core';
import { createTranslate, type I18nContextValue } from '../core/hooks/useTranslate';

/**
 * The locale a previewed program's route names, as the provider value it renders under: a preview follows its own
 * route as a served app's `LocaleRoot` follows the URL (EXEC: the locale is the route): the kernel's `localeOfPath`, the
 * locale the first segment names, else the host's own when declared, else the first declared. A program that declares none keeps the host's locale.
 */
export function routeLocaleValue(path: string | undefined, schema: OrbitalSchema | undefined, inherited: string): I18nContextValue | undefined {
  const locale = path === undefined || schema === undefined ? null : kernelEvaluator().localeOfPath(path, schema.locales ?? [], inherited);
  if (locale === null || locale === inherited) return undefined;
  const messages = schema?.messages?.[locale] ?? {};
  return { locale, direction: localeDirection(locale), messages, t: createTranslate(messages, locale) };
}
