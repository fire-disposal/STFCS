import assert from 'node:assert/strict';

const base = new URL(process.argv[2]);
const timeout = setTimeout(() => { console.error('Deployment probe timed out'); process.exit(1); }, 20000);
try {
  async function get(path) {
    const response = await fetch(new URL(path, base));
    assert.equal(response.status, 200, path);
    return response;
  }
  assert.equal((await (await get('/health')).json()).ok, true);
  const html = await (await get('/')).text();
  const asset = html.match(/<script\b[^>]*\bsrc="(\/assets\/[^" ]+\.js)"/)?.[1];
  assert.ok(asset, 'Missing root-path JS bundle');
  const bundle = await get(asset);
  assert.match(bundle.headers.get('content-type') ?? '', /javascript/);
  await bundle.body.cancel();
  const polling = await (await get('/socket.io/?EIO=4&transport=polling')).text();
  assert.ok(polling.startsWith('0') && JSON.parse(polling.slice(1)).sid, 'Polling handshake failed');

  const url = new URL('/socket.io/?EIO=4&transport=websocket', base);
  url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url);
  try {
    await new Promise((resolve, reject) => {
      socket.onerror = () => reject(new Error('WebSocket connection failed'));
      socket.onclose = () => reject(new Error('Socket.IO disconnected before CONNECT'));
      socket.onmessage = ({ data }) => {
        if (data.startsWith('0')) socket.send('40');
        else if (data.startsWith('40')) resolve();
        else if (data === '2') socket.send('3');
        else reject(new Error('Unexpected Socket.IO packet'));
      };
    });
  } finally { socket.close(); }
  console.log(`${base.origin}: health, bundle, polling, WebSocket CONNECT OK`);
} finally { clearTimeout(timeout); }
