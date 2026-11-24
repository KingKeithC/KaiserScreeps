'use strict';

const childProcess = require('node:child_process');
const path = require('node:path');

const inspectorPort = Number(process.env.KAISER_BOT_INSPECTOR_PORT || 9230);
const runnerProcess = process.env.KAISER_BOT_INSPECTOR === '1' && /(?:^|[\\/])runner\.js$/.test(process.argv[1] || '');

if (runnerProcess) {
  const fs = require('node:fs');
  const http = require('node:http');
  const Module = require('node:module');
  const WebSocket = require('ws');
  const common = require('@screeps/common');

  const rawVmTimeout = process.env.KAISER_DEBUG_VM_TIMEOUT_MS;
  const debugVmTimeoutMs =
    rawVmTimeout === undefined ? undefined : rawVmTimeout === 'unlimited' ? 0 : Number(rawVmTimeout);
  if (debugVmTimeoutMs !== undefined && (!Number.isFinite(debugVmTimeoutMs) || debugVmTimeoutMs < 0))
    throw new Error('KAISER_DEBUG_VM_TIMEOUT_MS must be a non-negative number or "unlimited"');
  global.__kaiserDebugVmTimeoutMs = debugVmTimeoutMs;

  const waitForDebugger = process.env.KAISER_WAIT_FOR_BOT_DEBUGGER === '1';
  let resolveDebuggerAttached;
  const debuggerAttached = waitForDebugger
    ? new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Timed out waiting for the bot isolate debugger')), 60000);
        timeout.unref();
        resolveDebuggerAttached = () => {
          clearTimeout(timeout);
          resolve();
        };
      })
    : Promise.resolve();
  let activeIsolate;
  let notifyIsolateReady;
  const isolateReady = new Promise(resolve => {
    notifyIsolateReady = resolve;
  });
  const targetId = 'kaiserscreeps-bot';
  const webSocketPath = `/devtools/page/${targetId}`;
  const driverPath = path.dirname(require.resolve('@screeps/driver'));
  const userVmPath = path.join(driverPath, 'runtime/user-vm.js');
  const runtimeMakePath = path.join(driverPath, 'runtime/make.js');
  const originalJsLoader = Module._extensions['.js'];
  const botBundlePath = path.resolve(process.cwd(), 'dist/main.js');

  global.__kaiserSetBotIsolate = isolate => {
    activeIsolate = isolate;
    notifyIsolateReady(isolate);
  };
  global.__kaiserWaitForBotDebugger = () => debuggerAttached;

  global.__kaiserDebugRuntimeBundle = code => {
    const withBundleFilename = code.replace(
      'var options = {filename: module.name};',
      `var options = {filename: module.name === 'main' ? ${JSON.stringify(botBundlePath)} : module.name};`,
    );
    const withAlignedWrapper = withBundleFilename.replace(
      `var code = '(function __module(module,exports){ ' + module.code + "\\n})(__module, __module.exports)";`,
      `var code = '(function __module(module,exports){\\n' + module.code + "\\n})(__module, __module.exports)";`,
    );

    if (withBundleFilename === code || withAlignedWrapper === withBundleFilename)
      throw new Error('Could not align the bot bundle with its source map');
    return withAlignedWrapper;
  };

  Module._extensions['.js'] = function (module, filename) {
    if (filename !== userVmPath && filename !== runtimeMakePath) return originalJsLoader(module, filename);

    let source = fs.readFileSync(filename, 'utf8');
    if (filename === runtimeMakePath) {
      source = source.replace(
        'timeout = setTimeout(() => {',
        'if (global.__kaiserDebugVmTimeoutMs !== 0) timeout = setTimeout(() => {',
      );
      source = source.replace(
        '}, Math.max(5000, config.engine.mainLoopResetInterval));',
        '}, global.__kaiserDebugVmTimeoutMs > 0 ? global.__kaiserDebugVmTimeoutMs : Math.max(5000, config.engine.mainLoopResetInterval));',
      );
      if (
        !source.includes('if (global.__kaiserDebugVmTimeoutMs !== 0) timeout = setTimeout(() => {') ||
        !source.includes('global.__kaiserDebugVmTimeoutMs > 0 ? global.__kaiserDebugVmTimeoutMs')
      )
        throw new Error('Could not install the debug VM timeout override in @screeps/driver');

      return module._compile(source, filename);
    }

    source = source.replace(
      "snapshot = new ivm.ExternalCopy(fs.readFileSync(require.resolve('../../build/runtime.snapshot.bin')).buffer);",
      'snapshot = undefined;',
    );
    source = source.replace(
      'let isolate = new ivm.Isolate({inspector, snapshot, memoryLimit: 256 + staticTerrainDataSize/1024/1024});',
      'let isolate = new ivm.Isolate({inspector: true, snapshot, memoryLimit: 256 + staticTerrainDataSize/1024/1024});\n        global.__kaiserSetBotIsolate(isolate);',
    );
    if (waitForDebugger)
      source = source.replace(
        'vm.promise = async function() {',
        'vm.promise = async function() {\n            await global.__kaiserWaitForBotDebugger();',
      );
    source = source.replace(
      "fs.readFileSync(require.resolve('../../build/runtime.bundle.js'), 'utf8')",
      "global.__kaiserDebugRuntimeBundle(fs.readFileSync(require.resolve('../../build/runtime.bundle.js'), 'utf8'))",
    );
    if (
      !source.includes('global.__kaiserSetBotIsolate(isolate)') ||
      !source.includes('snapshot = undefined;') ||
      (waitForDebugger && !source.includes('await global.__kaiserWaitForBotDebugger();'))
    )
      throw new Error('Could not install the bot VM inspector hook in @screeps/driver');

    module._compile(source, filename);
  };

  const driver = require('@screeps/driver');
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
    const dispatchProtocolMessage = protocolMessage => {
      session.dispatchProtocolMessage(protocolMessage);
      if (waitForDebugger && JSON.parse(protocolMessage).method === 'Debugger.enable') {
        console.log('[bot-debug] Debugger attached; starting bot isolate');
        resolveDebuggerAttached();
      }
    };
    client.on('message', message => {
      const protocolMessage = message.toString();
      if (!session) {
        pendingMessages.push(protocolMessage);
        return;
      }

      try {
        dispatchProtocolMessage(protocolMessage);
      } catch {
        client.close();
      }
    });

    if (client.readyState !== WebSocket.OPEN) return;

    const isolate = activeIsolate || (await isolateReady);
    if (client.readyState !== WebSocket.OPEN) return;

    session = isolate.createInspectorSession();
    const send = message => {
      if (client.readyState === WebSocket.OPEN) client.send(message);
    };
    session.onResponse = (_callId, message) => send(message);
    session.onNotification = send;
    client.on('close', () => session.dispose());
    client.on('error', () => session.dispose());

    for (const message of pendingMessages) dispatchProtocolMessage(message);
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
