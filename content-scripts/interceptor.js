// interceptor.js — injected at document_start into page context
// Patches window.fetch to intercept Claude's SSE completion stream
// Communicates back to content script via CustomEvent (crosses isolated world boundary)

const COMPLETION_RE = /\/api\/organizations\/[^/]+\/chat_conversations\/[^/]+\/completion/;

const originalFetch = window.fetch.bind(window);

window.fetch = async function(...args) {
  const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';

  if (!COMPLETION_RE.test(url)) {
    return originalFetch(...args);
  }

  // This is a Claude completion request — clone the stream
  const response = await originalFetch(...args);
  const [streamForClaude, streamForUs] = response.body.tee();

  // Process our copy asynchronously — don't block Claude's rendering
  readStream(streamForUs);

  // Return a new response using Claude's stream copy
  return new Response(streamForClaude, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
};

async function readStream(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  // Signal stream start
  window.dispatchEvent(new CustomEvent('SR_STREAM_START'));

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        window.dispatchEvent(new CustomEvent('SR_STREAM_END'));
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop(); // keep incomplete line in buffer

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6).trim();
        if (data === '[DONE]') continue;

        try {
          const parsed = JSON.parse(data);
          // Claude's SSE format: look for text delta in content_block_delta
          const text = extractText(parsed);
          if (text) {
            window.dispatchEvent(new CustomEvent('SR_TOKEN', { detail: { text } }));
          }
        } catch (e) {
          // Malformed JSON chunk — skip
        }
      }
    }
  } catch (e) {
    window.dispatchEvent(new CustomEvent('SR_STREAM_END'));
  }
}

function extractText(parsed) {
  // Claude's streaming format variations:
  // { type: 'content_block_delta', delta: { type: 'text_delta', text: '...' } }
  // { type: 'completion', completion: '...' }  (older format)
  if (parsed?.delta?.type === 'text_delta') return parsed.delta.text;
  if (parsed?.delta?.text) return parsed.delta.text;
  if (parsed?.completion) return parsed.completion;
  if (parsed?.type === 'content_block_delta' && parsed?.delta?.text) return parsed.delta.text;
  return null;
}
