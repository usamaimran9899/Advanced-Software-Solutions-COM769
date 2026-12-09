const express = require("express");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { analyseSentiment } = require("./sentiment");

const app = express();
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(__dirname, "public")));

const {
  JWT_SECRET = "dev-secret", STORAGE_ACCOUNT_NAME, STORAGE_ACCOUNT_KEY,
  STORAGE_CONTAINER = "videos", COSMOS_ENDPOINT, COSMOS_KEY, COSMOS_DB = "clipstream"
} = process.env;

// Without Azure settings the app runs in local mode (JSON file + disk storage).
const LOCAL = !(COSMOS_ENDPOINT && COSMOS_KEY && STORAGE_ACCOUNT_NAME && STORAGE_ACCOUNT_KEY);

// store: metadata operations. blobUrl(name, perms, minutes): upload/read URL for a video.
let store, blobUrl;

// ---- Azure: Cosmos DB for metadata, Blob Storage for media ----
async function initAzure() {
  const { CosmosClient } = require("@azure/cosmos");
  const { BlobServiceClient, StorageSharedKeyCredential, generateBlobSASQueryParameters, BlobSASPermissions } = require("@azure/storage-blob");
  const cosmos = new CosmosClient({ endpoint: COSMOS_ENDPOINT, key: COSMOS_KEY });
  const { database } = await cosmos.databases.createIfNotExists({ id: COSMOS_DB });
  const users = (await database.containers.createIfNotExists({ id: "users", partitionKey: "/id" })).container;
  const videos = (await database.containers.createIfNotExists({ id: "videos", partitionKey: "/userId" })).container;
  const comments = (await database.containers.createIfNotExists({ id: "comments", partitionKey: "/videoId" })).container;
  const credential = new StorageSharedKeyCredential(STORAGE_ACCOUNT_NAME, STORAGE_ACCOUNT_KEY);
  const svc = new BlobServiceClient(`https://${STORAGE_ACCOUNT_NAME}.blob.core.windows.net`, credential);
  await svc.getContainerClient(STORAGE_CONTAINER).createIfNotExists();

  blobUrl = (blobName, perms, minutes) => {
    const token = generateBlobSASQueryParameters({
      containerName: STORAGE_CONTAINER, blobName,
      permissions: BlobSASPermissions.parse(perms),
      expiresOn: new Date(Date.now() + minutes * 60000)
    }, credential).toString();
    return `https://${STORAGE_ACCOUNT_NAME}.blob.core.windows.net/${STORAGE_CONTAINER}/${blobName}?${token}`;
  };

  store = {
    async getUser(id) { return (await users.item(id, id).read()).resource; },
    async createUser(doc) { await users.items.create(doc); },
    async createVideo(doc) { await videos.items.create(doc); },
    async listVideos() {
      return (await videos.items.query("SELECT * FROM c ORDER BY c.createdAt DESC OFFSET 0 LIMIT 20").fetchAll()).resources;
    },
    async listVideosByUser(userId) { // single-partition query: videos are partitioned by userId
      return (await videos.items.query({ query: "SELECT * FROM c WHERE c.userId=@u ORDER BY c.createdAt DESC OFFSET 0 LIMIT 60",
        parameters: [{ name: "@u", value: userId }] }, { partitionKey: userId }).fetchAll()).resources;
    },
    async getVideo(id) {
      const { resources } = await videos.items.query({ query: "SELECT * FROM c WHERE c.id=@id", parameters: [{ name: "@id", value: id }] }).fetchAll();
      return resources[0];
    },
    async saveVideo(doc) { await videos.items.upsert(doc); },
    async listComments(videoId) {
      return (await comments.items.query({ query: "SELECT * FROM c WHERE c.videoId=@v ORDER BY c.createdAt DESC",
        parameters: [{ name: "@v", value: videoId }] }, { partitionKey: videoId }).fetchAll()).resources;
    },
    async createComment(doc) { await comments.items.create(doc); }
  };
}

// ---- Local: same API, files on disk. Uploads go to /local-blob/<name> instead of Blob Storage ----
function initLocal() {
  const { createLocalStore } = require("./localstore");
  store = createLocalStore();
  const blobPath = name => path.join(store.blobDir, path.basename(name));
  // Upload URLs carry a short-lived signed token, like a SAS URL, so the browser can PUT without a header.
  blobUrl = (blobName, perms, minutes) => {
    const url = `/local-blob/${encodeURIComponent(blobName)}`;
    if (!perms.includes("w")) return url;
    return `${url}?sig=${jwt.sign({ blob: blobName }, JWT_SECRET, { expiresIn: minutes * 60 })}`;
  };
  app.put("/local-blob/:name", (req, res) => {
    try { if (jwt.verify(String(req.query.sig), JWT_SECRET).blob !== req.params.name) throw 0; }
    catch { return res.status(403).json({ error: "Invalid or expired upload URL" }); }
    const out = fs.createWriteStream(blobPath(req.params.name));
    req.pipe(out);
    out.on("finish", () => res.status(201).end());
    out.on("error", e => res.status(500).json({ error: e.message }));
  });
  app.get("/local-blob/:name", (req, res) => res.sendFile(blobPath(req.params.name)));
}

// ---- Identity: password hashing + JWT ----
function auth(req, res, next) {
  const h = req.headers.authorization || "";
  try { req.user = jwt.verify(h.replace("Bearer ", ""), JWT_SECRET); next(); }
  catch { res.status(401).json({ error: "Please sign in" }); }
}
const token = u => jwt.sign({ id: u }, JWT_SECRET, { expiresIn: "8h" });

