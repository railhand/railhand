// `npm run demo`: starts the web page on port 8787 with sample data. Stop it with Ctrl+C.
import { NoneAuthProvider } from '../src/auth-none.ts';
import { WebBlockSchema } from '../src/config.ts';
import { WebNotifier } from '../src/notifier.ts';
import { WebUiServer } from '../src/web-ui.ts';
import { isOrchError } from '@railhand/core-api';
import { systemClock } from '@railhand/core-testkit';
import { DemoControl } from './demo-control.ts';

const logger = {
  debug: () => undefined,
  info: (message: string, fields?: Record<string, unknown>) => {
    console.log(message, JSON.stringify(fields ?? {}));
  },
  warn: (message: string) => {
    console.warn(message);
  },
  error: (message: string) => {
    console.error(message);
  },
};
const notifier = new WebNotifier(systemClock);
await notifier.notify({ kind: 'spec-review', storyKey: 'DEMO-1', title: 'Review the spec of DEMO-1', action: 'Open the spec and approve it', where: 'https://docs.yourcompany.example/DEMO-1', recipients: [] });
const ui = new WebUiServer({ web: WebBlockSchema.parse({ port: 8787 }), mode: 'local', clock: systemClock, logger, notifier, isOrchError });
const started = await ui.start(new DemoControl(), new NoneAuthProvider());
console.log(`The demo page runs at ${started.url} (Ctrl+C stops it)`);
process.once('SIGINT', () => {
  void ui.stop().then(() => process.exit(0));
});
