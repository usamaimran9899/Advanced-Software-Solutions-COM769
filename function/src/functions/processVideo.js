// Event Grid trigger: fires when a blob is created in the videos container.
// Marks the matching video document as "published" (post-upload processing step).
const { app } = require("@azure/functions");
const { CosmosClient } = require("@azure/cosmos");

app.eventGrid("processVideo", {
  handler: async (event, context) => {
    const blobUrl = event.data && event.data.url;
    if (!blobUrl) return;
    const blobName = blobUrl.split("/").pop();
    context.log(`Blob created: ${blobName} (${event.data.contentLength} bytes)`);
    const db = new CosmosClient({ endpoint: process.env.COSMOS_ENDPOINT, key: process.env.COSMOS_KEY }).database(process.env.COSMOS_DB || "clipstream");
    const videos = db.container("videos");
    // The metadata record may be written a moment after the blob, so retry briefly.
    for (let i = 0; i < 5; i++) {
      const { resources } = await videos.items.query({ query: "SELECT * FROM c WHERE c.blobName=@b", parameters: [{ name: "@b", value: blobName }] }).fetchAll();
      if (resources[0]) {
        const v = resources[0]; v.status = "published"; v.sizeBytes = event.data.contentLength;
        await videos.items.upsert(v);
        context.log(`Video ${v.id} marked published`);
        return;
      }
      await new Promise(r => setTimeout(r, 2000));
    }
    context.warn(`No video record found for ${blobName}`);
  }
});
