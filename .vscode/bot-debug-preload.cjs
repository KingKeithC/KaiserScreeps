'use strict';

const childProcess = require('node:child_process');
const path = require('node:path');

const inspectorPort = Number(process.env.KAISER_BOT_INSPECTOR_PORT || 9230);
const runnerProcess = process.env.KAISER_BOT_INSPECTOR === '1' && /(?:^|[\\/])runner\.js$/.test(process.argv[1] || '');

if (runnerProcess) {
  const http = require('node:http');
  const WebSocket = require('ws');
  const common = require('@screeps/common');

  const targetId = 'kaiserscreeps-bot';
  const webSocketPath = `/devtools/page/${targetId}`;

  driver.config.enableInspector = true;
  const originalLoad = common.configManager.load;
  common.configManager.load = function (...args) {
    const result = originalLoad.apply(this, args);
    driver.config.enableInspector = true;
    return result;
  };

  const target = () => ({
    description: 'KaiserScreeps bot isolate',
    devtoolsFrontendUrl: `devtools://devtools/bundled/inspector.html?ws=127.0.0.1:${inspectorPort}${webSocketPath}`,
    id: targetId,
    title: 'KaiserScreeps bot',
    type: 'node',
    url: 'file:///dist/main.js',
    webSocketDebuggerUrl: `ws://127.0.0.1:${inspectorPort}${webSocketPath}`,
  });

  const server = http.createServer((request, response) => {
    if (request.url === '/json/version') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ Browser: 'KaiserScreeps', 'Protocol-Version': '1.3' }));
      return;
    }

    if (request.url === '/json' || request.url === '/json/list' || request.url === '/json/') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify([target()]));
      return;
    }

    response.writeHead(404).end();
  });
  const webSockets = new WebSocket.Server({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    if (request.url !== webSocketPath) {
      socket.destroy();
      return;
    }
    webSockets.handleUpgrade(request, socket, head, client => webSockets.emit('connection', client));
  });

  webSockets.on('connection', async client => {
    const pendingMessages = [];
    let session;
    client.on('message', message => {
      const protocolMessage = message.toString();
      if (!session) {
        pendingMessages.push(protocolMessage);
        return;
      }

      try {
        session.dispatchProtocolMessage(protocolMessage);
      } catch {
        client.close();
      }
    });

    if (client.readyState !== WebSocket.OPEN) return;

    session = isolate.createInspectorSession();
    const send = message => {
      if (client.readyState === WebSocket.OPEN) client.send(message);
    };
    session.onResponse = (_callId, message) => send(message);
    session.onNotification = send;
    client.on('close', () => session.dispose());
    client.on('error', () => session.dispose());

    for (const message of pendingMessages) session.dispatchProtocolMessage(message);
  });

  server.listen(inspectorPort, '127.0.0.1', () => {
    console.log(`[bot-debug] Isolate inspector listening on 127.0.0.1:${inspectorPort}`);
  });
} else {
  const originalFork = childProcess.fork;

  childProcess.fork = function (modulePath, args, options) {
    if (path.basename(modulePath) !== 'runner.js') return originalFork.call(this, modulePath, args, options);

    const execArgv = [...(options?.execArgv ?? process.execArgv)];
    const preloadArg = `--require=${__filename}`;
    if (!execArgv.includes(preloadArg)) execArgv.push(preloadArg);

    return originalFork.call(this, modulePath, args, {
      ...options,
      env: { ...process.env, ...options?.env, KAISER_BOT_INSPECTOR: '1' },
      execArgv,
    });
  };
}
