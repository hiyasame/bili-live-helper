import type { DanmuMessage, PartitionOption, SavedUser, StreamInfo } from '../electron/types';

export type { DanmuMessage, PartitionOption, SavedUser, StreamInfo };

export interface AppState {
  user: SavedUser | null;
  config: {
    theme: 'system' | 'light' | 'dark';
    notifyDanmu: boolean;
    autoConnectDanmu: boolean;
  };
  live: {
    isLive: boolean;
    stream?: StreamInfo;
  };
  session: {
    currentAreaId: string | null;
    currentAreaNames: string[];
  };
  danmuRunning: boolean;
}

export interface IpcResult<T = unknown> {
  code: number;
  data?: T;
  msg?: string;
  qr?: string;
}
