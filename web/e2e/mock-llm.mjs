// A tiny OpenAI-compatible stand-in used by the e2e suite (port 4799):
//   POST /v1/chat/completions  streams an answer built from source [1] of the prompt
//   GET  /site/*               static pages for URL-ingestion tests
import http from 'node:http';

const PORT = Number(process.env.MOCK_PORT ?? 4799);

const pages = {
  '/site/espresso': `<!doctype html><html><head><title>Espresso guide</title></head><body>
    <nav>Shop | Cart | Sign in</nav>
    <article><h1>Espresso guide</h1>
    <p>A classic espresso uses 18 grams of finely ground coffee and yields about 36 grams of liquid in 25 to 30 seconds.</p>
    <p>The water temperature should sit between 90 and 96 degrees Celsius. Too hot extracts bitterness; too cool tastes sour.</p>
    <p>Grind size is the main dial: finer grinds slow the shot down, coarser grinds speed it up. Adjust in small steps.</p>
    </article><footer>Copyright Bean Co</footer></body></html>`,
  '/site/notes.txt': 'Plain text page\n\nThe staging database password rotates every 30 days.',
};

function answerFrom(messages) {
  const user = messages.find((m) => m.role === 'user')?.content ?? '';
  const first = user.match(/\[1\][^\n]*\n([^\n]+)/)?.[1] ?? '';
  const sentence = first.split(/(?<=[.!?])\s/)[0]?.trim();
  return sentence ? `Based on your saved content, ${sentence.replace(/\.$/, '')} [1].` : "Your saved content doesn't cover this.";
}

http
  .createServer((req, res) => {
    if (req.method === 'GET' && pages[req.url]) {
      res.writeHead(200, { 'content-type': req.url.endsWith('.txt') ? 'text/plain' : 'text/html' });
      return res.end(pages[req.url]);
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', async () => {
        const { messages, stream, model } = JSON.parse(body);
        const user = messages.find((m) => m.role === 'user')?.content ?? '';
        // "slowly" in the question makes the stream take ~3 s, so the UI's Stop button can be tested.
        const slow = /slowly/i.test(user.split('Question:').pop() ?? '');
        const text = slow ? `${answerFrom(messages)} ${'More detail follows here. '.repeat(30)}` : answerFrom(messages);
        if (!stream) {
          res.writeHead(200, { 'content-type': 'application/json' });
          return res.end(JSON.stringify({ model, choices: [{ message: { role: 'assistant', content: text } }] }));
        }
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const word of text.split(/(?<= )/)) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: word } }] })}\n\n`);
          await new Promise((r) => setTimeout(r, slow ? 20 : 15));
        }
        res.end('data: [DONE]\n\n');
      });
      return;
    }
    res.writeHead(404).end('not found');
  })
  .listen(PORT, '127.0.0.1', () => console.log(`mock llm on ${PORT}`));
