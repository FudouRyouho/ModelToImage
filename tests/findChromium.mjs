import { existsSync } from 'node:fs';

// CHROMIUM_PATH wins; otherwise the usual install paths are tried.
export function findChromium() {
  const override = process.env.CHROMIUM_PATH;
  const candidates = override
    ? [override]
    : [
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/usr/bin/google-chrome',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      ];
  const found = candidates.find((path) => existsSync(path));
  if (!found) {
    console.error(
      `Chromium not found. Tried: ${candidates.join(', ')}. Set CHROMIUM_PATH to a Chromium or Chrome executable.`,
    );
    process.exit(1);
  }
  return found;
}
