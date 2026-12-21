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
import { and, eq, sql } from 'drizzle-orm';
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
import { SHA256_HEX_DIGEST_PATTERN } from './invite-token-format';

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

    // One transaction serializes the whole rotate → deliver → commit cycle per
    // invite: the FOR UPDATE lock is held until commit, so a concurrent resend
    // on any API instance queues behind the full cycle instead of rotating on
    // top of an undelivered digest. Delivery failure rolls the rotation back,
    // leaving the stored digest matching the last delivered link.
    let rotatedRow: InviteRow;
    try {
      rotatedRow = await this.db.transaction(async (tx) => {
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

        const [row] = await tx
          .update(invites)
          .set({ token: sha256Hex(inviteToken) })
          .where(eq(invites.id, inviteId))
          .returning();
        if (!row) {
          throw new NotFoundException('Pending invite not found');
        }

        try {
          await this.deliverInvite({
            email: row.email,
            token: inviteToken,
            workspaceName: workspace.name,
          });
        } catch (error) {
          throw new ServiceUnavailableException(
            error instanceof Error ? error.message : 'Invite delivery failed',
          );
        }
        return row;
      });
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof GoneException
      ) {
        throw error;
      }
      // Any transaction failure — a failed delivery or a lost commit — is
      // logged here with the underlying error, so the invite's stored digest
      // still matches the link that went out and the resend can be retried.
      this.logger.error({
        event: 'invite.resend_transaction_failed',
        error: error instanceof Error ? error.message : String(error),
      });
      // The delivery failure wrapper carries the raw SMTP/Firebase text for
      // the log payload above; the client only ever sees fixed messages.
      throw new ServiceUnavailableException(
        error instanceof ServiceUnavailableException
          ? 'Invite delivery failed'
          : 'Invite resend failed',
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

    // 0039 rollout: rows the replaced image wrote in plaintext stay readable
    // until the post-deploy backfill converts them. The fallback is bound to
    // the migration's exact legacy predicate, so a converted (hashed) row is
    // never matched through this path — presenting the stored digest of a
    // converted invite finds nothing instead of acting as a credential.
    const [legacyRow] = await this.db
      .select(inviteRowSelection)
      .from(invites)
      .where(
        and(
          eq(invites.token, presentedToken),
          sql`${invites.token} !~ ${SHA256_HEX_DIGEST_PATTERN}`,
        ),
      )
      .limit(1);
    if (!legacyRow) throw new NotFoundException('Invite not found');
    return legacyRow;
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
