import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { ZodTypeAny, z } from 'zod';

/**
 * Validates a request body against a zod schema.
 * Error messages list field paths and zod's messages only, never the submitted values
 * (so a password can never be echoed back or logged through a validation error).
 */
export class ZodValidationPipe<S extends ZodTypeAny> implements PipeTransform<unknown, z.infer<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const details = result.error.issues
        .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
        .join('; ');
      // 400 (matches the exception filter's Zod mapping and what apps/web handles).
      throw new BadRequestException(`Invalid request: ${details}`);
    }
    return result.data;
  }
}
