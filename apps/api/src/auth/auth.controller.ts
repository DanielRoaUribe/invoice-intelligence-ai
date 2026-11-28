import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  UseGuards,
  Param,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { RequestWithAuthUser } from './auth.types.js';
import { AuthService } from './auth.service.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { Roles } from './roles.decorator.js';
import { RolesGuard } from './roles.guard.js';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Exchange user credentials for a short-lived access token' })
  @ApiOkResponse({ description: 'Bearer access token and authenticated role.' })
  @ApiUnauthorizedResponse({ description: 'Invalid credentials.' })
  login(@Body() input: LoginDto) {
    return this.authService.login(input);
  }

  @Get('users')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'List users (ADMIN only)' })
  @ApiOkResponse({ description: 'User records without password hashes.' })
  listUsers() {
    return this.authService.listUsers();
  }

  @Post('users')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Create a user (ADMIN only)' })
  @ApiCreatedResponse({ description: 'Created user, without password hash.' })
  @ApiConflictResponse({ description: 'Email already belongs to a user.' })
  createUser(
    @Body() input: CreateUserDto,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.authService.createUser(input, request.user!);
  }

  @Patch('users/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update a user role, active state, or password (ADMIN only)' })
  @ApiOkResponse({ description: 'Updated user, without password hash.' })
  @ApiConflictResponse({ description: 'Cannot disable or demote the last active administrator.' })
  updateUser(
    @Param('id') id: string,
    @Body() input: UpdateUserDto,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.authService.updateUser(id, input, request.user!);
  }
}
