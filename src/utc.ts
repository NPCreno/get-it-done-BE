/**
 * Side-effect module: import it FIRST (main.ts, data-source.ts). R4a / RB-2.
 *
 * The `timestamp without time zone` columns (createdAt, updatedAt, due_date,
 * ...) are converted by `pg` with the Node process's local zone. Render runs
 * in UTC, so production was always right; a developer machine in Singapore
 * read every such date 8 hours early. Forcing the process to UTC makes every
 * host behave like production. Node applies a TZ change immediately, and
 * dotenv never overrides a variable that is already set.
 *
 * The jest runs get the same through test/jest-global-tz.ts.
 */
process.env.TZ = 'UTC';

export const PROCESS_TZ = 'UTC';
