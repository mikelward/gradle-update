// politeFetcher: a repository's 429 or 503 is asked again after the wait it
// names, and a repository that stays busy still comes back as that answer,
// so the engine reports it as an error rather than "no versions".
import { test } from "node:test";
import assert from "node:assert/strict";
import { politeFetcher, retryDelayMs, fetchModuleVersions } from "./update-versions.mjs";

const response = (status, headers = {}, body = "") => new Response(status === 204 ? null : body, { status, headers });

const scripted = (answers) => {
  const calls = [];
  return {
    calls,
    fetcher: async (url) => {
      calls.push(url);
      return answers.shift();
    },
  };
};

const quiet = { sleep: async () => {}, log: () => {} };

test("a 429 is asked again and the later answer wins", async () => {
  const metadata = "<metadata><versioning><versions><version>1.2.0</version></versions></versioning></metadata>";
  const { fetcher, calls } = scripted([response(429), response(200, {}, metadata)]);
  const waits = [];
  const result = await fetchModuleVersions(
    { group: "com.example", artifact: "lib" },
    politeFetcher(fetcher, { ...quiet, sleep: async (ms) => waits.push(ms) }),
    ["https://repo.example"],
  );
  assert.deepEqual(result.errors, []);
  assert.deepEqual([...result.versions.keys()], ["1.2.0"]);
  assert.equal(calls.length, 2);
  assert.deepEqual(waits, [5000]);
});

test("a 503 is retried too, but a 500 or 404 is answered at once", async () => {
  for (const [status, expected] of [[503, 2], [500, 1], [404, 1]]) {
    const { fetcher, calls } = scripted([response(status), response(200)]);
    await politeFetcher(fetcher, quiet)("https://repo.example/x");
    assert.equal(calls.length, expected, `HTTP ${status}`);
  }
});

test("a repository that stays busy is still an error after the retries", async () => {
  const { fetcher, calls } = scripted([response(429), response(429), response(429), response(429)]);
  const result = await fetchModuleVersions(
    { group: "com.example", artifact: "lib" },
    politeFetcher(fetcher, quiet),
    ["https://repo.example"],
  );
  assert.equal(calls.length, 4);
  assert.deepEqual(result.errors, ["https://repo.example/com/example/lib/maven-metadata.xml: HTTP 429"]);
});

test("the wait follows Retry-After, capped at a minute, else backs off from 5 s", () => {
  const now = Date.parse("2026-12-20T06:00:00Z");
  assert.equal(retryDelayMs(response(429, { "retry-after": "7" }), 0, now), 7000);
  assert.equal(retryDelayMs(response(429, { "retry-after": "3600" }), 0, now), 60_000);
  assert.equal(retryDelayMs(response(429, { "retry-after": "Sun, 20 Dec 2026 06:00:12 GMT" }), 0, now), 12_000);
  assert.equal(retryDelayMs(response(429, { "retry-after": "Sun, 20 Dec 2026 05:59:00 GMT" }), 0, now), 0);
  assert.deepEqual([0, 1, 2, 5].map((a) => retryDelayMs(response(429), a, now)), [5000, 10_000, 20_000, 60_000]);
});

test("each retry is logged with its URL and wait", async () => {
  const lines = [];
  const { fetcher } = scripted([response(429, { "retry-after": "2" }), response(200)]);
  await politeFetcher(fetcher, { sleep: async () => {}, log: (m) => lines.push(m) })("https://repo.example/x");
  assert.deepEqual(lines, ["https://repo.example/x: HTTP 429, asking again in 2 s (retry 1 of 3)"]);
});
