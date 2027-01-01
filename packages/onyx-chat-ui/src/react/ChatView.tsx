import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChatAdapter, AdapterMessage } from "../types/adapter";
import { Packet, PacketType, StopReason } from "../types/packets";

export interface ChatViewProps {
  adapter: ChatAdapter;
  className?: string;
  sessionId?: string;
  title?: string;
  placeholder?: string;
  submitLabel?: string;
}

function nextId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function applyPacket(content: string, packet: Packet): string {
  if (packet.type === PacketType.MESSAGE_START) {
    return typeof packet.content === "string" ? packet.content : content;
  }
  if (packet.type === PacketType.MESSAGE_DELTA) {
    return `${content}${typeof packet.content === "string" ? packet.content : ""}`;
  }
  return content;
}

export function ChatView({
  adapter,
  className,
  sessionId,
  title = "Onyx Chat",
  placeholder = "Ask something...",
  submitLabel = "Send",
}: ChatViewProps) {
  const [messages, setMessages] = useState<AdapterMessage[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const historyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadHistory() {
      setIsLoadingHistory(true);
      try {
        const history = await adapter.getHistory(sessionId);
        if (!cancelled) {
          setMessages(history);
        }
      } catch (error) {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : "Failed to load history";
          setMessages([{ id: nextId("error"), role: "error", content: message }]);
        }
      } finally {
        if (!cancelled) {
          setIsLoadingHistory(false);
        }
      }
    }

    void loadHistory();

    return () => {
      cancelled = true;
    };
  }, [adapter, sessionId]);

  useEffect(() => {
    historyRef.current?.scrollTo({ top: historyRef.current.scrollHeight });
  }, [messages, isStreaming]);

  const canSend = useMemo(
    () => inputValue.trim().length > 0 && !isStreaming,
    [inputValue, isStreaming]
  );

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed || isStreaming) {
      return;
    }

    const userMessage: AdapterMessage = {
      id: nextId("user"),
      role: "user",
      content: trimmed,
    };

    const assistantMessageId = nextId("assistant");
    setInputValue("");
    setIsStreaming(true);

    setMessages((current) => [
      ...current,
      userMessage,
      {
        id: assistantMessageId,
        role: "assistant",
        content: "",
        packets: [],
      },
    ]);

    try {
      const stream = adapter.streamMessage({
        sessionId,
        message: trimmed,
        history: [...messages, userMessage],
      });

      for await (const packet of stream) {
        setMessages((current) =>
          current.map((message) => {
            if (message.id !== assistantMessageId) {
              return message;
            }

            const nextContent = applyPacket(message.content, packet);
            const nextPackets = [...(message.packets || []), packet];

            if (packet.type === PacketType.ERROR) {
              return {
                ...message,
                role: "error",
                content:
                  typeof packet.message === "string" && packet.message.length > 0
                    ? packet.message
                    : "An error occurred while streaming.",
                packets: nextPackets,
              };
            }

            return {
              ...message,
              content: nextContent,
              packets: nextPackets,
            };
          })
        );

        if (
          packet.type === PacketType.STOP &&
          (packet.stop_reason === StopReason.FINISHED ||
            packet.stop_reason === StopReason.USER_CANCELLED)
        ) {
          setIsStreaming(false);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      setMessages((current) =>
        current.map((entry) =>
          entry.id === assistantMessageId
            ? {
                ...entry,
                role: "error",
                content: message,
              }
            : entry
        )
      );
    } finally {
      setIsStreaming(false);
    }
  }

  return (
    <div className={`onyx-chat-shell ${className || ""}`.trim()}>
      <div className="onyx-chat-header">{title}</div>
      <div ref={historyRef} className="onyx-chat-history">
        {isLoadingHistory ? <div className="onyx-chat-muted">Loading chat...</div> : null}

        {messages.map((message) => {
          const bubbleClass =
            message.role === "user"
              ? "onyx-chat-bubble-user"
              : message.role === "error"
                ? "onyx-chat-bubble-error"
                : "onyx-chat-bubble-assistant";

          return (
            <div key={message.id} className={`onyx-chat-bubble ${bubbleClass}`.trim()}>
              {message.content || (message.role === "assistant" && isStreaming ? "..." : "")}
            </div>
          );
        })}
      </div>

      <form className="onyx-chat-form" onSubmit={onSubmit}>
        <textarea
          className="onyx-chat-textarea"
          value={inputValue}
          onChange={(event) => setInputValue(event.target.value)}
          placeholder={placeholder}
          disabled={isStreaming}
        />
        <div className="onyx-chat-actions">
          <button className="onyx-chat-button" type="submit" disabled={!canSend}>
            {submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
