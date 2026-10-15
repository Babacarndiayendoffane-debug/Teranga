import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { api, streamChat, type Message } from "../lib/api";

interface Props {
  conversationId: string;
  onFirstMessage: () => void;
}

interface DisplayMessage extends Partial<Message> {
  role: "user" | "assistant";
  content: string;
  streaming?: boolean;
}

export function ChatWindow({ conversationId, onFirstMessage }: Props) {
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [input, setInput] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMessages([]);
    setError(null);
    api.getMessages(conversationId).then((r) =>
      setMessages(r.messages.filter((m) => m.role === "user" || m.role === "assistant") as DisplayMessage[])
    );
    // Si l'utilisateur change de conversation pendant une génération en cours,
    // on annule réellement le flux réseau plutôt que de le laisser tourner dans le vide.
    return () => {
      abortRef.current?.abort();
    };
  }, [conversationId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  function handleSend() {
    const text = input.trim();
    if (!text || isGenerating) return;
    setInput("");
    setError(null);

    const wasEmpty = messages.length === 0;
    setMessages((prev) => [...prev, { role: "user", content: text }, { role: "assistant", content: "", streaming: true }]);
    setIsGenerating(true);

    abortRef.current = streamChat(conversationId, text, {
      onDelta: (delta) => {
        setMessages((prev) => {
          const copy = [...prev];
          const last = copy[copy.length - 1];
          copy[copy.length - 1] = { ...last, content: last.content + delta };
          return copy;
        });
      },
      onDone: () => {
        setIsGenerating(false);
        setMessages((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = { ...copy[copy.length - 1], streaming: false };
          return copy;
        });
        if (wasEmpty) onFirstMessage();
      },
      onError: (err) => {
        setIsGenerating(false);
        setError(err);
        setMessages((prev) => prev.slice(0, -1)); // retire la bulle assistant vide/incomplète
      },
    });
  }

  function handleStop() {
    abortRef.current?.abort();
    setIsGenerating(false);
    setMessages((prev) => {
      const copy = [...prev];
      copy[copy.length - 1] = { ...copy[copy.length - 1], streaming: false };
      return copy;
    });
  }

  return (
    <div className="chat-window">
      <div className="messages" ref={scrollRef}>
        {messages.length === 0 && (
          <div className="empty-state">
            <h2>Bonjour 👋</h2>
            <p>Posez une question pour démarrer la conversation.</p>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`message-row ${m.role}`}>
            <div className="message-bubble">
              <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight]}>
                {m.content || "…"}
              </ReactMarkdown>
              {m.streaming && <span className="cursor-blink">▍</span>}
            </div>
          </div>
        ))}
        {error && <div className="error-banner">{error}</div>}
      </div>

      <div className="composer">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          placeholder="Écrivez à TERANGA…"
          rows={1}
        />
        {isGenerating ? (
          <button className="stop-btn" onClick={handleStop}>
            ⏹ Arrêter
          </button>
        ) : (
          <button className="send-btn" onClick={handleSend} disabled={!input.trim()}>
            Envoyer
          </button>
        )}
      </div>
    </div>
  );
}
