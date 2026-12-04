export interface ChannelInfo {
  id: string;
  name: string;
  icon?: string;
}

export interface ProgrammeIndexEntry {
  title: string;
  channels: number[];
  dates: number[];
  channelDates?: Record<number, number[]>;
}

export interface EpgIndex {
  generatedAt: string;
  dates: string[];
  channels: ChannelInfo[];
  programmes: ProgrammeIndexEntry[];
}

export interface BroadcastRecord {
  p: number;
  c: number;
  start: string;
  stop: string;
  subTitle?: string;
  desc?: string;
  episode?: string;
  icon?: string;
}
