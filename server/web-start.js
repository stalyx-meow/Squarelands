import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';

export function startupOptions() {
  const { values } = parseArgs({ options: { open: { type: 'boolean' } } });
  function portNumber(name, fallback) {
    const value = process.env[name] || String(fallback);
    if (!/^\d+$/.test(value) || Number(value) > 65535) {
      throw new Error(`${name} 必须为 0–65535 的整数，当前值为 ${value}`);
    }
    return Number(value);
  }
  const port = portNumber('PORT', 3210);
  return { open: values.open, port, tcpPort: portNumber('TCP_PORT', port === 0 ? 0 : port + 1) };
}

export function localUrl(protocol, { address, port }) {
  const host = address === '0.0.0.0' ? '127.0.0.1' : address === '::' ? '::1' : address;
  return `${protocol}://${host.includes(':') ? `[${host}]` : host}:${port}`;
}

export function openBrowser(url) {
  const manual = () => console.warn(`无法自动打开浏览器，请手动访问 ${url}`);
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    return manual();
  }
  const [command, ...args] = process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url]
    : process.platform === 'darwin' ? ['open', url] : ['xdg-open', url];
  try {
    const child = spawn(command, args, { stdio: 'ignore', windowsHide: true });
    child.once('error', manual);
    child.once('exit', code => { if (code !== 0) manual(); });
    child.unref();
  } catch {
    manual();
  }
}
