import React from "react";
import { createRoot, Root } from "react-dom/client";
import { ChatView } from "../react/ChatView";
import { ChatAdapter } from "../types/adapter";
import { ONYX_CHAT_CSS } from "../styles/onyxChatCss";

export interface OnyxChatElementOptions {
  tagName?: string;
}

export class OnyxChatElement extends HTMLElement {
  static get observedAttributes() {
    return ["session-id", "title", "placeholder", "submit-label"];
  }

  private root: Root | null = null;
  private mountNode: HTMLDivElement | null = null;
  private adapterValue: ChatAdapter | null = null;

  set adapter(adapter: ChatAdapter | null) {
    this.adapterValue = adapter;
    this.renderReactTree();
  }

  get adapter(): ChatAdapter | null {
    return this.adapterValue;
  }

  connectedCallback() {
    if (!this.shadowRoot) {
      const shadow = this.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = ONYX_CHAT_CSS;
      this.mountNode = document.createElement("div");
      shadow.append(style, this.mountNode);
    }

    if (!this.mountNode) {
      return;
    }

    if (!this.root) {
      this.root = createRoot(this.mountNode);
    }

    this.renderReactTree();
  }

  disconnectedCallback() {
    this.root?.unmount();
    this.root = null;
  }

  attributeChangedCallback() {
    this.renderReactTree();
  }

  private renderReactTree() {
    if (!this.root) {
      return;
    }

    if (!this.adapterValue) {
      this.root.render(
        <div className="onyx-chat-shell">
          <div className="onyx-chat-header">Onyx Chat</div>
          <div className="onyx-chat-history">
            <div className="onyx-chat-muted">
              Set the `adapter` property on this element before rendering.
            </div>
          </div>
        </div>
      );
      return;
    }

    this.root.render(
      <ChatView
        adapter={this.adapterValue}
        sessionId={this.getAttribute("session-id") ?? undefined}
        title={this.getAttribute("title") ?? "Onyx Chat"}
        placeholder={this.getAttribute("placeholder") ?? "Ask something..."}
        submitLabel={this.getAttribute("submit-label") ?? "Send"}
      />
    );
  }
}

export function defineOnyxChatElement(options?: OnyxChatElementOptions): void {
  const tagName = options?.tagName || "onyx-chat-shell";
  if (!customElements.get(tagName)) {
    customElements.define(tagName, OnyxChatElement);
  }
}
