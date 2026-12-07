// CLI used inside the sandbox container:
//   node dist/cli.js --zip /in/upload.zip --out /out/tree --manifest /out/manifest.json
// Exit 0 whenever a manifest was written (the worker reads manifest.status); exit 2 if it could not be.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { validateArchive } from './validate.js';

async function main(): Promise<number> {
  let values: { zip?: string; out?: string; manifest?: string };
  try {
    ({ values } = parseArgs({
      options: { zip: { type: 'string' }, out: { type: 'string' }, manifest: { type: 'string' } },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    process.stderr.write(`usage: cli --zip <file> --out <dir> --manifest <file> (${(err as Error).message})\n`);
    return 2;
  }
  if (!values.zip || !values.out || !values.manifest) {
    process.stderr.write('usage: cli --zip <file> --out <dir> --manifest <file>\n');
    return 2;
  }

  const manifest = await validateArchive(values.zip, values.out, {}, (err) => {
    // Only the error type and code go to the container log: fs error messages embed paths, which are
    // derived from archive entry names.
    const e = err as { name?: string; code?: string };
    process.stderr.write(`internal error: ${e?.name ?? 'unknown'} ${e?.code ?? ''}\n`);
  });

  try {
    await mkdir(path.dirname(values.manifest), { recursive: true });
    await writeFile(values.manifest, JSON.stringify(manifest), { mode: 0o644 });
  } catch (err) {
    process.stderr.write(`could not write manifest: ${(err as Error).message}\n`);
    return 2;
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    process.stderr.write(`fatal: ${(err as Error).message}\n`);
    process.exit(2);
  },
);
