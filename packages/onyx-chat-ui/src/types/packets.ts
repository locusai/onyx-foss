export enum PacketType {
  MESSAGE_START = "message_start",
  MESSAGE_DELTA = "message_delta",
  MESSAGE_END = "message_end",
  STOP = "stop",
  ERROR = "error",
}

export enum StopReason {
  FINISHED = "finished",
  USER_CANCELLED = "user_cancelled",
}

export interface BasePacket {
  type: string;
  [key: string]: unknown;
}

export interface MessageStartPacket extends BasePacket {
  type: PacketType.MESSAGE_START;
  id?: string;
  content?: string;
}

export interface MessageDeltaPacket extends BasePacket {
  type: PacketType.MESSAGE_DELTA;
  content: string;
}

export interface MessageEndPacket extends BasePacket {
  type: PacketType.MESSAGE_END;
}

export interface StopPacket extends BasePacket {
  type: PacketType.STOP;
  stop_reason?: StopReason;
}

export interface ErrorPacket extends BasePacket {
  type: PacketType.ERROR;
  message?: string;
}

export type Packet =
  | MessageStartPacket
  | MessageDeltaPacket
  | MessageEndPacket
  | StopPacket
  | ErrorPacket
  | BasePacket;
