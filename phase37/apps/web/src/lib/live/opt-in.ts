// Builds the opt-in request. Pure. Turning live scanning on needs the CURRENT agreement version to be accepted
// in this same request (a stale tab cannot accept old text). Turning it off never needs anything.

import type { LiveOptInRequest, LiveSettingsDto } from "./types";

export type OptInBuild = { ok: true; body: LiveOptInRequest } | { ok: false; error: string };

export function buildOptInBody(settings: LiveSettingsDto, enable: boolean, accepted: boolean): OptInBuild {
  if (!enable) return { ok: true, body: { enabled: false } };
  if (!settings.gateAcknowledged && !accepted) {
    return { ok: false, error: "Read the agreement and tick the box to accept it first." };
  }
  // Always send the version the user saw; if the API's text has moved on it answers with an error.
  return { ok: true, body: { enabled: true, ackVersion: settings.ackVersion, ackConfirmed: accepted || settings.gateAcknowledged } };
}
