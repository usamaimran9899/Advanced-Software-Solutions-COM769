// Sentiment analysis: Azure AI Language if configured, otherwise a simple fallback.
const POS = ["love","great","amazing","awesome","good","nice","fun","best","cool","wow"];
const NEG = ["hate","bad","awful","terrible","boring","worst","ugly","stupid","sad"];

function fallbackSentiment(text) {
  const words = String(text).toLowerCase().split(/\W+/);
  const score = words.filter(w => POS.includes(w)).length - words.filter(w => NEG.includes(w)).length;
  return score > 0 ? "positive" : score < 0 ? "negative" : "neutral";
}

async function analyseSentiment(text) {
  const { LANGUAGE_ENDPOINT, LANGUAGE_KEY } = process.env;
  if (!LANGUAGE_ENDPOINT || !LANGUAGE_KEY) return fallbackSentiment(text);
  try {
    const res = await fetch(`${LANGUAGE_ENDPOINT.replace(/\/$/, "")}/language/:analyze-text?api-version=2023-04-01`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Ocp-Apim-Subscription-Key": LANGUAGE_KEY },
      body: JSON.stringify({ kind: "SentimentAnalysis", analysisInput: { documents: [{ id: "1", language: "en", text }] } })
    });
    const data = await res.json();
    return data.results.documents[0].sentiment || fallbackSentiment(text);
  } catch (e) {
    return fallbackSentiment(text);
  }
}
module.exports = { analyseSentiment, fallbackSentiment };
