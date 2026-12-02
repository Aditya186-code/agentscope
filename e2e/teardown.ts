import postgres from "postgres";

/** Deletes every e2e-*@agentscope.local user and the workspaces they own. */
export default async function teardown() {
  const url = process.env.DATABASE_URL;
  if (!url) return;
  const client = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await client`
      delete from organizations where id in (
        select m.org_id from memberships m join users u on u.id = m.user_id
        where u.email like 'e2e-%@agentscope.local')`;
    await client`delete from users where email like 'e2e-%@agentscope.local'`;
  } finally {
    await client.end();
  }
}
