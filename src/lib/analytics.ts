export const PLAUSIBLE_INIT_SCRIPT =
  'window.plausible=window.plausible||function(){(plausible.q=plausible.q||[]).push(arguments)},plausible.init=plausible.init||function(i){plausible.o=i||{}};plausible.init()';

/**
 * Validates and normalises the optional Plausible Analytics script URL.
 * Returns undefined when unset or blank so analytics are omitted outside configured builds.
 */
export function resolvePlausibleScriptUrl(rawUrl: string | undefined): string | undefined {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return undefined;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid PLAUSIBLE_SCRIPT_URL: "${trimmed}" is not a valid URL.`);
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(`Invalid PLAUSIBLE_SCRIPT_URL: "${trimmed}" must use https://.`);
  }

  return parsed.toString();
}
