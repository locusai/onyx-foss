import { Packet } from "./packets";

export interface AdapterMessage {
  id: string;
  role: "user" | "assistant" | "system" | "error";
  content: string;
  packets?: Packet[];
  metadata?: Record<string, unknown>;
}

export interface ChatSessionInfo {
  id: string;
  name?: string;
}

export interface StreamMessageInput {
  sessionId?: string;
  message: string;
  history: AdapterMessage[];
}

export interface ChatAdapter {
  getSession?: () => Promise<ChatSessionInfo | null>;
  getHistory: (sessionId?: string) => Promise<AdapterMessage[]>;
  streamMessage: (input: StreamMessageInput) => AsyncGenerator<Packet>;
  abortStream?: () => Promise<void> | void;
}
