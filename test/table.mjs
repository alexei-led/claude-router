// One test for a whole table: every row runs, and a failure lists each wrong row by name.
import assert from 'node:assert/strict';

export async function eachRow(rows, name, check) {
  const failed = [];
  for (const row of rows)
    try {
      await check(row);
    } catch (error) {
      failed.push(`${name(row)}: ${error.message}`);
    }
  assert.deepEqual(failed, []);
}
