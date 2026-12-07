import { Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import type { AuthUser } from '../auth';
import type { MeResponse, OrgResponse } from './orgs.dto';

@Injectable()
export class OrgsService {
  constructor(private readonly db: DbService) {}

  async getMe(user: AuthUser): Promise<MeResponse> {
    // Tenant data (organization name) is read inside a tenant transaction so RLS applies.
    const org = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<{ id: string; name: string }>(
        'SELECT id, name FROM organizations WHERE id = $1',
        [user.orgId],
      );
      return res.rows[0];
    });
    if (!org) throw new NotFoundException();

    const email = await this.getUserEmail(user.userId);
    return {
      user: { id: user.userId, email },
      org: { id: org.id, name: org.name },
      role: user.role,
    } as MeResponse;
  }

  async getOrg(user: AuthUser): Promise<OrgResponse> {
    const { org, members } = await this.db.withTenant(
      { orgId: user.orgId, userId: user.userId },
      async (client) => {
        const orgRes = await client.query<{ id: string; name: string }>(
          'SELECT id, name FROM organizations WHERE id = $1',
          [user.orgId],
        );
        // SECURITY DEFINER function (migration 0005). It returns rows only when the argument equals
        // app.current_org_id, which withTenant sets, so it cannot list another tenant's members.
        const memRes = await client.query<{ user_id: string; email: string; role: 'owner' | 'member' }>(
          'SELECT user_id, email, role FROM org_member_directory($1::uuid) ORDER BY user_id',
          [user.orgId],
        );
        return { org: orgRes.rows[0], members: memRes.rows };
      },
    );
    if (!org) throw new NotFoundException();

    return {
      id: org.id,
      name: org.name,
      members: members.map((m) => ({ userId: m.user_id, email: m.email, role: m.role })),
    };
  }

  // Calls SECURITY DEFINER auth_get_user_public (see apps/api/db/REQUESTED_FUNCTIONS.md).
  // withoutTenant is correct here: users is global and this is an auth_* style function, not tenant data.
  private async getUserEmail(userId: string): Promise<string> {
    const row = await this.db.withoutTenant(async (client) => {
      const res = await client.query<{ user_id: string; email: string }>(
        'SELECT user_id, email FROM auth_get_user_public($1::uuid)',
        [userId],
      );
      return res.rows[0];
    });
    if (!row) throw new NotFoundException();
    return row.email;
  }
}
