/**
 * GitLab REST API helpers for CI scripts.
 *
 * Used by scripts/flaky-tests-report.js,
 * scripts/close-stale-merge-requests.js, and scripts/renovate-review.js. Reads `CI_API_V4_URL`, which GitLab
 * CI sets.
 */

/**
 * Fetches a URL, and waits and retries when GitLab rate limits the request or
 * the network fails.
 *
 * @param {string} url
 * @param {RequestInit} [init]
 * @returns {Promise<Response>}
 */
export async function request(url, init = {}) {
  for (let attempt = 1; ; attempt++) {
    let response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      // `fetch()` rejects only when no response arrives, for example on a
      // connection reset.
      if (attempt === 5) {
        throw error;
      }
      console.log(`${error.message}; retrying in ${attempt * 5}s.`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
      continue;
    }
    if (response.status !== 429 || attempt === 5) {
      return response;
    }
    // GitLab throttles API requests per minute, unauthenticated ones most.
    const seconds = Number(response.headers.get('retry-after')) || 60;
    console.log(`Rate limited; waiting ${seconds}s.`);
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  }
}

/**
 * Creates API helpers that send an access token, if one is given.
 *
 * @param {string} [token] A personal, project or group access token.
 */
export function createGitLabApi(token) {
  const authHeaders = token ? { 'PRIVATE-TOKEN': token } : {};

  /**
   * Sends a request to an API path, for example `/projects/1/issues`.
   *
   * @param {string} path
   * @param {object} [options]
   * @param {boolean} [options.allowNotFound] Return null on a 404 response.
   * @param {string} [options.method] Defaults to GET.
   * @param {object} [options.body] Sent as JSON.
   * @returns {Promise<Response|null>}
   */
  async function api(path, { allowNotFound = false, method, body } = {}) {
    const response = await request(`${process.env.CI_API_V4_URL}${path}`, {
      method,
      headers: body
        ? { ...authHeaders, 'Content-Type': 'application/json' }
        : authHeaders,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (allowNotFound && response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(
        `GitLab API error for ${method ?? 'GET'} ${path}: ${response.status} ${response.statusText}`,
      );
    }
    return response;
  }

  /**
   * Fetches all pages of a list API path.
   *
   * @param {string} path
   * @returns {Promise<object[]>}
   */
  async function paginate(path) {
    const items = [];
    for (let page = 1; ; page++) {
      const separator = path.includes('?') ? '&' : '?';
      const response = await api(
        `${path}${separator}per_page=100&page=${page}`,
      );
      const batch = await response.json();
      items.push(...batch);
      if (!response.headers.get('x-next-page')) {
        return items;
      }
    }
  }

  return { api, paginate };
}
