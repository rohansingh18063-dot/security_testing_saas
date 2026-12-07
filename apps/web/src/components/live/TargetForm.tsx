"use client";

import { useState } from "react";
import { ErrorNotice } from "@/components/projects/ErrorNotice";
import { useCreateLiveTarget } from "@/lib/live/api";

/**
 * Add a site. The only client check is "not empty and looks like a host or URL": the server parses the URL,
 * keeps scheme, host and port only, and rejects private, internal and metadata addresses for good.
 */
export function TargetForm({ featureEnabled, onCreated }: { featureEnabled: boolean; onCreated?: (targetId: string) => void }) {
  const [url, setUrl] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const create = useCreateLiveTarget();

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const v = url.trim();
        if (v.length < 4) {
          setLocalError("Enter the address of the site, for example https://www.example.com");
          return;
        }
        setLocalError(null);
        create.mutate({ baseUrl: v }, { onSuccess: (r) => { setUrl(""); onCreated?.(r.target.id); } });
      }}
    >
      <div>
        <label htmlFor="target-url" className="text-sm font-medium">
          Site address
        </label>
        <input
          id="target-url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://www.example.com"
          maxLength={2048}
          autoComplete="off"
          className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-performance-amber-700"
          aria-describedby="target-url-help"
        />
        <p id="target-url-help" className="mt-1 text-xs text-slate-600">
          Only add a site you own or are allowed to test. Addresses on private or internal networks (such as localhost) are always refused. Only an
          owner can add a site.
        </p>
        {!featureEnabled ? (
          <p className="mt-1 text-xs text-slate-700" data-testid="target-form-feature-off">
            Adding a site is unavailable while live scanning is switched off on this platform.
          </p>
        ) : null}
      </div>
      {localError ? <p role="alert" className="text-sm text-performance-amber-900">{localError}</p> : null}
      {create.error ? <ErrorNotice title="Could not add the site" error={create.error} /> : null}
      <button
        type="submit"
        data-testid="target-submit"
        disabled={create.isPending || !featureEnabled}
        className="min-h-[44px] rounded-lg bg-performance-amber-700 px-4 text-sm font-medium text-white hover:bg-performance-amber-900 focus:outline-none focus:ring-2 focus:ring-performance-amber-700 focus:ring-offset-2 disabled:opacity-50"
      >
        Add site
      </button>
    </form>
  );
}
