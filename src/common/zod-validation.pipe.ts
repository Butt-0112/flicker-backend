import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';

// `implements PipeTransform` makes TypeScript check that a transform() method exists.
export class ZodValidationPipe implements PipeTransform {
  // Shorthand from lesson 2: declares and stores `schema` in one go.
  constructor(private readonly schema: ZodType) {}

  // Nest calls this with the raw value (here, the request body) before the handler runs.
  transform(value: unknown) {
    const result = this.schema.safeParse(value);   // checks the value; never throws
    if (!result.success) {
      // Stops the request here. Nest answers 400 with this object as the JSON body.
      throw new BadRequestException({
        message: 'Validation failed',
        errors: result.error.issues.map((issue) => ({
          field: issue.path.map(String).join('.'),
          message: issue.message,
        })),
      });
    }
    return result.data;   // the cleaned value becomes the handler's argument
  }
}