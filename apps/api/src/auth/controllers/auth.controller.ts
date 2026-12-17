import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ZodSerializerDto } from 'nestjs-zod';
import { ThrottleErrorCode } from '../../commons/decorators/throttle-error-code.decorator';
import { AuthService } from '../services/auth.service';
import { SkipAuth } from '../decorators/skip-auth.decorator';
import { CurrentUser } from '../decorators/current-user.decorator';
import { CompleteRegistrationDto } from '../dto/complete-registration.dto';
import { LoginDto } from '../dto/login.dto';
import { RefreshDto } from '../dto/refresh.dto';
import { LogoutDto } from '../dto/logout.dto';
import { RegisterDto } from '../dto/register.dto';
import { RegistrationVerificationResponseDto } from '../dto/registration-verification-response.dto';
import { SwitchWorkspaceDto } from '../dto/switch-workspace.dto';
import { TokenPairResponseDto } from '../dto/token-pair-response.dto';
import type { AuthUser } from '../types/auth-user';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @SkipAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Exchange a Firebase ID token for API tokens' })
  @ApiOkResponse({ type: TokenPairResponseDto })
  @ApiUnauthorizedResponse({ description: 'Invalid Firebase ID token' })
  @ZodSerializerDto(TokenPairResponseDto)
  login(@Body() body: LoginDto): Promise<TokenPairResponseDto> {
    return this.auth.login(body.firebaseIdToken, body.googleIdToken);
  }

  @Post('register')
  @SkipAuth()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ThrottleErrorCode('rate_limited')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      'Accept a registration email request and enqueue the verification delivery',
  })
  @ApiBody({ type: RegisterDto })
  @ApiAcceptedResponse({
    description:
      'Request accepted without credentials; the verification email is delivered off the response path',
  })
  @ApiBadRequestResponse({ description: 'Invalid registration email' })
  @ApiTooManyRequestsResponse({ description: 'Too many registration attempts' })
  @ApiServiceUnavailableResponse({
    description: 'Registration could not complete safely',
  })
  register(@Body() body: RegisterDto): Promise<void> {
    return this.auth.register(body);
  }

  @Get('registration/verification/:token')
  @SkipAuth()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ThrottleErrorCode('rate_limited')
  @ApiOperation({
    summary: 'Preview a pending registration verification without consuming it',
  })
  @ApiOkResponse({ type: RegistrationVerificationResponseDto })
  @ApiBadRequestResponse({
    description:
      'Unknown, malformed, expired, consumed, or superseded verification token',
  })
  @ApiTooManyRequestsResponse({
    description: 'Too many verification preview attempts',
  })
  @ZodSerializerDto(RegistrationVerificationResponseDto)
  getRegistrationVerification(
    @Param('token') token: string,
  ): Promise<RegistrationVerificationResponseDto> {
    return this.auth.getRegistrationVerification(token);
  }

  @Post('complete-registration')
  @SkipAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ThrottleErrorCode('rate_limited')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Complete registration from an emailed verification token and issue the token pair',
  })
  @ApiBody({ type: CompleteRegistrationDto })
  @ApiOkResponse({ type: TokenPairResponseDto })
  @ApiBadRequestResponse({
    description:
      'Unusable verification token, invalid registration input, or weak password',
  })
  @ApiTooManyRequestsResponse({
    description: 'Too many registration completion attempts',
  })
  @ApiServiceUnavailableResponse({
    description: 'Registration could not complete safely',
  })
  @ZodSerializerDto(TokenPairResponseDto)
  completeRegistration(
    @Body() body: CompleteRegistrationDto,
  ): Promise<TokenPairResponseDto> {
    return this.auth.completeRegistration(body);
  }

  @Post('refresh')
  @SkipAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate a refresh token' })
  @ApiOkResponse({ type: TokenPairResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Unknown, revoked, or expired token',
  })
  @ZodSerializerDto(TokenPairResponseDto)
  refresh(@Body() body: RefreshDto): Promise<TokenPairResponseDto> {
    return this.auth.refresh(body.refreshToken);
  }

  @Post('logout')
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'End the session bound to the refresh token' })
  @ApiNoContentResponse()
  async logout(
    @CurrentUser('sub') sub: string,
    @Body() body: LogoutDto,
  ): Promise<void> {
    await this.auth.logout(body.refreshToken, sub);
  }

  @Post('switch-workspace')
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Switch the active workspace and issue a fresh token pair',
  })
  @ApiOkResponse({ type: TokenPairResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Unknown, revoked, expired, or mismatched refresh token',
  })
  @ApiForbiddenResponse({
    description: 'The user is not a member of the requested workspace',
  })
  @ZodSerializerDto(TokenPairResponseDto)
  switchWorkspace(
    @CurrentUser() user: AuthUser,
    @Body() body: SwitchWorkspaceDto,
  ): Promise<TokenPairResponseDto> {
    return this.auth.switchWorkspace(user, body.workspaceId, body.refreshToken);
  }
}
