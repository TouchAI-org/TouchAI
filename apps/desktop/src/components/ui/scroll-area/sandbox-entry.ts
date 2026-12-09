import { installScrollbars } from './activity';

const dispose = installScrollbars(document);
window.addEventListener('pagehide', dispose, { once: true });
