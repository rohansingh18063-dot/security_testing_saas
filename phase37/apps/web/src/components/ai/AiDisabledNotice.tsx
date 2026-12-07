import Link from "next/link";

/**
 * Shown when the API answers 503 ai_disabled. AI is off by default; this is an
 * expected state, not an error, so it is neutral and does not use alert styling.
 */
export function AiDisabledNotice({ showSettingsLink = true }: { showSettingsLink?: boolean }) {
  return (
    <section aria-label="AI is switched off" className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800">
      <p className="font-semibold">AI features are switched off</p>
      <p>
        Nothing from your project is sent to any AI provider. All results on this page of the product come from the
        built-in checks only. AI is off by default and a platform administrator must turn it on.
      </p>
      {showSettingsLink ? (
        <p>
          <Link href="/settings/ai" className="text-settings-cyan-700 underline">
            Read the AI data-handling choices
          </Link>
        </p>
      ) : null}
    </section>
  );
}
