// Shopify's Admin API occasionally answers a request with a 5xx or drops the
// connection. The library doesn't retry those: it throws a bare Response with
// the upstream status, which Remix renders as an error page and never logs.
// Retry reads a couple of times, and log whatever still fails.
//
// Mutations are never retried: one that "failed" may have been applied, and
// sending it again could, for example, create a rule twice.
const RETRY_DELAYS_MS = [300, 900];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function describeOperation(query) {
  const source = String(query).replace(/#[^\n]*/g, "").trim();
  const match = source.match(/^(query|mutation|subscription)\b\s*(\w+)?/);
  // `{ shop { id } }` is shorthand for a query. Anything else unrecognised
  // (such as a leading fragment) counts as not safe to repeat.
  const isRead = source.startsWith("{") || match?.[1] === "query";
  return { isRead, name: match?.[2] ?? "unnamed" };
}

// 4xx Responses are auth redirects and rejections, and GraphQL errors would
// fail the same way again; only server and connection failures are worth a retry.
function isTemporary(error) {
  if (error instanceof Response) return error.status >= 500;
  return error?.constructor?.name === "HttpRequestError" || /fetch failed|ECONNRESET|ETIMEDOUT/.test(error?.message ?? "");
}

export function withReadRetries(graphql, { shop, delays = RETRY_DELAYS_MS } = {}) {
  return async function graphqlWithRetries(query, options) {
    const { isRead, name } = describeOperation(query);
    for (let attempt = 0; ; attempt++) {
      try {
        return await graphql(query, options);
      } catch (error) {
        if (!isTemporary(error)) throw error;
        const reason = error instanceof Response ? `HTTP ${error.status}` : error.message;
        if (!isRead || attempt >= delays.length) {
          console.error("Shopify Admin API request failed", { shop, operation: name, attempts: attempt + 1, reason });
          throw error;
        }
        console.warn("Shopify Admin API read failed, retrying", { shop, operation: name, reason });
        await wait(delays[attempt]);
      }
    }
  };
}
