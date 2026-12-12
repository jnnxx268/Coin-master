import { connection } from "next/server";
import { createMarketDataCache } from "../../market-data-cache.mjs";
import { parseRssNews } from "../../news-feed.mjs";

const FEEDS = [
  {
    source: "CryptoSlate",
    url: "https://cryptoslate.com/feed/",
  },
  {
    source: "CoinDesk",
    url: "https://www.coindesk.com/arc/outboundfeeds/rss/",
  },
];
const cache = createMarketDataCache({ ttlMs: 60_000, staleAfterMs: 5 * 60_000 });

const fetchFeed = async ({ source, url }) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal: controller.signal,
      headers: { accept: "application/rss+xml, application/xml, text/xml" },
    });
    if (!response.ok) {
      throw new Error(`${source} news feed failed (${response.status}).`);
    }
    const contentLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > 1_500_000) {
      throw new Error(`${source} news feed exceeded the response size limit.`);
    }
    const xml = await response.text();
    return parseRssNews(xml, source);
  } finally {
    clearTimeout(timeout);
  }
};

export async function GET() {
  await connection();
  try {
    const feedResults = await Promise.allSettled(
      FEEDS.map((feed) =>
        cache.get(`market-news:${feed.source}`, () => fetchFeed(feed)),
      ),
    );
    const successfulFeeds = feedResults.filter(
      (result) => result.status === "fulfilled",
    );
    if (successfulFeeds.length === 0) {
      throw new Error("Cryptocurrency news is temporarily unavailable.");
    }

    const news = successfulFeeds
      .flatMap((result) => result.value.data)
      .sort((left, right) =>
        Date.parse(right.publishedAt) - Date.parse(left.publishedAt),
      )
      .filter((item, index, all) =>
        all.findIndex((candidate) => candidate.url === item.url) === index,
      )
      .slice(0, 30);
    const failedSources = feedResults
      .map((result, index) =>
        result.status === "rejected" ? FEEDS[index].source : null,
      )
      .filter(Boolean);

    return Response.json({
      data: news,
      updatedAt: new Date().toISOString(),
      stale:
        failedSources.length > 0 ||
        successfulFeeds.some((result) => result.value.stale),
      failedSources,
    }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("Market news feed error:", error);
    return Response.json({
      data: [],
      updatedAt: null,
      stale: true,
      error: error?.message || "Cryptocurrency news is temporarily unavailable.",
    }, { status: 502 });
  }
}
