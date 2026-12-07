import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';

/** Matches ArtifactRegisterRequestSchema (<= 52428800 bytes). */
export const SBOM_MAX_BYTES = 50 * 1024 * 1024;

export class SbomError extends Error {
  constructor(
    readonly code: 'missing' | 'too_large' | 'invalid',
    message: string,
  ) {
    super(message);
    this.name = 'SbomError';
  }
}

export interface ValidatedSbom {
  sizeBytes: number;
  /** Lowercase hex, 64 chars. */
  sha256: string;
}

/**
 * Checks the SBOM Trivy wrote: size cap, valid JSON, bomFormat === 'CycloneDX'. The file is data
 * produced inside the sandbox, so it is never trusted blindly. Error messages carry no file content.
 */
export async function validateSbomFile(path: string): Promise<ValidatedSbom> {
  let size: number;
  try {
    const s = await stat(path);
    if (!s.isFile()) throw new SbomError('missing', 'SBOM is not a regular file');
    size = s.size;
  } catch (e) {
    if (e instanceof SbomError) throw e;
    throw new SbomError('missing', 'SBOM file not found');
  }
  if (size > SBOM_MAX_BYTES) throw new SbomError('too_large', 'SBOM exceeds the size limit');

  const buf = await readFile(path);
  // Re-check after reading: the file could have grown between stat and read.
  if (buf.length > SBOM_MAX_BYTES) throw new SbomError('too_large', 'SBOM exceeds the size limit');

  let doc: unknown;
  try {
    doc = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new SbomError('invalid', 'SBOM is not valid JSON');
  }
  if (doc === null || typeof doc !== 'object' || (doc as { bomFormat?: unknown }).bomFormat !== 'CycloneDX') {
    throw new SbomError('invalid', 'SBOM is not a CycloneDX document');
  }
  return { sizeBytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') };
}

/** The server accepts exactly this key (auditArtifactKey in the API). */
export function sbomObjectKey(orgId: string, auditId: string): string {
  return `tenants/${orgId.toLowerCase()}/audits/${auditId.toLowerCase()}/sbom.cdx.json`;
}

export interface UploadSbomOpts {
  s3: Pick<S3Client, 'send'>;
  bucket: string;
  key: string;
  filePath: string;
  sizeBytes: number;
}

/** Streams the file to S3 (PutObject needs ContentLength for a stream body). Must complete BEFORE the API registration. */
export async function uploadSbom(o: UploadSbomOpts): Promise<void> {
  await o.s3.send(
    new PutObjectCommand({
      Bucket: o.bucket,
      Key: o.key,
      Body: createReadStream(o.filePath),
      ContentLength: o.sizeBytes,
      ContentType: 'application/vnd.cyclonedx+json',
    }),
  );
}
