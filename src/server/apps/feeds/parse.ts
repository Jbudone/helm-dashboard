import { XMLParser } from 'fast-xml-parser';

export interface ParsedFeed {
  title: string;
  siteUrl: string | null;
  items: { guid: string; title: string; url: string | null; summary: string; publishedAt: number | null }[];
}

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text', trimValues: true });

const list = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

function text(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return text(v[0]);
  if (typeof v === 'object') return text((v as Record<string, unknown>)['#text']);
  return '';
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Feed bodies are untrusted HTML: keep only their text. */
export function plain(html: string, max = 400): string {
  const out = html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
      const code = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
  return out.length > max ? out.slice(0, max - 1).trimEnd() + '…' : out;
}

/** Only web links survive; anything else (javascript:, data:) is dropped. */
export function webUrl(raw: string, base?: string): string | null {
  try {
    const u = new URL(raw.trim(), base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function atomLink(links: unknown, base?: string): string | null {
  const all = list(links as any);
  const pick = all.find((l: any) => typeof l === 'object' && (l['@_rel'] ?? 'alternate') === 'alternate') ?? all[0];
  const href = typeof pick === 'object' && pick ? (pick as any)['@_href'] : text(pick);
  return href ? webUrl(String(href), base) : null;
}

const when = (v: unknown) => {
  const t = Date.parse(text(v));
  return Number.isFinite(t) ? t : null;
};

/** Reads RSS 2.0, RSS 1.0 (RDF) and Atom. */
export function parseFeed(xml: string, feedUrl: string): ParsedFeed {
  let doc: any;
  try {
    doc = parser.parse(xml);
  } catch {
    throw new Error('Not a readable feed');
  }

  if (doc.feed) {
    const f = doc.feed;
    return {
      title: plain(text(f.title), 200),
      siteUrl: atomLink(f.link, feedUrl),
      items: list(f.entry).map((e: any) => {
        const url = atomLink(e.link, feedUrl);
        return {
          guid: text(e.id) || url || text(e.title),
          title: plain(text(e.title), 300) || '(untitled)',
          url,
          summary: plain(text(e.summary) || text(e.content)),
          publishedAt: when(e.published) ?? when(e.updated),
        };
      }),
    };
  }

  const channel = doc.rss?.channel ?? doc['rdf:RDF']?.channel;
  if (!channel) throw new Error('Not an RSS or Atom feed');
  const items = list(doc.rss?.channel?.item ?? doc['rdf:RDF']?.item);
  return {
    title: plain(text(channel.title), 200),
    siteUrl: webUrl(text(channel.link), feedUrl),
    items: items.map((i: any) => {
      const url = webUrl(text(i.link), feedUrl);
      return {
        guid: text(i.guid) || url || text(i.title),
        title: plain(text(i.title), 300) || '(untitled)',
        url,
        summary: plain(text(i.description) || text(i['content:encoded'])),
        publishedAt: when(i.pubDate) ?? when(i['dc:date']),
      };
    }),
  };
}

/** "owner/repo" or a GitHub repository URL -> its releases feed. Anything else is used as given. */
export function changelogUrl(input: string): string {
  const s = input.trim();
  const m = /^([\w.-]+)\/([\w.-]+)$/.exec(s) ?? /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(s);
  return m ? `https://github.com/${m[1]}/${m[2]}/releases.atom` : s;
}
