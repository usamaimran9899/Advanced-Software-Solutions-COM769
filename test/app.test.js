const test = require("node:test");
const assert = require("node:assert");
const { fallbackSentiment } = require("../sentiment");

test("sentiment: positive", () => assert.strictEqual(fallbackSentiment("I love this, awesome!"), "positive"));
test("sentiment: negative", () => assert.strictEqual(fallbackSentiment("this is terrible and boring"), "negative"));
test("sentiment: neutral", () => assert.strictEqual(fallbackSentiment("a video about cats"), "neutral"));
