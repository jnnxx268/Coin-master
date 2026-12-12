import assert from "node:assert/strict";
import test from "node:test";

import { parseRssNews } from "./news-feed.mjs";

test("parses RSS news items and decodes escaped and CDATA text", () => {
  const news = parseRssNews(
    `<rss><channel><item>
      <title><![CDATA[Bitcoin &amp; markets]]></title>
      <link>https://news.example.com/story</link>
      <pubDate>Sat, 12 Dec 2026 00:00:00 GMT</pubDate>
      <description><![CDATA[<p>Prices rose &#x31;0%.</p>]]></description>
    </item></channel></rss>`,
    "Example News",
  );

  assert.deepEqual(news, [{
    title: "Bitcoin & markets",
    summary: "Prices rose 10%.",
    url: "https://news.example.com/story",
    publishedAt: "2026-12-12T00:00:00.000Z",
    source: "Example News",
  }]);
});

test("skips malformed dates and non-HTTPS links", () => {
  const news = parseRssNews(
    `<rss><channel>
      <item><title>Unsafe</title><link>javascript:alert(1)</link>
        <pubDate>Sat, 12 Dec 2026 00:00:00 GMT</pubDate></item>
      <item><title>No date</title><link>https://news.example.com/2</link>
        <pubDate>not a date</pubDate></item>
    </channel></rss>`,
    "Example News",
  );

  assert.deepEqual(news, []);
});

test("rejects oversized or missing feed bodies", () => {
  assert.throws(() => parseRssNews(null, "Example News"), TypeError);
  assert.throws(() => parseRssNews("x".repeat(1_500_001), "Example News"), TypeError);
});
