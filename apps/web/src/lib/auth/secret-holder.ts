// In-memory holder for the one-time enrolment secret and recovery codes. Deliberately NOT React Query, not web storage
// and not a module-level singleton: each enrolment page instance owns one holder and clears it on unmount.

export interface EnrolSecrets {
  secretBase32: string;
  otpauthUri: string;
}

export class SecretHolder {
  private secret: EnrolSecrets | null = null;
  private codes: string[] | null = null;

  setSecret(s: EnrolSecrets): void {
    this.secret = { secretBase32: s.secretBase32, otpauthUri: s.otpauthUri };
  }
  getSecret(): EnrolSecrets | null {
    return this.secret;
  }
  setRecoveryCodes(c: readonly string[]): void {
    this.codes = [...c];
  }
  getRecoveryCodes(): readonly string[] | null {
    return this.codes;
  }
  /** Drops everything (call from the unmount cleanup and once the user has confirmed they saved the codes). */
  clear(): void {
    this.secret = null;
    this.codes = null;
  }
  isEmpty(): boolean {
    return this.secret === null && this.codes === null;
  }
}
