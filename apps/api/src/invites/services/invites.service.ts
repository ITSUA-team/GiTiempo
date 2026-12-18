import { randomBytes } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq } from 'drizzle-orm';
import type {
  AcceptWorkspaceInviteInput,
  CreateWorkspaceInviteInput,
  WorkspaceInviteResponse,
} from '@gitiempo/shared';
import {
  FIREBASE_ADMIN,
  type FirebaseAdminService,
} from '../../auth/services/firebase-admin.interface';
import { AuthService } from '../../auth/services/auth.service';
import { sha256Hex } from '../../commons/utils/crypto';
import { normalizeEmail } from '../../commons/utils/normalize-email';
import { DRIZZLE } from '../../db/db.constants';
import type { DrizzleDB } from '../../db/db.types';
import type { Env } from '../../config/env.validation';
import { workspaceMembers } from '../../members/schemas/workspace-members.schema';
import { workspaces } from '../../workspaces/schemas/workspaces.schema';
import { inviteRowSelection, invites } from '../schemas/invites.schema';
import { InviteDeliveryService } from './invite-delivery.service';
import { buildInviteAcceptUrl } from './invite-url.helper';

type InviteRow = typeof invites.$inferSelect;

interface InviteDeliveryDetails {
  email: string;
  token: string;
  workspaceName: string;
}

@Injectable()
export class InvitesService {
  private readonly logger = new Logger(InvitesService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(FIREBASE_ADMIN) private readonly firebase: FirebaseAdminService,
    private readonly config: ConfigService<Env, true>,
    private readonly delivery: InviteDeliveryService,
    private readonly auth: AuthService,
  ) {}

  async listInvites(workspaceId: string): Promise<WorkspaceInviteResponse[]> {
    const rows = await this.db
      .select(inviteRowSelection)
      .from(invites)
      .where(
        and(
          eq(invites.workspaceId, workspaceId),
          eq(invites.status, 'pending'),
        ),
      );

    return rows.map((row) => this.toResponse(row));
  }

  async createInvite(
    workspaceId: string,
    invitedBy: string,
    input: CreateWorkspaceInviteInput,
  ): Promise<WorkspaceInviteResponse> {
    const email = normalizeEmail(input.email);
    const [existing] = await this.db
      .select({ id: invites.id })
      .from(invites)
      .where(
        and(
          eq(invites.workspaceId, workspaceId),
          eq(invites.email, email),
          eq(invites.status, 'pending'),
        ),
      )
      .limit(1);
    if (existing) throw new ConflictException('Pending invite already exists');

    const [workspace] = await this.db
      .select({ name: workspaces.name })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    if (!workspace) throw new UnauthorizedException('Unauthorized');

    const inviteToken = randomBytes(32).toString('base64url');
    const row = (
      await this.db
        .insert(invites)
        .values({
          workspaceId,
          email,
          token: sha256Hex(inviteToken),
          invitedBy,
          role: input.role,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        })
        .returning()
    )[0]!;

    try {
      await this.deliverInvite({
        email,
        token: inviteToken,
        workspaceName: workspace.name,
      });
    } catch (error) {
      await this.db
        .update(invites)
        .set({ status: 'expired' })
        .where(eq(invites.id, row.id));
      throw error;
    }

    return this.toResponse(row);
  }

  async resendInvite(
    workspaceId: string,
    inviteId: string,
  ): Promise<WorkspaceInviteResponse> {
    const [workspace] = await this.db
      .select({ name: workspaces.name })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    if (!workspace) throw new UnauthorizedException('Unauthorized');

    const inviteToken = randomBytes(32).toString('base64url');
    const newTokenHash = sha256Hex(inviteToken);

    // Rotate the digest under the row lock so concurrent resends serialize
    // and delivery only happens for a committed rotation. The previous digest
    // is kept so a failed delivery can restore the still-working link.
    const { previousTokenHash, rotatedRow } = await this.db.transaction(
      async (tx) => {
        const [locked] = await tx
          .select(inviteRowSelection)
          .from(invites)
          .where(
            and(eq(invites.id, inviteId), eq(invites.workspaceId, workspaceId)),
          )
          .for('update')
          .limit(1);
        if (!locked || locked.status !== 'pending') {
          throw new NotFoundException('Pending invite not found');
        }
        this.assertInviteCanBeResent(locked);

        const previousTokenHash = locked.token;
        const [rotatedRow] = await tx
          .update(invites)
          .set({ token: newTokenHash })
          .where(eq(invites.id, inviteId))
          .returning();
        if (!rotatedRow) {
          throw new NotFoundException('Pending invite not found');
        }
        return { previousTokenHash, rotatedRow };
      },
    );

    try {
      await this.deliverInvite({
        email: rotatedRow.email,
        token: inviteToken,
        workspaceName: workspace.name,
      });
    } catch (error) {
      // Restore only if no later resend has rotated the token again, so the
      // previous link keeps working and the resend can be retried safely.
      try {
        await this.db
          .update(invites)
          .set({ token: previousTokenHash })
          .where(
            and(eq(invites.id, inviteId), eq(invites.token, newTokenHash)),
          );
      } catch (restoreError) {
        this.logger.error({
          event: 'invite.resend_restore_failed',
          error:
            restoreError instanceof Error
              ? restoreError.message
              : String(restoreError),
        });
      }
      throw new ServiceUnavailableException(
        error instanceof Error ? error.message : 'Invite delivery failed',
      );
    }

    return this.toResponse(rotatedRow);
  }

