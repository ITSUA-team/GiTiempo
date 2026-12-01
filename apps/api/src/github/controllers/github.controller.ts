import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiFoundResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ZodSerializerDto } from 'nestjs-zod';
import type { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation';
import { GithubAccountService } from '../services/github-account.service';
import { GithubEncryptionService } from '../services/github-encryption.service';
import {
  GITHUB_ACCOUNT_SESSION_COOKIE,
  githubAccountSessionCookieOptions,
} from '../services/github-account-session';
import { GithubDisconnectResponseDto } from '../dto/github-disconnect-response.dto';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { SkipAuth } from '../../auth/decorators/skip-auth.decorator';
import type { AuthUser } from '../../auth/types/auth-user';
import { GithubAuthUrlResponseDto } from '../dto/github-auth-url-response.dto';
import {
  GithubIssueListQueryDto,
  GithubOwnerListQueryDto,
  GithubOwnerListResponseDto,
  GithubProjectIssueListResponseDto,
  GithubProjectListQueryDto,
  GithubProjectListResponseDto,
  GithubRepositoryIssueListResponseDto,
  GithubRepositoryListQueryDto,
  GithubRepositoryListResponseDto,
} from '../dto/github-browsing.dto';
import { GithubConnectionStatusResponseDto } from '../dto/github-connection-status-response.dto';
import { GithubService } from '../services/github.service';

@ApiTags('github')
@Controller('github')
export class GithubController {
  constructor(
    private readonly github: GithubService,
    private readonly accounts: GithubAccountService,
    private readonly encryption: GithubEncryptionService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Get('connection')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get current GitHub connection status' })
  @ApiOkResponse({ type: GithubConnectionStatusResponseDto })
  @ZodSerializerDto(GithubConnectionStatusResponseDto)
  connectionStatus(
    @CurrentUser() user: AuthUser,
  ): Promise<GithubConnectionStatusResponseDto> {
    return this.github.connectionStatus(user);
  }

  @Get('account/auth-url')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Authorize the linked GitHub account through OAuth',
  })
  @ApiOkResponse({ type: GithubAuthUrlResponseDto })
  @ZodSerializerDto(GithubAuthUrlResponseDto)
  async accountAuthUrl(
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<GithubAuthUrlResponseDto> {
    const sessionToken =
      request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const result = await this.accounts.createAuthorization(
      user.sub,
      sessionToken,
    );
    response.cookie(
      GITHUB_ACCOUNT_SESSION_COOKIE,
      this.encryption.encrypt(sessionToken),
      githubAccountSessionCookieOptions(
        this.config.get('NODE_ENV', { infer: true }) === 'production',
      ),
    );
    return result;
  }

  @Get('auth-url')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Authorize personal GitHub App data access' })
  @ApiOkResponse({ type: GithubAuthUrlResponseDto })
  @ZodSerializerDto(GithubAuthUrlResponseDto)
  authUrl(@CurrentUser() user: AuthUser): Promise<GithubAuthUrlResponseDto> {
    return this.github.authUrl(user);
  }

  @Get('owners')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List GitHub owners available for browsing' })
  @ApiOkResponse({ type: GithubOwnerListResponseDto })
  @ZodSerializerDto(GithubOwnerListResponseDto)
  listOwners(
    @CurrentUser() user: AuthUser,
    @Query() query: GithubOwnerListQueryDto,
  ): Promise<GithubOwnerListResponseDto> {
    return this.github.listOwners(user, query);
  }

  @Get('organizations')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List current user GitHub organizations' })
  @ApiOkResponse({ type: GithubOwnerListResponseDto })
  @ZodSerializerDto(GithubOwnerListResponseDto)
  listAvailableOrganizations(
    @CurrentUser() user: AuthUser,
  ): Promise<GithubOwnerListResponseDto> {
    return this.github.listAvailableOrganizations(user);
  }

  @Get('repos')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List GitHub repositories for an owner scope' })
  @ApiOkResponse({ type: GithubRepositoryListResponseDto })
  @ZodSerializerDto(GithubRepositoryListResponseDto)
  listRepositories(
    @CurrentUser() user: AuthUser,
    @Query() query: GithubRepositoryListQueryDto,
  ): Promise<GithubRepositoryListResponseDto> {
    return this.github.listRepositories(user, query);
  }

  @Get('projects')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List GitHub Projects V2 for an owner scope' })
  @ApiOkResponse({ type: GithubProjectListResponseDto })
  @ZodSerializerDto(GithubProjectListResponseDto)
  listProjects(
    @CurrentUser() user: AuthUser,
    @Query() query: GithubProjectListQueryDto,
  ): Promise<GithubProjectListResponseDto> {
    return this.github.listProjects(user, query);
  }

  @Get('repos/:owner/:repo/issues')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List GitHub repository issues' })
  @ApiOkResponse({ type: GithubRepositoryIssueListResponseDto })
  @ApiNotFoundResponse({ description: 'GitHub repository not found' })
  @ApiServiceUnavailableResponse({
    description: 'GitHub API is temporarily unavailable',
  })
  @ZodSerializerDto(GithubRepositoryIssueListResponseDto)
  listRepositoryIssues(
    @CurrentUser() user: AuthUser,
    @Param('owner') owner: string,
    @Param('repo') repo: string,
    @Query() query: GithubIssueListQueryDto,
  ): Promise<GithubRepositoryIssueListResponseDto> {
    return this.github.listRepositoryIssues(user, owner, repo, query);
  }

  @Get('projects/:projectId/issues')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List GitHub Project V2 issue items' })
  @ApiOkResponse({ type: GithubProjectIssueListResponseDto })
  @ZodSerializerDto(GithubProjectIssueListResponseDto)
  listProjectIssues(
    @CurrentUser() user: AuthUser,
    @Param('projectId') projectId: string,
    @Query() query: GithubIssueListQueryDto,
  ): Promise<GithubProjectIssueListResponseDto> {
    return this.github.listProjectIssues(user, projectId, query);
  }

  @Get('callback')
  @SkipAuth()
  @ApiOperation({ summary: 'GitHub OAuth callback' })
  @ApiQuery({
    name: 'code',
    required: false,
    type: String,
    description: 'GitHub authorization code, exchanged with PKCE.',
  })
  @ApiQuery({
    name: 'state',
    required: false,
    type: String,
    description:
      'Opaque server-side state id issued by `/github/auth-url`. Consumed once.',
  })
  @ApiQuery({
    name: 'error',
    required: false,
    type: String,
    description: 'GitHub error code, present when the user denied the request.',
  })
  @ApiFoundResponse({
    description:
      'Redirect to the user SPA profile page: `?github=connected` on success, otherwise `?github=error&code=<safe-error-code>` (`invalid_state`, `github_config`, `github_exchange_failed`). Never returns a body, and never fails the request.',
    headers: {
      Location: {
        description: 'Absolute user SPA profile URL to return the browser to.',
        schema: { type: 'string' },
      },
    },
  })
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    const redirect = await this.github.completeCallback({ code, state, error });
    response.redirect(302, redirect);
  }

  @Delete('connection')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Disconnect GitHub account' })
  @ApiOkResponse({ type: GithubDisconnectResponseDto })
  @ZodSerializerDto(GithubDisconnectResponseDto)
  disconnect(
    @CurrentUser() user: AuthUser,
  ): Promise<GithubDisconnectResponseDto> {
    return this.github.disconnect(user);
  }
}
