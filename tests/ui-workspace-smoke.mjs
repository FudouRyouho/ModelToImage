import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import JSZip from 'jszip';

const temp = await mkdtemp(join(tmpdir(), 'mti-ui-smoke-'));
let browser;
let server;
let socket;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
try {
  const zip = new JSZip();
  zip.file('triangle.obj', 'v 0 1 0\nv -1 -1 0\nv 1 -1 0\nf 1 2 3\n');
  const valid = join(temp, 'model.zip');
  const invalid = join(temp, 'invalid.zip');
  const textured = join(temp, 'textured.zip');
  const texturedZip = new JSZip();
  texturedZip.file(
    'model.obj',
    'mtllib material.mtl\nv 0 1 0\nv -1 -1 0\nv 1 -1 0\nvt 0.5 1\nvt 0 0\nvt 1 0\nusemtl painted\nf 1/1 2/2 3/3\n',
  );
  texturedZip.file(
    'material.mtl',
    'newmtl painted\nKd 1 1 1\nmap_Kd texture.png\n',
  );
  texturedZip.file(
    'texture.png',
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=',
      'base64',
    ),
  );
  await writeFile(
    textured,
    await texturedZip.generateAsync({ type: 'nodebuffer' }),
  );
  await writeFile(valid, await zip.generateAsync({ type: 'nodebuffer' }));
  await writeFile(invalid, 'not a zip');
  server = await createServer({
    configFile: false,
    cacheDir: join(temp, 'vite-cache'),
    plugins: [
      {
        name: 'smoke-fixture',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            if (req.url !== '/smoke-fixture') return next();
            res.setHeader('Content-Type', 'text/html');
            res.end(
              '<!doctype html><html><head></head><body><div id="fixture"></div></body></html>',
            );
          });
        },
        resolveId(id) {
          if (id === 'virtual:smoke-fixture') return '\0virtual:smoke-fixture';
        },
        load(id) {
          if (id === '\0virtual:smoke-fixture')
            return `import React from 'react'; import {createRoot} from 'react-dom/client'; import App from '/app/root.tsx'; export function mount(host) { const root = createRoot(host); root.render(React.createElement(App)); return root; }`;
        },
      },
    ],
    resolve: { tsconfigPaths: true },
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  });
  await server.listen();
  const address = server.httpServer.address();
  browser = spawn(
    '/usr/bin/chromium',
    [
      '--headless',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--enable-unsafe-swiftshader',
      '--remote-debugging-port=0',
      `--user-data-dir=${join(temp, 'profile')}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    try {
      port = Number(
        (
          await readFile(join(temp, 'profile/DevToolsActivePort'), 'utf8')
        ).split('\n')[0],
      );
    } catch {
      await delay(100);
    }
  }
  assert.ok(port, 'Chromium did not expose a debugging port');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  socket = new WebSocket(
    targets.find((target) => target.type === 'page').webSocketDebuggerUrl,
  );
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let id = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  };
  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const next = ++id;
      pending.set(next, { resolve, reject });
      socket.send(JSON.stringify({ id: next, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await cdp('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  const wait = async (expression, label, timeout = 30000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await evaluate(expression)) return;
      await delay(100);
    }
    throw new Error(
      `Timed out: ${label}; body: ${await evaluate('document.body.innerText')}`,
    );
  };
  const check = async (name, expression) => {
    assert.equal(await evaluate(expression), true, name);
    console.log(`PASS ${name}`);
  };
  const upload = async (path) => {
    const { root } = await cdp('DOM.getDocument');
    const { nodeId } = await cdp('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '#model-zip',
    });
    await cdp('DOM.setFileInputFiles', { nodeId, files: [path] });
  };
  await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp('Page.navigate', { url: `http://127.0.0.1:${address.port}/` });
  await wait("!!document.querySelector('#model-zip')", 'SPA load');
  await evaluate(
    `document.querySelectorAll('.mti-settings details').forEach(detail => detail.open = true)`,
  );
  await check(
    'settings controls have associated labels and named resets',
    `(() => {
    const settings = document.querySelector('.mti-settings');
    const inputs = [...settings.querySelectorAll('input[type=number], input[type=color], input[type=checkbox]')];
    const buttons = [...settings.querySelectorAll('.mti-legacy-button')];
    const select = settings.querySelector('[aria-haspopup=listbox]');
    return inputs.length > 5 && inputs.every(input => input.labels?.length && [...input.labels].some(label => label.textContent.trim())) && buttons.length > 5 && buttons.every(button => button.getAttribute('aria-label')?.startsWith('Reset ')) && select.getAttribute('aria-labelledby')?.split(' ').some(id => document.getElementById(id)?.textContent.trim() === 'Rotation Axis');
  })()`,
  );
  await check(
    'vector labels include group and axis',
    `(() => {
    const camera = [...document.querySelectorAll('.mti-settings details')].find(d => d.querySelector('summary').textContent.includes('Camera'));
    const inputs = [...camera.querySelectorAll('input[type=number]')].slice(1, 4);
    return inputs.every((input, i) => [...input.labels].some(label => label.textContent.trim() === 'Position ' + 'XYZ'[i]));
  })()`,
  );
  await evaluate(
    `(() => { const input = document.querySelector('.mti-settings input[type=number]'); window.originalSetting = input.value; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '80'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
  );
  await check(
    'number input updates',
    `document.querySelector('.mti-settings input[type=number]').value === '80'`,
  );
  await evaluate(
    `document.querySelector('.mti-settings input[type=number] + button').click()`,
  );
  await check(
    'number reset restores value',
    `document.querySelector('.mti-settings input[type=number]').value === window.originalSetting`,
  );
  await wait(
    `!!document.querySelector('[role=alert] button[aria-label="Cerrar"]')`,
    'reset notification',
  );
  await evaluate(
    `document.querySelector('[role=alert] button[aria-label="Cerrar"]').click()`,
  );
  await wait(
    `!document.querySelector('[role=alert]')`,
    'reset notification dismissed',
  );
  await evaluate(
    `(() => { const input = document.querySelectorAll('.mti-settings details')[0].querySelectorAll('input[type=number]')[1]; window.vectorOriginal = input.value; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '12'); input.dispatchEvent(new Event('input', {bubbles:true})); })()`,
  );
  await check(
    'vector input updates',
    `document.querySelectorAll('.mti-settings details')[0].querySelectorAll('input[type=number]')[1].value === '12'`,
  );
  await evaluate(
    `document.querySelectorAll('.mti-settings details')[0].querySelectorAll('input[type=number]')[1].nextElementSibling.click()`,
  );
  await check(
    'vector axis reset restores value',
    `document.querySelectorAll('.mti-settings details')[0].querySelectorAll('input[type=number]')[1].value === window.vectorOriginal`,
  );
  await evaluate(
    `(() => { const input = document.querySelector('.mti-settings input[type=color]'); window.colorOriginal = input.value; const next = input.value === '#123456' ? '#654321' : '#123456'; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, next); input.dispatchEvent(new Event('input', {bubbles:true})); input.dispatchEvent(new Event('change', {bubbles:true})); })()`,
  );
  await check(
    'color input updates',
    `document.querySelector('.mti-settings input[type=color]').value !== window.colorOriginal`,
  );
  await evaluate(
    `document.querySelector('.mti-settings input[type=color] + button').click()`,
  );
  await check(
    'color reset restores value',
    `document.querySelector('.mti-settings input[type=color]').value === window.colorOriginal`,
  );
  await wait(
    `!!document.querySelector('[role=alert] button[aria-label="Cerrar"]')`,
    'color reset notification',
  );
  await evaluate(
    `document.querySelector('[role=alert] button[aria-label="Cerrar"]').click()`,
  );
  await wait(
    `!document.querySelector('[role=alert]')`,
    'color reset notification dismissed',
  );
  await evaluate(
    `window.checkedBefore = document.querySelector('#animation-auto-rotate').checked; document.querySelector('label[for="animation-auto-rotate"]').click()`,
  );
  await check(
    'checkbox label toggles setting',
    `document.querySelector('#animation-auto-rotate').checked !== window.checkedBefore`,
  );
  await evaluate(
    `document.querySelector('label[for="animation-auto-rotate"]').click()`,
  );
  for (const scheme of ['light', 'dark', 'forced']) {
    await cdp('Emulation.setEmulatedMedia', {
      features: [
        {
          name: scheme === 'forced' ? 'forced-colors' : 'prefers-color-scheme',
          value: scheme === 'forced' ? 'active' : scheme,
        },
      ],
    });
    await evaluate(
      `document.querySelector('.mti-settings [aria-haspopup=listbox]').click()`,
    );
    await wait(
      `!!document.querySelector('[role=listbox] [role=option]')`,
      `${scheme} popup`,
    );
    await check(
      `${scheme} popup options visible`,
      `(() => { const list = document.querySelector('[role=listbox]'); const option = list.querySelector('[role=option]'); const a = getComputedStyle(list), b = getComputedStyle(option); return !!list.getClientRects().length && b.color !== a.backgroundColor && a.borderTopStyle !== 'none'; })()`,
    );
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
    });
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Escape',
      code: 'Escape',
    });
    await wait(`!document.querySelector('[role=listbox]')`, 'popup closed');
  }
  await evaluate(
    `document.querySelector('.mti-settings [aria-haspopup=listbox]').focus()`,
  );
  for (const key of ['ArrowDown', 'End', 'Enter']) {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key });
  }
  await check(
    'keyboard selects rotation axis',
    `document.querySelector('.mti-settings [aria-haspopup=listbox]').textContent.trim() === 'z'`,
  );
  for (const scheme of ['light', 'dark']) {
    await cdp('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: scheme }],
    });
    await evaluate(
      `document.querySelectorAll('.mti-settings details').forEach(detail => detail.open = true)`,
    );
    await check(
      `${scheme} settings controls have visible contrast`,
      `(() => {
      const fields = [...document.querySelectorAll('.mti-settings input[type=number]')];
      const button = document.querySelector('.mti-settings input[type=number] + button');
      const select = document.querySelector('.mti-settings [aria-haspopup=listbox]');
      const pixel = color => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const ctx = canvas.getContext('2d'); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); };
      const contrast = (a, b) => { const lum = c => pixel(c).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0); const x = lum(a), y = lum(b); return (Math.max(x,y) + .05) / (Math.min(x,y) + .05); };
      return fields.length > 3 && button && select && [...fields, button, select].every(el => { const s = getComputedStyle(el); return el.getClientRects().length && contrast(s.color, s.backgroundColor) >= 4.5; });
    })()`,
    );
  }
  await cdp('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  await check(
    'forced colors selected segment and fields remain visible',
    `(() => {
    const selected = document.querySelector('.mti-segmented [aria-pressed=true]');
    const field = document.querySelector('.mti-settings input[type=number]');
    const a = getComputedStyle(selected), b = getComputedStyle(field);
    return a.color !== a.backgroundColor && b.color !== b.backgroundColor && b.borderTopStyle !== 'none' && b.borderTopColor !== b.backgroundColor;
  })()`,
  );
  await cdp('Emulation.setEmulatedMedia', { features: [] });
  await check(
    'empty state',
    "document.body.innerText.includes('Preview your OBJ') && document.querySelector('.mti-segmented button:last-child').disabled && document.querySelector('.mti-button--primary').disabled",
  );
  await check(
    'wide no horizontal overflow',
    'document.documentElement.scrollWidth <= innerWidth',
  );
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await delay(300);
  await check(
    'narrow no horizontal overflow',
    'document.documentElement.scrollWidth <= innerWidth',
  );
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await evaluate(
    `document.querySelectorAll('.mti-settings details').forEach(detail => detail.open = false)`,
  );
  await upload(invalid);
  await wait("!!document.querySelector('[role=alert]')", 'invalid ZIP error');
  await check(
    'invalid ZIP rejected without results',
    "!!document.querySelector('[role=alert]') && !document.querySelector('.mti-results') && document.querySelector('.mti-button--primary').disabled",
  );
  await upload(valid);
  await wait(
    "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
    'preview ready',
  );
  await check(
    'valid OBJ preview without GIF generation',
    "!!document.querySelector('canvas[aria-label=\"Interactive model preview\"]') && document.querySelector('.mti-segmented button:last-child').disabled && !document.querySelector('.mti-results') && !document.querySelector('[role=alert]')",
  );
  const checkCanvasSize = async (label) => {
    const sizes = await evaluate(`(() => {
      const canvas = document.querySelector('canvas[aria-label="Interactive model preview"]');
      const stage = document.querySelector('.mti-stage');
      const c = canvas.getBoundingClientRect(), s = stage.getBoundingClientRect();
      return { width: c.width, height: c.height, stageWidth: s.width, stageHeight: s.height, bufferWidth: canvas.width, bufferHeight: canvas.height, overflow: document.documentElement.scrollWidth > innerWidth };
    })()`);
    assert.ok(
      Math.abs(sizes.width - sizes.stageWidth) <= 1 &&
        Math.abs(sizes.height - sizes.stageHeight) <= 1 &&
        sizes.bufferWidth === Math.round(sizes.width) &&
        sizes.bufferHeight === Math.round(sizes.height) &&
        !sizes.overflow,
      `${label}: ${JSON.stringify(sizes)}`,
    );
    console.log(`PASS ${label}: ${JSON.stringify(sizes)}`);
  };
  await checkCanvasSize('desktop preview fills stage');
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await delay(300);
  await checkCanvasSize('narrow preview fills stage after resize');
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await delay(300);
  await checkCanvasSize('desktop preview fills stage after resize');
  await evaluate(
    'document.querySelector(\'canvas[aria-label="Interactive model preview"]\').focus()',
  );
  const canvasImage = () =>
    evaluate(
      `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.querySelector('canvas[aria-label="Interactive model preview"]').toDataURL()))))`,
    );
  const press = async (key) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key });
  };
  const beforeWheel = await canvasImage();
  const point = await evaluate(
    `(() => { const r = document.querySelector('canvas[aria-label="Interactive model preview"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
  );
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await cdp('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    ...point,
    deltaX: 0,
    deltaY: -120,
  });
  await delay(200);
  const afterWheel = await canvasImage();
  assert.notEqual(
    afterWheel,
    beforeWheel,
    'wheel zoom changes rendered pixels on fresh preview',
  );
  console.log('PASS wheel zoom changes rendered pixels on fresh preview');
  const beforeOrbit = await canvasImage();
  await press('ArrowLeft');
  const afterOrbit = await canvasImage();
  assert.notEqual(afterOrbit, beforeOrbit, 'orbit changes rendered pixels');
  console.log('PASS keyboard orbit changes rendered pixels');
  await press('+');
  const afterZoom = await canvasImage();
  assert.notEqual(afterZoom, afterOrbit, 'zoom changes rendered pixels');
  console.log('PASS keyboard zoom changes rendered pixels');
  await evaluate("document.querySelector('.mti-button--primary').click()");
  await wait(
    "document.querySelector('[role=status]') && document.querySelector('#model-zip').disabled",
    'processing lock',
  );
  await check(
    'processing lock and GIF unavailable',
    "document.querySelector('#model-zip').disabled && document.querySelector('.mti-segmented button:last-child').disabled && document.querySelector('fieldset').disabled",
  );
  await wait(
    "!!(document.querySelector('.mti-results') || document.querySelector('[role=alert]'))",
    'generation completion',
    120000,
  );
  await check(
    'completed PNG and GIF downloads',
    "!!document.querySelector('a[download$=\".png\"]') && !!document.querySelector('a[download$=\".gif\"]') && !document.querySelector('.mti-segmented button:last-child').disabled",
  );
  await check(
    'PNG and GIF retain configured output dimensions',
    `(async () => {
      const png = document.querySelector('a[download$=".png"]').href;
      const gif = document.querySelector('a[download$=".gif"]').href;
      const image = new Image();
      image.src = png;
      await image.decode();
      const bytes = new DataView(await (await fetch(gif)).arrayBuffer());
      return image.naturalWidth === 512 && image.naturalHeight === 512 && bytes.getUint16(6, true) === 512 && bytes.getUint16(8, true) === 512;
    })()`,
  );
  await evaluate(
    "document.querySelector('.mti-segmented button:last-child').click()",
  );
  await check(
    'GIF viewport',
    "!!document.querySelector('img.mti-gif') && document.querySelector('.mti-segmented button:last-child').getAttribute('aria-pressed') === 'true'",
  );
  await upload(valid);
  await wait(
    "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
    'replacement ready',
  );
  await check(
    'replacement resets results and mode',
    "!document.querySelector('.mti-results') && !document.querySelector('.mti-gif') && document.querySelector('.mti-segmented button:first-child').getAttribute('aria-pressed') === 'true'",
  );
  // Use a separate document with no pre-existing React root. The real App is
  // mounted once here and explicitly unmounted for lifecycle assertions.
  const mountFixture = async () => {
    await cdp('Page.navigate', {
      url: `http://127.0.0.1:${address.port}/smoke-fixture`,
    });
    await wait("!!document.querySelector('#fixture')", 'fixture page');
    await evaluate(`(async () => {
    const {mount} = await import('/@id/virtual:smoke-fixture');
    window.fixtureRoot = mount(document.querySelector('#fixture'));
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    const fetchReal = window.fetch.bind(window);
    window.trace = {created: [], revoked: [], pending: [], hold: false, images: [], previewDisposed: false};
    window.fetchReal = fetchReal;
    const imageSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      ...imageSrc,
      set(url) {
        this.addEventListener('load', () => window.trace.images.push({url, loaded: true}), {once: true});
        this.addEventListener('error', () => window.trace.images.push({url, loaded: false}), {once: true});
        imageSrc.set.call(this, url);
      }
    });
    URL.createObjectURL = blob => { const url = create(blob); window.trace.created.push({url, type: blob.type}); return url; };
    URL.revokeObjectURL = url => { window.trace.revoked.push(url); revoke(url); };
    window.fetch = async (...args) => {
      const response = await fetchReal(...args);
      if (window.trace.hold && (args[0] instanceof Request ? args[0].url : String(args[0])).startsWith('blob:')) {
        await new Promise(resolve => window.trace.pending.push(resolve));
      }
      return response;
    };
  })()`);
    await wait("!!document.querySelector('#model-zip')", 'isolated fixture');
  };
  await mountFixture();
  await evaluate('window.trace.hold = true');
  await upload(valid);
  await wait('window.trace.pending.length === 1', 'preview load held');
  const firstUrl = await evaluate('window.trace.created[0].url');
  await upload(valid);
  await wait('window.trace.pending.length === 2', 'replacement preview held');
  assert.equal(
    await evaluate(
      `window.trace.revoked.includes(${JSON.stringify(firstUrl)})`,
    ),
    false,
    'replacement retains loading preview URL',
  );
  await evaluate('window.trace.pending.shift()()');
  await wait(
    `window.trace.revoked.includes(${JSON.stringify(firstUrl)})`,
    'old preview URL revoked after load',
  );
  await check(
    'replacement suppresses stale preview',
    "!document.querySelector('.mti-results') && !document.querySelector('[role=alert]') && !document.querySelector('.mti-view-head .mti-tag').textContent.includes('ready')",
  );
  await evaluate('window.trace.hold = false; window.trace.pending.shift()()');
  await wait(
    "document.querySelector('.mti-view-head .mti-tag')?.textContent.includes('ready')",
    'replacement preview ready',
  );
  await evaluate(
    'window.trace.hold = true; document.querySelector(".mti-button--primary").click()',
  );
  await wait(
    'window.trace.pending.length === 1 && document.querySelector("#model-zip").disabled',
    'render load held',
  );
  const packageUrl = await evaluate('window.trace.created.at(-1).url');
  await evaluate('window.fixtureRoot.unmount()');
  assert.equal(
    await evaluate(
      `window.trace.revoked.includes(${JSON.stringify(packageUrl)})`,
    ),
    false,
    'unmount retains active render URL',
  );
  await evaluate('window.trace.hold = false; window.trace.pending.shift()()');
  await wait(
    `window.trace.revoked.includes(${JSON.stringify(packageUrl)})`,
    'render settlement and package revocation',
    120000,
  );
  await check(
    'active unmount suppresses stale outputs',
    "!document.querySelector('.mti-results') && !document.querySelector('[download]') && !window.trace.created.some(entry => entry.type === 'image/gif' || entry.type === 'image/png')",
  );
  console.log(
    'PASS replacement and unmount retain package URLs until consumers settle',
  );

  // Hold the preview's OBJ while starting a separate render load. Three's
  // loader deduplicates concurrent requests for the same URL, so the render
  // is held on its MTL while the preview is held on its OBJ.
  await mountFixture();
  await evaluate('window.trace.hold = true');
  await upload(textured);
  await wait(
    'window.trace.pending.length === 1 && window.trace.created.length === 3',
    'textured preview MTL held',
  );
  await evaluate('window.trace.pending.shift()()');
  await wait(
    'window.trace.pending.length === 1 && window.trace.images.some(image => image.loaded)',
    'textured preview OBJ held and texture loaded',
  );
  await check(
    'texture loaded from package URL',
    "window.trace.images.some(image => image.loaded && window.trace.created.some(entry => entry.type === 'image/png' && entry.url === image.url))",
  );
  await evaluate(
    `document.querySelector('canvas[aria-label="Interactive model preview"]').addEventListener('webglcontextlost', () => window.trace.previewDisposed = true, {once:true}); document.querySelector('.mti-button--primary').click()`,
  );
  await wait(
    'window.trace.pending.length === 2 && document.querySelector("#model-zip").disabled',
    'preview and render held concurrently',
  );
  await evaluate('window.fixtureRoot.unmount()');
  const allUrlsUsable = `Promise.all(window.trace.created.map(async entry => { try { return (await window.fetchReal(entry.url)).ok; } catch { return false; } })).then(values => values.length === 3 && values.every(Boolean) && window.trace.revoked.length === 0)`;
  await check(
    'all package URLs usable with both consumers unsettled',
    allUrlsUsable,
  );
  await evaluate('window.trace.pending.shift()()');
  await wait(
    'window.trace.previewDisposed',
    'preview disposal after its load settles',
  );
  await check(
    'all package URLs usable after preview settles while render is held',
    allUrlsUsable,
  );
  await evaluate('window.trace.hold = false; window.trace.pending.shift()()');
  await wait(
    'window.trace.created.every(entry => window.trace.revoked.includes(entry.url))',
    'all textured package URLs revoked after render settles',
    120000,
  );
  await check(
    'textured unmount suppresses stale output',
    "!document.querySelector('.mti-results') && !document.querySelector('[download]') && window.trace.created.length === 3 && window.trace.revoked.length === 3",
  );
  await check(
    'revoked textured package URLs are no longer usable',
    `Promise.all(window.trace.created.map(async entry => { try { await window.fetchReal(entry.url); return false; } catch { return true; } })).then(values => values.every(Boolean))`,
  );
} finally {
  socket?.close();
  if (browser) {
    browser.kill('SIGTERM');
    await new Promise((resolve) => {
      if (browser.exitCode !== null) resolve();
      else browser.once('exit', resolve);
    });
  }
  await server?.close();
  await rm(temp, { recursive: true, force: true });
}
