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

  // The whole visible change so far, as data. The page applies it; nothing here is ever run as code.
  const obj = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
  const str = { type: 'string' }, list = fields => ({ type: 'array', items: obj(fields) });
  const css = list({ property: str, value: str });
  const SCHEMA = obj({
    reply: str,
    styles: css,
    words: list({ in: str, name: str, text: str }),
    rules: list({ selector: str, styles: css }),
    keyframes: list({ name: str, frames: list({ at: str, styles: css }) }),
    texts: list({ in: str, text: str }),
    notes: { type: ['string', 'null'] }
  });

  // Streamed so long answers don't time out, but only parsed once complete: half a change is useless.
  async function generate({ system, content, signal }) {
    const t = await transport();
    const res = await fetch(t.url, {
      method: 'POST', headers: t.headers, signal,
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 16000,
        stream: true,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } }, // small edits, no deep reasoning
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
    const blocks = [];
    let buf = '', stop = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        let ev; try { ev = JSON.parse(line.slice(6)); } catch { continue; }
        if (ev.type === 'content_block_start' && ev.content_block?.type === 'text') blocks.push(ev.content_block.text || '');
        else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') blocks[blocks.length - 1] += ev.delta.text;
        else if (ev.type === 'message_delta' && ev.delta?.stop_reason) stop = ev.delta.stop_reason;
        else if (ev.type === 'error') throw new Error(ev.error?.message || 'The stream failed.');
      }
    }
    if (stop === 'refusal') throw new Error('The AI declined this request. Rephrase it and try again.');
    if (stop === 'max_tokens') throw new Error('The answer was too long. Ask for a smaller change.');
    // A fallback model can take over mid-answer: it either starts over (last block) or continues (all blocks).
    for (const s of stop === 'end_turn' ? [blocks.at(-1), blocks.join('')] : []) {
      try { return JSON.parse(s); } catch { /* try the next reading */ }
    }
    throw new Error('The AI sent an unusable answer. Try again.');
  }

  return { getKey, setKey, clearKey, generate };
})();
