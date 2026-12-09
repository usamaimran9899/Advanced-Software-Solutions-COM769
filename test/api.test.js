// Integration tests: boot the real API (local mode, temp data dir) and exercise the user journey over HTTP.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

for (const k of ["COSMOS_ENDPOINT", "COSMOS_KEY", "STORAGE_ACCOUNT_NAME", "STORAGE_ACCOUNT_KEY", "WEBSITE_SITE_NAME", "LANGUAGE_ENDPOINT"])
  delete process.env[k];
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipstream-test-"));
process.env.LOCAL_DATA_DIR = dataDir;
const app = require("../server");

let server, base, token, videoId;
const json = async (url, opts = {}) => {
  const r = await fetch(base + url, { ...opts, headers: { "Content-Type": "application/json",
    ...(token ? { Authorization: "Bearer " + token } : {}), ...opts.headers } });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test.before(async () => { server = await app.start(0); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("health reports instance and mode", async () => {
  const { status, body } = await json("/api/health");
  assert.strictEqual(status, 200);
  assert.strictEqual(body.ok, true);
  assert.strictEqual(body.mode, "local");
});

test("register validates input", async () => {
  const { status } = await json("/api/register", { method: "POST", body: JSON.stringify({ username: "x", password: "1" }) });
  assert.strictEqual(status, 400);
});

test("register, reject duplicate, login, reject bad password", async () => {
  const creds = { username: "alice", password: "secret123" };
  const reg = await json("/api/register", { method: "POST", body: JSON.stringify(creds) });
  assert.strictEqual(reg.status, 200);
  assert.ok(reg.body.token);
  assert.strictEqual((await json("/api/register", { method: "POST", body: JSON.stringify(creds) })).status, 409);
  const bad = await json("/api/login", { method: "POST", body: JSON.stringify({ ...creds, password: "nope123" }) });
  assert.strictEqual(bad.status, 401);
  const ok = await json("/api/login", { method: "POST", body: JSON.stringify(creds) });
  assert.strictEqual(ok.status, 200);
  token = ok.body.token;
});

test("protected routes require a token", async () => {
  const saved = token; token = null;
  const r = await json("/api/videos/upload-url", { method: "POST", body: "{}" });
  token = saved;
  assert.strictEqual(r.status, 401);
});

test("upload flow: signed URL, direct upload, metadata, feed", async () => {
  const { body: up } = await json("/api/videos/upload-url", { method: "POST", body: JSON.stringify({ filename: "clip.mp4" }) });
  assert.match(up.blobName, /\.mp4$/);
  const bytes = Buffer.from("fake video bytes");
  const put = await fetch(base + up.uploadUrl, { method: "PUT", body: bytes });
  assert.strictEqual(put.status, 201);
  const forged = await fetch(`${base}/local-blob/${up.blobName}?sig=forged`, { method: "PUT", body: bytes });
  assert.strictEqual(forged.status, 403);

  const created = await json("/api/videos", { method: "POST", body: JSON.stringify({ blobName: up.blobName, title: "My clip" }) });
  assert.strictEqual(created.status, 200);
  videoId = created.body.id;

  const feed = await json("/api/videos");
  assert.strictEqual(feed.body[0].id, videoId);
  const dl = await fetch(base + feed.body[0].url);
  assert.deepStrictEqual(Buffer.from(await dl.arrayBuffer()), bytes);
});

test("likes increment", async () => {
  assert.strictEqual((await json(`/api/videos/${videoId}/like`, { method: "POST" })).body.likes, 1);
  assert.strictEqual((await json(`/api/videos/${videoId}/like`, { method: "POST" })).body.likes, 2);
  assert.strictEqual((await json("/api/videos/does-not-exist/like", { method: "POST" })).status, 404);
});

test("sign up rejects mismatched confirm password", async () => {
  const r = await json("/api/register", { method: "POST", body: JSON.stringify({ username: "bob", password: "secret123", confirm: "secret124" }) });
  assert.strictEqual(r.status, 400);
  const ok = await json("/api/register", { method: "POST", body: JSON.stringify({ username: "bob", password: "secret123", confirm: "secret123" }) });
  assert.strictEqual(ok.status, 200);
});

test("profile shows a user's clips and like total", async () => {
  const u = await json("/api/users/ALICE");
  assert.strictEqual(u.status, 200);
  assert.deepStrictEqual([u.body.id, u.body.clips, u.body.likes], ["alice", 1, 2]);
  assert.strictEqual(u.body.hash, undefined);
  const vids = await json("/api/users/alice/videos");
  assert.strictEqual(vids.body.length, 1);
  assert.ok(vids.body[0].url);
  assert.strictEqual((await json("/api/users/bob/videos")).body.length, 0);
  assert.strictEqual((await json("/api/users/nobody")).status, 404);
});

test("comments are stored with sentiment", async () => {
  const c = await json(`/api/videos/${videoId}/comments`, { method: "POST", body: JSON.stringify({ text: "I love this, awesome!" }) });
  assert.strictEqual(c.body.sentiment, "positive");
  const list = await json(`/api/videos/${videoId}/comments`);
  assert.strictEqual(list.body.length, 1);
  assert.strictEqual((await json(`/api/videos/${videoId}/comments`, { method: "POST", body: JSON.stringify({ text: "" }) })).status, 400);
});
