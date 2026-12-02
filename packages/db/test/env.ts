/** Integration tests use a separate database so they never touch dev data. */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://agentscope:agentscope@localhost:5433/agentscope_test";
