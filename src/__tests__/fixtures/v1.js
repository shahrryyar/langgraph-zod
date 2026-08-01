const { z } = require("zod");
const { createGraphSchemas } = require("../../../dist/index.js");

const schemas = createGraphSchemas(
  {
    prompt: z.string(),
    history: z.array(z.string()),
    internal: z.string(),
  },
  { omitOutputKeys: ["internal"] }
);

module.exports = { schemas };
