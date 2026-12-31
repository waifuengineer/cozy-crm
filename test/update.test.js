import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

const workflow = readFileSync(".github/workflows/update.yml", "utf8");
const steps = workflow.split("- run: |\n")[1].replace(/^ +/gm, "");
const readme = readFileSync("README.md", "utf8");

let folder, main, copy;

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const read = (name) => readFileSync(join(copy, name), "utf8");
const edit = (repo, name, from, to) => {
  const text = readFileSync(join(repo, name), "utf8");
  assert.ok(text.includes(from));
  writeFileSync(join(repo, name), text.replace(from, to));
};
function commit(repo, message) {
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", message);
}
function repo(name) {
  const path = join(folder, name);
  git(folder, "init", "-q", "-b", "main", name);
  git(path, "config", "user.name", "Test");
  git(path, "config", "user.email", "test@example.com");
  return path;
}

// Runs the steps of the action, with this folder in the place of GitHub.
function update() {
  const env = {
    ...process.env,
    GITHUB_ACTIONS: "true",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `url.${main}.insteadOf`,
    GIT_CONFIG_VALUE_0: "https://github.com/waifuengineer/cozy-crm.git",
  };
  return spawnSync("bash", ["-e", "-c", steps], { cwd: copy, env, encoding: "utf8" });
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "cozy-update-"));
  main = repo("main");
  git(process.cwd(), "checkout-index", "-a", `--prefix=${main}/`);
  writeFileSync(join(main, "update.sh"), readFileSync("update.sh"));
  commit(main, "First version");

  // What the deploy button does: one commit, no .github, its own names and ids.
  copy = repo("copy");
  git(main, "checkout-index", "-a", `--prefix=${copy}/`);
  rmSync(join(copy, ".github"), { recursive: true, force: true });
  edit(copy, "wrangler.jsonc", '"database_name": "cozy-crm"', '"database_name": "cozy-crm", "database_id": "my-database"');
  edit(copy, "package.json", '"name": "cozy-crm"', '"name": "my-crm"');
  commit(copy, "Initial commit");
  git(folder, "init", "-q", "--bare", "-b", "main", "github");
  git(copy, "remote", "add", "origin", join(folder, "github"));
  git(copy, "push", "-qu", "origin", "main");
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

function newVersion(message = "Second version") {
  appendFileSync(join(main, "src/helpers.ts"), `// ${message}\n`);
  writeFileSync(join(main, "src/new.ts"), "export {};\n");
  commit(main, message);
}
const pushed = () => git(copy, "rev-parse", "origin/main") === git(copy, "rev-parse", "HEAD");

test("updates a copy with no shared history, and keeps its ids", () => {
  newVersion();
  const done = update();
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.match(read("src/helpers.ts"), /Second version/);
  assert.equal(read("src/new.ts"), "export {};\n");
  assert.match(read("wrangler.jsonc"), /my-database/);
  assert.match(read("package.json"), /my-crm/);
  assert.ok(pushed());

  // And again, from the version it has now.
  newVersion("Third version");
  assert.equal(update().status, 0);
  assert.match(read("src/helpers.ts"), /Second version\n\/\/ Third version/);
  assert.equal(git(copy, "rev-list", "--count", "HEAD"), "3");
});

test("updates the settings around the ids", () => {
  edit(main, "wrangler.jsonc", '"preview_urls": false,', '"preview_urls": false,\n  "observability": { "enabled": true },');
  commit(main, "New setting");
  assert.equal(update().status, 0);
  assert.match(read("wrangler.jsonc"), /observability/);
  assert.match(read("wrangler.jsonc"), /my-database/);
});

test("updates a fork", () => {
  rmSync(copy, { recursive: true });
  git(folder, "clone", "-q", main, "copy");
  git(copy, "remote", "set-url", "origin", join(folder, "github"));
  git(copy, "push", "-qf", "origin", "main");
  newVersion();
  assert.equal(update().status, 0);
  assert.match(read("src/helpers.ts"), /Second version/);
  assert.ok(pushed());
});

test("does nothing when it is up to date", () => {
  const before = git(copy, "rev-parse", "HEAD");
  const done = update();
  assert.equal(done.status, 0);
  assert.match(done.stdout, /Already up to date/);
  assert.equal(git(copy, "rev-parse", "HEAD"), before);
});

test("never touches the copy's workflows", () => {
  writeFileSync(join(main, ".github/workflows/update.yml"), "name: Changed\n");
  newVersion();
  assert.equal(update().status, 0);
  assert.equal(git(copy, "ls-files", ".github"), "");
});

test("keeps edits in other places, and stops when both changed the same part", () => {
  const skill = "skills/daily-review/SKILL.md";
  appendFileSync(join(copy, skill), "\nAlways write in Spanish.\n");
  commit(copy, "My own rule");
  newVersion();
  assert.equal(update().status, 0);
  assert.match(read(skill), /Always write in Spanish/);

  appendFileSync(join(main, skill), "\nAnother ending.\n");
  newVersion("Third version");
  const before = git(copy, "rev-parse", "HEAD");
  const failed = update();
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /Nothing was updated[^]*skills\/daily-review\/SKILL\.md/);
  assert.equal(git(copy, "rev-parse", "HEAD"), before);
  assert.equal(git(copy, "status", "--porcelain"), "");
  assert.ok(pushed());
});

test("the link in the README has the same workflow", () => {
  const link = readme.match(/\(\.\.\/\.\.\/new\/main\?([^)]+)\)/)[1];
  const fields = new URLSearchParams(link);
  assert.equal(fields.get("filename"), ".github/workflows/update.yml");
  assert.equal(fields.get("value"), workflow);
});
