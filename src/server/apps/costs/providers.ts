// How each provider's spend or balance is read. All amounts are USD.
import Anthropic from '@anthropic-ai/sdk';
import { fetchText } from '../../lib/net';

export interface CostReading {
  monthSpend: number | null;
  balance: number | null;
}

const monthStart = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
};

async function getJson(url: string, key: string) {
  const res = await fetchText(url, { allowPrivate: false, headers: { authorization: `Bearer ${key}`, accept: 'application/json' } });
  let data: any = null;
  try {
    data = JSON.parse(res.text);
  } catch {}
  if (!res.ok) {
    const message = data?.error?.message ?? data?.error ?? data?.message;
    throw new Error(`${res.status}${typeof message === 'string' ? `: ${message}` : ''}`);
  }
  return data;
}

/** Swappable in tests. */
export const providers = {
  /** Month-to-date cost from the Usage and Cost Analytics API. Needs an Admin API key (sk-ant-admin…). */
  async anthropic(key: string): Promise<CostReading> {
    const client = new Anthropic({ apiKey: key, maxRetries: 1, timeout: 20_000 });
    let cents = 0;
    // With no grouping and no bucket width this is a single row for the whole range.
    for await (const row of client.beta.organization.analytics.cost.list({ starting_at: monthStart().toISOString() })) {
      cents += Number(row.cost.amount) || 0;
    }
    return { monthSpend: cents / 100, balance: null };
  },

  /** Month-to-date cost from the organization costs API. Needs an admin key. */
  async openai(key: string): Promise<CostReading> {
    const start = Math.floor(monthStart().getTime() / 1000);
    let total = 0;
    let page: string | null = null;
    for (let i = 0; i < 6; i++) {
      const url = `https://api.openai.com/v1/organization/costs?start_time=${start}&bucket_width=1d&limit=31${page ? `&page=${encodeURIComponent(page)}` : ''}`;
      const data = await getJson(url, key);
      for (const bucket of data?.data ?? []) for (const r of bucket?.results ?? []) total += Number(r?.amount?.value) || 0;
      page = data?.has_more ? data?.next_page : null;
      if (!page) break;
    }
    return { monthSpend: total, balance: null };
  },

  /** Credits remaining. Needs a management key; ordinary keys are refused by OpenRouter. */
  async openrouter(key: string): Promise<CostReading> {
    const data = await getJson('https://openrouter.ai/api/v1/credits', key);
    const credits = Number(data?.data?.total_credits);
    const used = Number(data?.data?.total_usage);
    if (!Number.isFinite(credits) || !Number.isFinite(used)) throw new Error('Unexpected response from OpenRouter');
    return { monthSpend: null, balance: credits - used };
  },
};
