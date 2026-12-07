import type { LiveChallengeDto } from "@/lib/live/types";

/**
 * How to prove you control a site. The code is a challenge, not a password: it only proves that whoever added the
 * site can also change the site's DNS or files. Text only.
 */
export function OwnershipInstructions({ challenge }: { challenge: LiveChallengeDto }) {
  return (
    <div className="space-y-4 text-sm" data-testid="ownership-instructions">
      <p>Do ONE of the two options, then press the matching Check button. You do not need both.</p>
      <div className="space-y-1">
        <h4 className="font-semibold">Option 1: a DNS TXT record</h4>
        <p>Add a TXT record at your DNS provider with this name and value. DNS changes can take a while to appear.</p>
        <dl className="grid gap-1 rounded-lg bg-performance-amber-50 p-3">
          <div>
            <dt className="text-xs text-slate-600">Name</dt>
            <dd>
              <code className="break-all">{challenge.dnsTxt.name}</code>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-600">Value</dt>
            <dd>
              <code className="break-all">{challenge.dnsTxt.value}</code>
            </dd>
          </div>
        </dl>
      </div>
      <div className="space-y-1">
        <h4 className="font-semibold">Option 2: a file on your site</h4>
        <p>Publish a plain text file at this address. Its whole content must be exactly the code below and nothing else.</p>
        <dl className="grid gap-1 rounded-lg bg-performance-amber-50 p-3">
          <div>
            <dt className="text-xs text-slate-600">Address</dt>
            <dd>
              <code className="break-all">{challenge.wellKnownFile.url}</code>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-600">File content</dt>
            <dd>
              <code className="break-all">{challenge.wellKnownFile.body}</code>
            </dd>
          </div>
        </dl>
      </div>
      <p className="text-xs text-slate-600">
        Verification expires after a while and has to be repeated. Remove the record or file whenever you stop wanting scans: the site is then
        no longer verified after its next check.
      </p>
    </div>
  );
}
