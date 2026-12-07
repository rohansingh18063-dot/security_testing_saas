import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { ProjectFromGithubRequestSchema, SyncRequestSchema } from '@audit/shared';
import type {
  GithubBranchDto,
  GithubCommitDto,
  GithubInstallationDto,
  GithubRepoDto,
  ProjectDto,
  ProjectFromGithubRequest,
  SyncRequest,
} from '@audit/shared';
import { CurrentUser, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { GithubConfiguredGuard, GithubOAuthConfiguredGuard } from './github-configured.guard';
import { GithubCallbackError, GithubService } from './github.service';
import type { SyncResult } from './github-sync.service';

const fromGithubPipe = new ZodValidationPipe(ProjectFromGithubRequestSchema);
const syncPipe = new ZodValidationPipe(SyncRequestSchema);
// Accepts { enabled } (what the web client sends) or { autoSync } (shared AutoSyncRequestSchema name).
const autoSyncPipe = new ZodValidationPipe(
  z
    .object({ enabled: z.boolean().optional(), autoSync: z.boolean().optional() })
    .strict()
    .refine((b) => (b.enabled ?? b.autoSync) !== undefined, { message: 'enabled is required' }),
);

/**
 * Session-authenticated GitHub endpoints. Routes sit under the global /v1 prefix. The global CsrfGuard covers
 * POST/PATCH/DELETE (the browser sends the double-submit token); GET routes are safe methods.
 *
 * Route-order note: POST projects/from-github is a static two-segment path; ProjectsController declares only
 * POST projects and POST projects/:id/uploads, so there is no overlap whatever the import order.
 */
@Controller()
@UseGuards(GithubConfiguredGuard, SessionGuard)
export class GithubController {
  constructor(private readonly github: GithubService) {}

  @Get('github/install-url')
  @UseGuards(GithubOAuthConfiguredGuard)
  @Header('Cache-Control', 'no-store')
  installUrl(@CurrentUser() user: AuthUser): { url: string } {
    return this.github.installUrl(user);
  }

  /**
   * GitHub redirects the user's browser here after install (the App's "Setup URL" must be this route).
   * The session cookie is SameSite=Lax, which is sent on this top-level GET navigation.
   * The browser is sent back to the web app with a FIXED result code; nothing from the query string is echoed.
   */
  @Get('github/callback')
  @UseGuards(GithubOAuthConfiguredGuard)
  @Header('Cache-Control', 'no-store')
  async callback(
    @CurrentUser() user: AuthUser,
    @Query('installation_id') installationId: unknown,
    @Query('state') state: unknown,
    @Query('code') code: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const origin = (process.env.WEB_ORIGIN || 'http://localhost:3000').replace(/\/+$/, '');
    try {
      await this.github.linkInstallation(user, installationId, state, code);
      res.redirect(302, `${origin}/integrations?github=linked`);
    } catch (err) {
      if (err instanceof GithubCallbackError) {
        res.redirect(302, `${origin}/integrations?github=error&reason=${err.code}`);
        return;
      }
      throw err;
    }
  }

  @Get('github/installations')
  listInstallations(@CurrentUser() user: AuthUser): Promise<{ installations: GithubInstallationDto[] }> {
    return this.github.listInstallations(user);
  }

  @Delete('github/installations/:id')
  @HttpCode(204)
  async unlink(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<void> {
    await this.github.unlinkInstallation(user, id);
  }

  @Get('github/repos')
  listRepos(
    @CurrentUser() user: AuthUser,
    @Query('installationId') installationId: unknown,
  ): Promise<{ repos: GithubRepoDto[]; truncated: boolean }> {
    return this.github.listRepos(user, installationId);
  }

  @Get('github/repos/:repoId/branches')
  listBranches(
    @CurrentUser() user: AuthUser,
    @Param('repoId') repoId: string,
    @Query('installationId') installationId: unknown,
  ): Promise<{ branches: GithubBranchDto[]; truncated: boolean }> {
    return this.github.listBranches(user, installationId, repoId);
  }

  @Get('github/repos/:repoId/commits')
  @Header('Cache-Control', 'no-store') // the pin must reflect the newest commit at the moment of choosing
  listCommits(
    @CurrentUser() user: AuthUser,
    @Param('repoId') repoId: string,
    @Query('installationId') installationId: unknown,
    @Query('branch') branch: unknown,
  ): Promise<{ commits: GithubCommitDto[] }> {
    return this.github.listCommits(user, installationId, repoId, branch);
  }

  @Post('projects/from-github')
  createFromGithub(
    @CurrentUser() user: AuthUser,
    @Body(fromGithubPipe) body: ProjectFromGithubRequest,
  ): Promise<ProjectDto> {
    return this.github.createProjectFromGithub(user, body);
  }

  @Post('projects/:id/sync')
  @HttpCode(202)
  sync(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(syncPipe) body: SyncRequest,
  ): Promise<SyncResult> {
    return this.github.syncProject(user, id, body);
  }

  @Patch('projects/:id/auto-sync')
  setAutoSync(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(autoSyncPipe) body: { enabled?: boolean; autoSync?: boolean },
  ): Promise<{ projectId: string; autoSync: boolean }> {
    return this.github.setAutoSync(user, id, (body.enabled ?? body.autoSync) as boolean);
  }
}
