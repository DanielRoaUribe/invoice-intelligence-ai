import { BadRequestException, PipeTransform } from '@nestjs/common';

export class NonEmptyStringPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new BadRequestException(
        'Route parameter must be a non-empty string.',
      );
    }
    return value;
  }
}
