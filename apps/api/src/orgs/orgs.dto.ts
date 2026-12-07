import type { MeResponse, OrgResponse } from '@audit/shared';

// /v1/me and /v1/org responses: the schemas live in @audit/shared so the web app parses the same shape.
export type { MeResponse, OrgResponse };
export type OrgMemberDto = OrgResponse['members'][number];
