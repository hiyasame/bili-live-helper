/// <reference types="vite/client" />

import type { BiliLiveApi } from '../electron/preload';

declare global {
  interface Window {
    biliLive: BiliLiveApi;
  }
}
