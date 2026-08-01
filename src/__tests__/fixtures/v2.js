const { z } = require("zod");
const { createGraphSchemas } = require("../../../dist/index.js");

const schemas = createGraphSchemas(
  {
    prompt: z.number(), // Type changed from string to number (breaking)
    newField: z.boolean(),
  },
  { omitOutputKeys: [] }
);

module.exports = { schemas };
