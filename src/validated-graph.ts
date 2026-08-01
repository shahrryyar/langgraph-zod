import { z } from "zod";
import { InputValidationError, OutputValidationError, zodErrorToDetails } from "./errors";
import type { ValidationResult, MiddlewareConfig } from "./types";

export interface ValidatedGraphOptions {
  inputSchema: z.ZodTypeAny;
  outputSchema: z.ZodTypeAny;
  onInputError?: (error: InputValidationError) => void;
  onOutputError?: (error: OutputValidationError) => void;
  middleware?: MiddlewareConfig;
  strict?: boolean;
}

export class ValidatedGraph {
  constructor(
    private executor: (input: Record<string, unknown>) => Promise<Record<string, unknown>>,
    private options: ValidatedGraphOptions
  ) {}

  public validateInput(data: unknown): ValidationResult {
    const result = this.options.inputSchema.safeParse(data);
    if (!result.success) {
      return { success: false, errors: zodErrorToDetails(result.error) };
    }
    return { success: true, data: result.data };
  }

  public validateOutput(data: unknown): ValidationResult {
    const result = this.options.outputSchema.safeParse(data);
    if (!result.success) {
      return { success: false, errors: zodErrorToDetails(result.error) };
    }
    return { success: true, data: result.data };
  }

  public async invoke(input: Record<string, unknown>): Promise<{ success: boolean; data?: Record<string, unknown>; errors?: any[] }> {
    const inputValidation = this.validateInput(input);
    if (!inputValidation.success) {
      const error = new InputValidationError(inputValidation.errors!);
      if (this.options.onInputError) this.options.onInputError(error);
      if (this.options.strict) throw error;
      return { success: false, errors: inputValidation.errors };
    }

    let result: Record<string, unknown>;
    try {
      result = await this.executor(inputValidation.data as Record<string, unknown>);
    } catch (e) {
      throw e;
    }

    const outputValidation = this.validateOutput(result);
    if (!outputValidation.success) {
      const error = new OutputValidationError(outputValidation.errors!);
      if (this.options.onOutputError) this.options.onOutputError(error);
      if (this.options.strict) throw error;
      return { success: false, errors: outputValidation.errors, data: result };
    }

    return { success: true, data: outputValidation.data as Record<string, unknown> };
  }
}

export function createValidatedGraph(
  executor: (input: Record<string, unknown>) => Promise<Record<string, unknown>>,
  options: ValidatedGraphOptions
): ValidatedGraph {
  return new ValidatedGraph(executor, options);
}
