import { z } from "zod";
import { createGraphSchemas } from "../../schemas";

export const schemas = createGraphSchemas(
  {
    prompt: z.string(),
    history: z.array(z.string()),
    internal: z.string(),
  },
  { omitOutputKeys: ["internal"] }
);