app.post("/api/register", async (req, res) => {
  const { username, password, confirm } = req.body || {};
  if (!/^[a-z0-9_]{3,20}$/i.test(username || "") || (password || "").length < 6)
    return res.status(400).json({ error: "Username 3-20 chars, password 6+ chars" });
  if (confirm !== undefined && confirm !== password)
    return res.status(400).json({ error: "Passwords don't match" });
  const id = username.toLowerCase();
  if (await store.getUser(id)) return res.status(409).json({ error: "Username taken" });
  await store.createUser({ id, hash: await bcrypt.hash(password, 10), createdAt: new Date().toISOString() });
  res.json({ token: token(id), username: id });
});

app.post("/api/login", async (req, res) => {
  const id = String((req.body || {}).username || "").toLowerCase();
  const user = await store.getUser(id);
  if (!user || !(await bcrypt.compare((req.body || {}).password || "", user.hash)))
    return res.status(401).json({ error: "Wrong username or password" });
  res.json({ token: token(id), username: id });
});

// ---- Upload: API only issues a short-lived SAS URL, video bytes go straight to Blob Storage ----
app.post("/api/videos/upload-url", auth, (req, res) => {
  const ext = (String((req.body || {}).filename || "v.mp4").split(".").pop() || "mp4").replace(/[^a-z0-9]/gi, "").slice(0, 5);
  const blobName = `${crypto.randomUUID()}.${ext}`;
  res.json({ blobName, uploadUrl: blobUrl(blobName, "cw", 15) });
});

app.post("/api/videos", auth, async (req, res) => {
  const { blobName, title } = req.body || {};
  if (!blobName || !title) return res.status(400).json({ error: "blobName and title required" });
  const doc = { id: crypto.randomUUID(), userId: req.user.id, title: String(title).slice(0, 100), blobName,
    status: LOCAL ? "published" : "uploaded", likes: 0, createdAt: new Date().toISOString() };
  await store.createVideo(doc);
  res.json(doc);
});

// ---- Feed (newest first), each video gets a short-lived read URL ----
app.get("/api/videos", async (req, res) => {
  const vids = await store.listVideos();
  res.json(vids.map(v => ({ ...v, url: blobUrl(v.blobName, "r", 60) })));
});

// ---- Profiles: public info + a user's clips ----
app.get("/api/users/:id", async (req, res) => {
  const id = String(req.params.id).toLowerCase();
  const user = await store.getUser(id);
  if (!user) return res.status(404).json({ error: "User not found" });
  const vids = await store.listVideosByUser(id);
  res.json({ id, createdAt: user.createdAt, clips: vids.length, likes: vids.reduce((n, v) => n + (v.likes || 0), 0) });
});

app.get("/api/users/:id/videos", async (req, res) => {
  const vids = await store.listVideosByUser(String(req.params.id).toLowerCase());
  res.json(vids.map(v => ({ ...v, url: blobUrl(v.blobName, "r", 60) })));
});

app.post("/api/videos/:id/like", auth, async (req, res) => {
  const v = await store.getVideo(req.params.id);
  if (!v) return res.status(404).json({ error: "Not found" });
  v.likes++;
  await store.saveVideo(v);
  res.json({ likes: v.likes });
});

// ---- Comments with sentiment analysis ----
app.get("/api/videos/:id/comments", async (req, res) => {
  res.json(await store.listComments(req.params.id));
});

app.post("/api/videos/:id/comments", auth, async (req, res) => {
  const text = String((req.body || {}).text || "").slice(0, 300);
  if (!text) return res.status(400).json({ error: "Empty comment" });
  const doc = { id: crypto.randomUUID(), videoId: req.params.id, userId: req.user.id, text,
    sentiment: await analyseSentiment(text), createdAt: new Date().toISOString() };
  await store.createComment(doc);
  res.json(doc);
});

// ---- Scaling demo helpers ----
app.get("/api/health", (req, res) => res.json({ ok: true, mode: LOCAL ? "local" : "azure", instance: os.hostname(), uptime: process.uptime() }));
app.get("/api/load", (req, res) => { // burns CPU for ~200ms so load tests trigger autoscale
  const end = Date.now() + 200; let x = 0; while (Date.now() < end) x += Math.sqrt(Math.random());
  res.json({ instance: os.hostname() });
});

// start(port) initialises storage and listens; resolves to the http.Server.
app.start = async (port = process.env.PORT || 3000) => {
  if (LOCAL && process.env.WEBSITE_SITE_NAME) // running on App Service: never fall back silently
    throw new Error("Azure app settings (COSMOS_*, STORAGE_ACCOUNT_*) are missing");
  if (LOCAL) initLocal(); else await initAzure();
  return new Promise((resolve, reject) => {
    const srv = app.listen(port, () => resolve(srv));
    srv.on("error", e => reject(e.code === "EADDRINUSE"
      ? new Error(`Port ${port} is already in use. Stop the other server, or run on another port: $env:PORT=3001; npm start`)
      : e));
  });
};

module.exports = app;
if (require.main === module) {
  app.start().then(srv =>
    console.log(`ClipStream running on http://localhost:${srv.address().port}`))
    .catch(e => { console.error("Startup failed:", e.message); process.exit(1); });
}
