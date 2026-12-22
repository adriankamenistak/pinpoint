// AI call. One transport() decides where the request goes, so "Sign in" (our own backend,
// phase 3) only has to swap the url + headers: the request body and streaming stay identical.
// shortcut: raw fetch instead of the SDK because the extension has no build step; bundle the SDK if one is added.
window.AI = (() => {
  const KEY = 'pp_api_key';
  const MODEL = 'claude-opus-5-6';

  const getKey = async () => (await chrome.storage.local.get(KEY))[KEY] || '';
  const setKey = k => chrome.storage.local.set({ [KEY]: k.trim() });
  const clearKey = () => chrome.storage.local.remove(KEY);

  async function transport() {
    const key = await getKey();
    if (!key) throw new Error('Add your Anthropic API key first.');
    return {
      url: 'https://api.anthropic.com/v1/messages',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        // Required for calling the API straight from a browser context.
        'anthropic-dangerous-direct-browser-access': 'true',
        // Server-side fallback if the safety classifiers decline the request on this model.
        'anthropic-beta': 'server-side-fallback-2026-07-01'
      }
    };
  }

  // Streams the reply; onText gets each new piece. Resolves with the full text.
  async function generate({ system, content, onText, signal }) {
    const t = await transport();
    const res = await fetch(t.url, {
      method: 'POST', headers: t.headers, signal,
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 8000,
        stream: true,
        output_config: { effort: 'low' }, // rewriting a short prompt does not need deep reasoning
        fallbacks: 'default',
        system,
        messages: [{ role: 'user', content }]
      })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = err.error?.message || res.statusText;
      throw new Error(res.status === 401 ? 'The API key was rejected. Check it and try again.' : `API error ${res.status}: ${msg}`);
    }

    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '', full = '', stop = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        let ev; try { ev = JSON.parse(line.slice(6)); } catch { continue; }
        if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') { full += ev.delta.text; onText?.(ev.delta.text); }
        else if (ev.type === 'message_delta' && ev.delta?.stop_reason) stop = ev.delta.stop_reason;
        else if (ev.type === 'error') throw new Error(ev.error?.message || 'The stream failed.');
      }
    }
    if (stop === 'refusal') throw new Error('The AI declined this request. Rephrase it and try again.');
    return full;
  }

  return { getKey, setKey, clearKey, generate };
})();
