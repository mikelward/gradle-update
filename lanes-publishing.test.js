// Pins what keeps ci.yml's trusted `lanes` status from being forged: under
// pull_request_target a job that runs the pull request's code must hold no
// secret, and every checkout must name the merge ref (the default is main's
// tip, so a missing one would test main and pass). Neither mistake turns a
// job red.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(new URL("./.github/workflows/ci.yml", import.meta.url), "utf8");
const jobs = new Map(
  workflow
    .slice(workflow.indexOf("\njobs:\n") + 6)
    .split(/\n(?= {2}[\w-]+:\n)/)
    .map((block) => [block.match(/^\s*([\w-]+):\n/)?.[1], block])
    .filter(([name]) => name),
);

test("only init and finalize read the lanes App's key, never from a pull request's own copy", () => {
  const holders = [...jobs].filter(([, block]) => /secrets\.|environment:/.test(block));
  assert.deepEqual(holders.map(([name]) => name), ["init", "finalize"]);
  for (const [, block] of holders) {
    assert.match(block, /\n {4}environment: lanes\n/);
    assert.match(block, /\n {4}if: .*github\.event_name != 'pull_request'/);
    assert.doesNotMatch(block, /\n +(- )?run:/);
  }
});

test("every checkout names the pull request's merge ref", () => {
  const checkouts = workflow.match(/uses: actions\/checkout@/g).length;
  const refs = workflow.match(/ref: \$\{\{ .*format\('refs\/pull\/\{0\}\/merge'/g).length;
  assert.equal(refs, checkouts);
});

test("the required `lanes` job is never skipped", () => {
  assert.match(jobs.get("lanes"), /\n {4}if: always\(\)\n/);
});
