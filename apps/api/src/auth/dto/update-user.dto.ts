import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { UserRole } from '../../generated/prisma/enums.js';

export class UpdateUserDto {
  @ApiPropertyOptional({ enum: UserRole })
  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(UserRole)
  role?: UserRole;

  @ApiPropertyOptional()
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ minLength: 12, maxLength: 128 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(12)
  @MaxLength(128)
  password?: string;
}
