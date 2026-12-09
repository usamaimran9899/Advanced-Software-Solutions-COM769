// Local development fallback used when Azure credentials are not configured.
// Metadata is kept in .localdata/db.json and video files in .localdata/blobs/.
const fs = require("fs");
const path = require("path");

const DIR = process.env.LOCAL_DATA_DIR || path.join(__dirname, ".localdata");
const BLOBS = path.join(DIR, "blobs");
const DB_FILE = path.join(DIR, "db.json");

function createLocalStore() {
  fs.mkdirSync(BLOBS, { recursive: true });
  let data = { users: {}, videos: [], comments: [] };
  if (fs.existsSync(DB_FILE)) data = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  const save = () => fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
  const newestFirst = (a, b) => b.createdAt.localeCompare(a.createdAt);

  return {
    blobDir: BLOBS,
    async getUser(id) { return data.users[id]; },
    async createUser(doc) { data.users[doc.id] = doc; save(); },
    async createVideo(doc) { data.videos.push(doc); save(); },
    async listVideos() { return [...data.videos].sort(newestFirst).slice(0, 20); },
    async listVideosByUser(userId) { return data.videos.filter(v => v.userId === userId).sort(newestFirst).slice(0, 60); },
    async getVideo(id) { return data.videos.find(v => v.id === id); },
    async saveVideo(doc) { const i = data.videos.findIndex(v => v.id === doc.id); data.videos[i] = doc; save(); },
    async listComments(videoId) { return data.comments.filter(c => c.videoId === videoId).sort(newestFirst); },
    async createComment(doc) { data.comments.push(doc); save(); }
  };
}

module.exports = { createLocalStore };