  async cancelInvite(workspaceId: string, inviteId: string): Promise<void> {
    const [row] = await this.db
      .update(invites)
      .set({ status: 'expired' })
      .where(
        and(
          eq(invites.id, inviteId),
          eq(invites.workspaceId, workspaceId),
          eq(invites.status, 'pending'),
        ),
      )
      .returning();
    if (!row) throw new NotFoundException('Pending invite not found');
  }

  async acceptInvite(input: AcceptWorkspaceInviteInput): Promise<void> {
    const invite = await this.findInviteByToken(input.token);
    this.assertInviteCanBeAccepted(invite);

    const { decoded, googleSubject } = await this.auth.verifyFirebaseIdentity(
      input.firebaseIdToken,
      input.googleIdToken,
    );
    if (!decoded.email) throw new UnauthorizedException('Unauthorized');

    const email = normalizeEmail(decoded.email);
    if (email !== invite.email) {
      throw new ForbiddenException('Invite email does not match identity');
    }

    await this.auth.acceptInviteIdentity(
      decoded,
      async (tx, userRow) => {
        const [currentInvite] = await tx
          .select(inviteRowSelection)
          .from(invites)
          .where(eq(invites.id, invite.id))
          .limit(1);
        if (!currentInvite) throw new NotFoundException('Invite not found');
        this.assertInviteCanBeAccepted(currentInvite);

        const [existingMembership] = await tx
          .select({ id: workspaceMembers.id })
          .from(workspaceMembers)
          .where(
            and(
              eq(workspaceMembers.workspaceId, currentInvite.workspaceId),
              eq(workspaceMembers.userId, userRow.id),
            ),
          )
          .limit(1);
        if (existingMembership) {
          throw new ConflictException('User is already a workspace member');
        }

        await tx.insert(workspaceMembers).values({
          workspaceId: currentInvite.workspaceId,
          userId: userRow.id,
          role: currentInvite.role,
        });

        await tx
          .update(invites)
          .set({ status: 'accepted' })
          .where(eq(invites.id, currentInvite.id));
      },
      googleSubject,
    );
  }

  private async findInviteByToken(presentedToken: string): Promise<InviteRow> {
    const [row] = await this.db
      .select(inviteRowSelection)
      .from(invites)
      .where(eq(invites.token, sha256Hex(presentedToken)))
      .limit(1);
    if (row) return row;

    // 0039 rollout window: the API instance running before the image swap can
    // still create invites whose tokens are not hashed yet, so fall back to
    // the raw token lookup before reporting the invite as missing.
    const [plainRow] = await this.db
      .select(inviteRowSelection)
      .from(invites)
      .where(eq(invites.token, presentedToken))
      .limit(1);
    if (!plainRow) throw new NotFoundException('Invite not found');
    return plainRow;
  }

  private assertInviteCanBeAccepted(invite: InviteRow): void {
    if (invite.status !== 'pending') {
      throw new ConflictException('Invite cannot be accepted');
    }
    if (invite.expiresAt.getTime() <= Date.now()) {
      throw new GoneException('Invite has expired');
    }
  }

  private assertInviteCanBeResent(invite: InviteRow): void {
    if (invite.expiresAt.getTime() <= Date.now()) {
      throw new GoneException('Invite has expired');
    }
  }

  private async deliverInvite(input: InviteDeliveryDetails): Promise<void> {
    const inviteUrl = buildInviteAcceptUrl(this.config, input.token);
    await this.auth.prepareInvitationIdentity(input.email);
    const passwordSetupUrl = await this.firebase.generatePasswordSetupLink(
      input.email,
      inviteUrl,
    );

    await this.delivery.deliver({
      email: input.email,
      inviteUrl,
      passwordSetupUrl,
      workspaceName: input.workspaceName,
    });
  }

  private toResponse(row: InviteRow): WorkspaceInviteResponse {
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      email: row.email,
      invitedBy: row.invitedBy,
      role: row.role,
      status: row.status,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    };
  }
}
