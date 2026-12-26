import { suite } from './suite.js';

// The WebKit that Playwright builds for Windows has no sound, unlike any Safari.
if (process.platform !== 'win32') suite('webkit');
