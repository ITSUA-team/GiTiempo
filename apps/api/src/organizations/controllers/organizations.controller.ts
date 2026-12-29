import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ZodSerializerDto } from 'nestjs-zod';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import type { AuthUser } from '../../auth/types/auth-user';
import { WorkspaceAdminGuard } from '../../members/guards/workspace-admin.guard';
import { ArchiveOrganizationResponseDto } from '../dto/archive-organization-response.dto';
import { ConvertToAllowedResponseDto } from '../dto/convert-to-allowed-response.dto';
import { CreateOrganizationDto } from '../dto/create-organization.dto';
import { DeleteOrganizationResponseDto } from '../dto/delete-organization-response.dto';
import { ListOrganizationsQueryDto } from '../dto/list-organizations-query.dto';
import { OrganizationSummaryResponseDto } from '../dto/organization-summary-response.dto';
import { OrganizationsListResponseDto } from '../dto/organizations-list-response.dto';
import { RenameOrganizationDto } from '../dto/rename-organization.dto';
import { UnarchiveOrganizationResponseDto } from '../dto/unarchive-organization-response.dto';
import { OrganizationsService } from '../services/organizations.service';

@ApiTags('organizations')
@ApiBearerAuth()
@UseGuards(WorkspaceAdminGuard)
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List workspace organizations' })
  @ApiOkResponse({ type: OrganizationsListResponseDto })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ZodSerializerDto(OrganizationsListResponseDto)
  listOrganizations(
    @CurrentUser() user: AuthUser,
    @Query() query: ListOrganizationsQueryDto,
  ): Promise<OrganizationsListResponseDto> {
    return this.organizations.listOrganizations(user, query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a manual organization' })
  @ApiCreatedResponse({ type: OrganizationSummaryResponseDto })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ZodSerializerDto(OrganizationSummaryResponseDto)
  createOrganization(
    @CurrentUser() user: AuthUser,
    @Body() body: CreateOrganizationDto,
  ): Promise<OrganizationSummaryResponseDto> {
    return this.organizations.createOrganization(user, body);
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rename an organization display name' })
  @ApiOkResponse({ type: OrganizationSummaryResponseDto })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ApiNotFoundResponse({ description: 'Organization not found' })
  @ZodSerializerDto(OrganizationSummaryResponseDto)
  renameOrganization(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RenameOrganizationDto,
  ): Promise<OrganizationSummaryResponseDto> {
    return this.organizations.renameOrganization(user, id, body);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive an organization with its projects' })
  @ApiOkResponse({ type: ArchiveOrganizationResponseDto })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ApiNotFoundResponse({ description: 'Organization not found' })
  @ZodSerializerDto(ArchiveOrganizationResponseDto)
  archiveOrganization(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ArchiveOrganizationResponseDto> {
    return this.organizations.archiveOrganization(user, id);
  }

  @Post(':id/unarchive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Unarchive an organization with all its projects and tasks',
  })
  @ApiOkResponse({ type: UnarchiveOrganizationResponseDto })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ApiNotFoundResponse({ description: 'Organization not found' })
  @ApiConflictResponse({ description: 'Organization is busy; try again' })
  @ZodSerializerDto(UnarchiveOrganizationResponseDto)
  unarchiveOrganization(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<UnarchiveOrganizationResponseDto> {
    return this.organizations.unarchiveOrganization(user, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Delete an archived organization and its data, or an active organization without projects',
  })
  @ApiOkResponse({ type: DeleteOrganizationResponseDto })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ApiNotFoundResponse({ description: 'Organization not found' })
  @ZodSerializerDto(DeleteOrganizationResponseDto)
  deleteOrganization(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DeleteOrganizationResponseDto> {
    return this.organizations.deleteOrganization(user, id);
  }

  @Post(':id/convert-to-allowed')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Promote an external organization to allowed' })
  @ApiOkResponse({ type: ConvertToAllowedResponseDto })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ApiNotFoundResponse({ description: 'Organization not found' })
  @ZodSerializerDto(ConvertToAllowedResponseDto)
  convertToAllowed(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ConvertToAllowedResponseDto> {
    return this.organizations.convertToAllowed(user, id);
  }

  @Post(':id/unlink-allow-list')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Demote an allowed organization to external' })
  @ApiOkResponse({ type: OrganizationSummaryResponseDto })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  @ApiNotFoundResponse({ description: 'Organization not found' })
  @ZodSerializerDto(OrganizationSummaryResponseDto)
  unlinkAllowList(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OrganizationSummaryResponseDto> {
    return this.organizations.unlinkAllowList(user, id);
  }
}
