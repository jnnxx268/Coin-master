const decodeXml = (value) =>
  value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (entity, value) => {
      const codePoint = value.toLowerCase().startsWith("x")
        ? Number.parseInt(value.slice(1), 16)
        : Number.parseInt(value, 10);
      return Number.isInteger(codePoint) && codePoint > 0 &&
        codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : "";
    })
    .replace(/&(amp|lt|gt|quot|apos);/gi, (entity, name) => ({
      amp: "&",
      lt: "<",
      gt: ">",
      quot: '"',
      apos: "'",
    })[name.toLowerCase()])
    .replace(/\s+/g, " ")
    .trim();

const readTag = (xml, tagName) => {
  const escapedTagName = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = xml.match(
    new RegExp(`<${escapedTagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escapedTagName}\\s*>`, "i"),
  );
  return match ? decodeXml(match[1]) : "";
};

export const parseRssNews = (xml, source) => {
  if (typeof xml !== "string" || xml.length > 1_500_000) {
    throw new TypeError("A bounded RSS document is required.");
  }

  const items = [];
  for (const match of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi)) {
    const item = match[1];
    const title = readTag(item, "title");
    const link = readTag(item, "link");
    const publishedAt = new Date(readTag(item, "pubDate"));
    let url;
    try {
      url = new URL(link);
    } catch {
      continue;
    }

    if (
      !title ||
      url.protocol !== "https:" ||
      Number.isNaN(publishedAt.getTime())
    ) {
      continue;
    }

    items.push({
      title: title.slice(0, 240),
      summary: readTag(item, "description").slice(0, 320),
      url: url.toString(),
      publishedAt: publishedAt.toISOString(),
      source,
    });
  }

  return items;
};
