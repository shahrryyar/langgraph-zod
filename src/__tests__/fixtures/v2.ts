import { z } from "zod";
import { createGraphSchemas } from "../../schemas";

export const schemas = createGraphSchemas(
  {
    prompt: z.number(), // Type changed from string to number (breaking)
    newField: z.boolean(),
  },
  { omitOutputKeys: [] }
);
