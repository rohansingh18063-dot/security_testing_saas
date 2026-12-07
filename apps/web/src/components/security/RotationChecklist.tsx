/** Plain-language steps shown when secrets were found. Order matters: rotate first. */
export function RotationChecklist() {
  return (
    <section aria-labelledby="rotation-title" className="space-y-2 rounded-xl border border-security-rose-200 bg-security-rose-50 p-4 text-security-rose-900">
      <h2 id="rotation-title" className="font-heading text-lg font-semibold">
        What to do about these secrets
      </h2>
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>Revoke or rotate each key at the provider first. Treat every listed value as exposed.</li>
        <li>Replace the value in code with an environment variable or a secret manager.</li>
        <li>Remove the value from the code files.</li>
        <li>Remember it may still exist in git history or in old copies of the code. Rotating is the only safe fix.</li>
        <li>Add a pre-commit secret scan so new secrets are caught before they are committed.</li>
      </ol>
    </section>
  );
}
