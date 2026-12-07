"use client";

import { IMPLEMENTED_MODULES, MODULE_REGISTRY, PROFILES, type ModuleInfo } from "@audit/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "./WizardShell";
import { useWizard } from "./WizardProvider";
import type { WizardProfile } from "./wizard-state";

const PROFILE_CARDS: { id: WizardProfile; label: string; text: string }[] = [
  { id: "quick", label: "Quick", text: "The highest-priority basics only. Shortest run." },
  { id: "standard", label: "Standard", text: "The quick checks plus the broader security and quality checks." },
  { id: "deep", label: "Deep", text: "Everything that can run without a live site or running your tests. Takes the longest." },
  { id: "custom", label: "Custom", text: "You tick exactly which modules to include." },
];

type Group = "repo" | "tests" | "live";

const GROUPS: { id: Group; title: string; badge: string; help: string }[] = [
  { id: "repo", title: "Checks on your code only", badge: "Repo only", help: "Read your uploaded code. Nothing is run." },
  { id: "tests", title: "Checks that run your tests", badge: "Runs your tests", help: "Run your project's tests in an isolated sandbox." },
  { id: "live", title: "Checks on a live site", badge: "Needs a live site", help: "Test a running website you have proven you own." },
];

function groupOf(m: ModuleInfo): Group {
  return m.needsLiveTarget ? "live" : m.needsModeB ? "tests" : "repo";
}

/** Module ids a profile selects (custom: the user's ticks). */
export function selectedModuleIds(profile: WizardProfile | null, custom: readonly string[]): string[] {
  if (!profile) return [];
  if (profile === "custom") return [...custom];
  return [...PROFILES[profile]];
}

export function ModulesStep() {
  const router = useRouter();
  const { state, setProfile, toggleModule, advance } = useWizard();
  const profile = state.profile;
  const selected = new Set(selectedModuleIds(profile, state.customModules));
  const implemented = new Set<string>(IMPLEMENTED_MODULES);
  const canContinue = profile !== null && selected.size > 0;

  return (
    <div className="space-y-6">
      {implemented.size === 0 ? (
        <p role="note" className="rounded-xl border border-audits-violet-200 bg-audits-violet-50 p-4 text-sm text-audits-violet-900">
          No analysis module is built yet. Whatever you choose here, the audit will detect your stack and record
          each chosen module as <strong>Not assessed</strong>. Each module below shows the phase it is planned for.
        </p>
      ) : null}

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-slate-900">How thorough should the audit be?</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {PROFILE_CARDS.map((c) => {
            const checked = profile === c.id;
            const count = c.id === "custom" ? state.customModules.length : PROFILES[c.id].length;
            return (
              // eslint-disable-next-line jsx-a11y/label-has-associated-control -- input is nested; text is in child spans
              <label
                key={c.id}
                className={`flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border p-3 focus-within:ring-2 focus-within:ring-audits-violet-700 ${
                  checked ? "border-audits-violet-700 bg-audits-violet-50" : "border-slate-300"
                }`}
              >
                <input
                  type="radio"
                  name="profile"
                  value={c.id}
                  checked={checked}
                  onChange={() => setProfile(c.id)}
                  className="mt-1 h-5 w-5 accent-audits-violet-700"
                />
                <span className="space-y-1 text-sm">
                  <span className="block font-semibold text-slate-900">{c.label}</span>
                  <span className="block text-slate-700">{c.text}</span>
                  <span className="block text-xs text-slate-700">
                    {count} {count === 1 ? "module" : "modules"}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {profile ? (
        <div className="space-y-5">
          {GROUPS.map((g) => {
            const mods = MODULE_REGISTRY.filter((m) => groupOf(m) === g.id);
            if (mods.length === 0) return null;
            return (
              <fieldset key={g.id} className="space-y-2">
                <legend className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                  {g.title}
                  <span className="rounded-full border border-audits-violet-200 bg-audits-violet-50 px-2 py-0.5 text-xs font-medium text-audits-violet-900">
                    {g.badge}
                  </span>
                </legend>
                <p className="text-xs text-slate-700">{g.help}</p>
                <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                  {mods.map((m) => {
                    const on = selected.has(m.id);
                    const inputId = `module-${m.id}`;
                    const custom = profile === "custom";
                    return (
                      <li key={m.id} className="flex min-h-[44px] items-center gap-3 px-3 py-2">
                        {custom ? (
                          <input
                            id={inputId}
                            type="checkbox"
                            checked={on}
                            onChange={() => toggleModule(m.id)}
                            className="h-5 w-5 accent-audits-violet-700"
                          />
                        ) : (
                          <span aria-hidden="true" className={`w-5 text-center text-sm ${on ? "text-audits-violet-700" : "text-slate-400"}`}>
                            {on ? "✓" : "–"}
                          </span>
                        )}
                        <label htmlFor={custom ? inputId : undefined} className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                          <span className="font-medium text-slate-900">
                            {m.id} {m.name}
                          </span>
                          {!custom ? (
                            <span className="text-xs text-slate-700">{on ? "Included" : "Not included in this profile"}</span>
                          ) : null}
                          {!implemented.has(m.id) ? (
                            <span className="text-xs text-slate-700">Planned for Phase {m.plannedPhase}</span>
                          ) : null}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            );
          })}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Link href="/audits/new" className={SECONDARY_BUTTON}>
          Back
        </Link>
        <button
          type="button"
          className={PRIMARY_BUTTON}
          disabled={!canContinue}
          onClick={() => {
            advance(1);
            router.push("/audits/new/plan");
          }}
        >
          Preview the plan
        </button>
        {!canContinue ? (
          <span className="text-sm text-slate-700">
            {profile === "custom" ? "Tick at least one module to continue." : "Choose a profile to continue."}
          </span>
        ) : null}
      </div>
    </div>
  );
}
