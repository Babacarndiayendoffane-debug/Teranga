import { useEffect, useRef, useState, type ChangeEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { api, streamChat, type Message, type UploadedFile } from "../lib/api";

interface Props {
  conversationId: string;
  onFirstMessage: () => void;
}

interface DisplayMessage extends Partial<Message> {
  role: "user" | "assistant";
  content: string;
  streaming?: boolean;
}

type RecognitionAlternativeLike = {
  transcript: string;
};

type RecognitionResultLike = ArrayLike<RecognitionAlternativeLike>;

interface RecognitionResultEventLike {
  resultIndex: number;
  results: ArrayLike<RecognitionResultLike>;
}

interface RecognitionErrorEventLike {
  error?: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: RecognitionResultEventLike) => void) | null;
  onerror: ((event: RecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => BrowserSpeechRecognition;
  webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
};

/* ── SVG Icons ─────────────────────────────────────────────────────────────── */

function IconSend() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2 8l12-5-5 12-2-5-5-2z" fill="currentColor" />
    </svg>
  );
}

function IconStop() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
      <rect x="2" y="2" width="10" height="10" rx="2" />
    </svg>
  );
}

function IconPaperclip() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M13.5 7.5l-6 6a3 3 0 01-4.24-4.24l6-6a2 2 0 012.83 2.83l-6 6a1 1 0 01-1.41-1.41l5.5-5.5" />
    </svg>
  );
}

function IconMic() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <rect x="5.5" y="1.5" width="5" height="8" rx="2.5" />
      <path d="M3 7.5a5 5 0 0010 0M8 13v2" />
    </svg>
  );
}

function IconSpeaker() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M2 5.5h2.5L8 2v12l-3.5-3.5H2z" />
      <path d="M11 5.5a3 3 0 010 5" />
    </svg>
  );
}

function IconEdit() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M11.5 2.5l2 2L5 13H3v-2z" />
    </svg>
  );
}

function IconCopy() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <rect x="5" y="5" width="8" height="8" rx="1" />
      <path d="M3 11V3h8" />
    </svg>
  );
}

function LoadingDots() {
  return (
    <span
      aria-label="TERANGA réfléchit"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "4px",
        padding: "4px 0",
      }}
    >
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          style={{
            width: "6px",
            height: "6px",
            borderRadius: "50%",
            background: "var(--t-accent)",
            animation: `dot-pulse 1.4s ease-in-out ${i * 0.2}s infinite`,
          }}
        />
      ))}
      <style>{`
        @keyframes dot-pulse {
          0%, 80%, 100% { opacity: 0.3; transform: scale(0.8); }
          40% { opacity: 1; transform: scale(1); }
        }
      `}</style>
    </span>
  );
}

export function ChatWindow({ conversationId, onFirstMessage }: Props) {
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [input, setInput] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ragNotice, setRagNotice] = useState<{
    code: "no_relevant_passages" | "semantic_gate_unavailable" | "retrieval_unavailable";
    level: "info" | "warning";
    message: string;
    correlationId?: string;
  } | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [speakingIndex, setSpeakingIndex] = useState<number | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const pendingDeltaRef = useRef("");
  const deltaFrameRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const speakingIndexRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMessages([]);
    setError(null);
    setRagNotice(null);
    setVoiceError(null);
    setInput("");
    setEditingMessageId(null);
    setIsListening(false);
    setSpeakingIndex(null);

    api.getMessages(conversationId)
      .then((result) => {
        setMessages(
          result.messages.filter(
            (message) =>
              message.role === "user" || message.role === "assistant"
          ) as DisplayMessage[]
        );
      })
      .catch(() => {
        setError("Impossible de charger l'historique de cette conversation.");
      });

    return () => {
      abortRef.current?.abort();
      if (deltaFrameRef.current !== null) cancelAnimationFrame(deltaFrameRef.current);

      const recognition = recognitionRef.current;
      if (recognition) {
        recognition.onstart = null;
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognition.abort();
        recognitionRef.current = null;
      }

      const utterance = utteranceRef.current;
      if (utterance) {
        utterance.onend = null;
        utterance.onerror = null;
        utteranceRef.current = null;
      }

      speakingIndexRef.current = null;

      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [conversationId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "auto",
    });
  }, [messages]);

  /* Auto-resize textarea */
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 200) + "px";
  }, [input]);

  function handleToggleListening() {
    if (isGenerating) {
      setVoiceError(
        "Arrête la génération actuelle avant de démarrer la dictée."
      );
      return;
    }

    if (isListening) {
      recognitionRef.current?.stop();
      return;
    }

    const speechWindow = window as SpeechWindow;
    const Recognition =
      speechWindow.SpeechRecognition ??
      speechWindow.webkitSpeechRecognition;

    if (!Recognition) {
      setVoiceError(
        "La dictée vocale n'est pas prise en charge par ce navigateur. Essaie une version récente de Chrome ou Edge."
      );
      return;
    }

    setVoiceError(null);

    try {
      const recognition = new Recognition();

      recognition.lang = "fr-FR";
      recognition.continuous = false;
      recognition.interimResults = false;

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event) => {
        const parts: string[] = [];

        for (
          let index = event.resultIndex;
          index < event.results.length;
          index += 1
        ) {
          const transcript = event.results[index]?.[0]?.transcript;
          if (transcript) parts.push(transcript);
        }

        const transcript = parts.join(" ").replace(/\s+/g, " ").trim();

        if (transcript) {
          setInput((current) =>
            current.trim()
              ? `${current.trim()} ${transcript}`
              : transcript
          );
        } else {
          setVoiceError("Aucune parole n'a été reconnue. Réessaie.");
        }
      };

      recognition.onerror = (event) => {
        const messages: Record<string, string> = {
          "not-allowed":
            "L'accès au microphone a été refusé. Autorise le microphone dans les paramètres du navigateur.",
          "service-not-allowed":
            "Le service de reconnaissance vocale n'est pas autorisé.",
          "no-speech":
            "Aucune parole détectée. Parle plus près du microphone et réessaie.",
          network:
            "La reconnaissance vocale a rencontré une erreur réseau.",
          "language-not-supported":
            "La reconnaissance vocale en français n'est pas disponible.",
        };

        setVoiceError(
          messages[event.error ?? ""] ??
            "La reconnaissance vocale a échoué. Vérifie le microphone et réessaie."
        );
        setIsListening(false);
      };

      recognition.onend = () => {
        setIsListening(false);
        if (recognitionRef.current === recognition) {
          recognitionRef.current = null;
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      setVoiceError(
        "Impossible de démarrer la dictée. Vérifie les autorisations du microphone."
      );
    }
  }

  function cancelSpeech() {
    const current = utteranceRef.current;

    if (current) {
      current.onend = null;
      current.onerror = null;
      utteranceRef.current = null;
    }

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }

    speakingIndexRef.current = null;
    setSpeakingIndex(null);
  }

  function handleSpeak(index: number, text: string) {
    if (
      !("speechSynthesis" in window) ||
      typeof SpeechSynthesisUtterance === "undefined"
    ) {
      setVoiceError(
        "La lecture vocale n'est pas prise en charge par ce navigateur."
      );
      return;
    }

    if (speakingIndexRef.current === index) {
      cancelSpeech();
      return;
    }

    cancelSpeech();
    setVoiceError(null);

    const plainText = text
      .replace(/```[\s\S]*?```/g, " bloc de code omis ")
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, " $1 ")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/^\s{0,3}#{1,6}\s+/gm, "")
      .replace(/[*_~`>#]/g, "")
      .replace(/\s+/g, " ")
      .trim();

    if (!plainText) {
      setVoiceError("Cette réponse ne contient aucun texte à lire.");
      return;
    }

    const utterance = new SpeechSynthesisUtterance(plainText);
    utterance.lang = "fr-FR";
    utterance.rate = 1;
    utterance.pitch = 1;

    utterance.onend = () => {
      if (utteranceRef.current === utterance) {
        utteranceRef.current = null;
        speakingIndexRef.current = null;
        setSpeakingIndex(null);
      }
    };

    utterance.onerror = () => {
      if (utteranceRef.current === utterance) {
        utteranceRef.current = null;
        speakingIndexRef.current = null;
        setSpeakingIndex(null);
        setVoiceError("La lecture vocale n'a pas pu terminer la réponse.");
      }
    };

    utteranceRef.current = utterance;
    speakingIndexRef.current = index;
    setSpeakingIndex(index);

    window.speechSynthesis.speak(utterance);
  }

  function handleCopy(index: number, text: string) {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedIndex(index);
      setTimeout(() => setCopiedIndex(null), 2000);
    });
  }

  function refreshMessages() {
    void api.getMessages(conversationId)
      .then((result) => {
        setMessages(
          result.messages.filter(
            (message) =>
              message.role === "user" || message.role === "assistant"
          ) as DisplayMessage[]
        );
      })
      .catch(() => {
        setError("Impossible d'actualiser l'historique de la conversation.");
      });
  }

  function handleEditMessage(message: DisplayMessage) {
    if (!message.id || message.role !== "user" || isGenerating) return;

    cancelSpeech();
    setError(null);
    setRagNotice(null);
    setVoiceError(null);
    setEditingMessageId(message.id);
    setInput(message.content);
    textareaRef.current?.focus();
  }

  function handleCancelEdit() {
    setEditingMessageId(null);
    setInput("");
    setError(null);
    textareaRef.current?.focus();
  }

  function handleFilesSelected(event: ChangeEvent<HTMLInputElement>) {
    const incoming = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";

    if (incoming.length === 0) return;

    if (selectedFiles.length + incoming.length > 5) {
      setError("Tu peux joindre au maximum 5 fichiers par message.");
      return;
    }

    const maximumSize = 10 * 1024 * 1024;
    const oversized = incoming.find((file) => file.size > maximumSize);

    if (oversized) {
      setError(`Le fichier ${oversized.name} depasse la limite de 10 Mo.`);
      return;
    }

    const allowedExtensions = [
      ".pdf", ".docx", ".txt", ".md", ".csv",
      ".png", ".jpg", ".jpeg", ".webp",
    ];

    const unsupported = incoming.find((file) => {
      const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? "";
      return !allowedExtensions.includes(extension);
    });

    if (unsupported) {
      setError(`Le format de ${unsupported.name} n'est pas pris en charge.`);
      return;
    }

    setSelectedFiles((previous) => [...previous, ...incoming]);
    setError(null);
  }

  function handleRemoveSelectedFile(index: number) {
    setSelectedFiles((previous) =>
      previous.filter((_file, fileIndex) => fileIndex !== index)
    );
  }
  async function handleSend() {
    const trimmedText = input.trim();

    if ((!trimmedText && selectedFiles.length === 0) || isGenerating) {
      return;
    }

    const text = trimmedText || "Analyse les fichiers joints.";

    if (isListening) {
      recognitionRef.current?.stop();
      setVoiceError(
        "Dictée arrêtée. Vérifie le texte reconnu avant de l'envoyer."
      );
      return;
    }

    const messageIdToEdit = editingMessageId;
    const targetIndex = messageIdToEdit
      ? messages.findIndex(
          (message) =>
            message.id === messageIdToEdit && message.role === "user"
        )
      : -1;

    if (messageIdToEdit && targetIndex < 0) {
      setError("Ce message n'est plus disponible. Recharge la conversation et réessaie.");
      return;
    }

    let uploadedFilesForMessage: UploadedFile[] = [];
    let uploadedFileIds: string[] = [];

    if (selectedFiles.length > 0) {
      setIsGenerating(true);
      setError(null);

      try {
        const result = await api.uploadFiles(conversationId, selectedFiles);
        uploadedFilesForMessage = result.files;
        uploadedFileIds = result.files.map((file) => file.id);
        setSelectedFiles([]);
      } catch (uploadError) {
        setIsGenerating(false);
        setError(
          uploadError instanceof Error
            ? uploadError.message
            : "Impossible d'envoyer les fichiers."
        );
        return;
      }
    }
    const wasEmpty = messages.length === 0 && !messageIdToEdit;

    setInput("");
    setEditingMessageId(null);
    setError(null);
    setRagNotice(null);
    setVoiceError(null);

    if (messageIdToEdit) {
      const target = messages[targetIndex];

      setMessages([
        ...messages.slice(0, targetIndex),
        { ...target, content: text, attachments: [...(target.attachments ?? []), ...uploadedFilesForMessage], streaming: false },
        { role: "assistant", content: "", streaming: true },
      ]);
    } else {
      setMessages([
        ...messages,
        { role: "user", content: text, attachments: uploadedFilesForMessage },
        { role: "assistant", content: "", streaming: true },
      ]);
    }

    setIsGenerating(true);
    const finishLocalAssistant = () => {
      setMessages((previous) => {
        const copy = [...previous];
        const last = copy[copy.length - 1];
        if (last?.role === "assistant") {
          copy[copy.length - 1] = { ...last, streaming: false };
        }
        return copy;
      });
    };
    const flushPendingDelta = () => {
      if (deltaFrameRef.current !== null) {
        cancelAnimationFrame(deltaFrameRef.current);
        deltaFrameRef.current = null;
      }
      const pending = pendingDeltaRef.current;
      pendingDeltaRef.current = "";
      if (!pending) return;
      setMessages((previous) => {
        const copy = [...previous];
        const last = copy[copy.length - 1];
        if (last?.role === "assistant" && last.streaming) {
          copy[copy.length - 1] = { ...last, content: last.content + pending };
        }
        return copy;
      });
    };

    abortRef.current = streamChat(
      conversationId,
      text,
      {
        onDelta: (delta) => {
          pendingDeltaRef.current += delta;
          if (deltaFrameRef.current === null) {
            deltaFrameRef.current = requestAnimationFrame(flushPendingDelta);
          }
        },

        onReplace: (text) => {
          flushPendingDelta();
          setMessages((previous) => {
            const copy = [...previous];
            const last = copy[copy.length - 1];
            if (last?.role === "assistant" && last.streaming) {
              copy[copy.length - 1] = { ...last, content: text };
            }
            return copy;
          });
        },

        onDone: () => {
          flushPendingDelta();
          setIsGenerating(false);

          setMessages((previous) => {
            const copy = [...previous];
            const last = copy[copy.length - 1];

            if (last?.role === "assistant") {
              copy[copy.length - 1] = {
                ...last,
                streaming: false,
              };
            }

            return copy;
          });

          refreshMessages();

          if (wasEmpty) onFirstMessage();
        },

        onError: (message, phase) => {
          flushPendingDelta();
          setIsGenerating(false);
          finishLocalAssistant();
          if (phase === "persistence") {
            setError(
              "La réponse a été générée, mais n'a pas pu être enregistrée. Elle reste affichée ici; copie-la avant de quitter."
            );
          } else {
            setError(message);
            refreshMessages();
          }
        },

        onCancelled: () => {
          flushPendingDelta();
          setIsGenerating(false);
          finishLocalAssistant();
        },

        onInterrupted: (message) => {
          flushPendingDelta();
          setIsGenerating(false);
          finishLocalAssistant();
          setError(message);
        },

        onNotice: (notice) => {
          setRagNotice(notice);
        },

        onCitations: (citations) => {
          setMessages((previous) => {
            const copy = [...previous];
            const last = copy[copy.length - 1];
            if (last?.role === "assistant" && last.streaming) {
              copy[copy.length - 1] = { ...last, citations };
            }
            return copy;
          });
        },

        onMetrics: (timing) => {
          console.debug(JSON.stringify({ category: "chat_client_timing", ...timing }));
        },
      },
      messageIdToEdit ?? undefined, uploadedFileIds
    );
  }

  function handleStop() {
    abortRef.current?.abort();
    setIsGenerating(false);
    if (deltaFrameRef.current !== null) {
      cancelAnimationFrame(deltaFrameRef.current);
      deltaFrameRef.current = null;
    }
    const pendingDelta = pendingDeltaRef.current;
    pendingDeltaRef.current = "";

    setMessages((previous) => {
      const copy = [...previous];
      const last = copy[copy.length - 1];

      if (last) {
        copy[copy.length - 1] = {
          ...last,
          content: last.content + pendingDelta,
          streaming: false,
        };
      }

      return copy;
    });
  }

  return (
    <div className="chat-window">
      <div className="messages" ref={scrollRef}>
        {messages.length === 0 && (
          <div className="empty-state">
            <div
              aria-hidden="true"
              style={{
                width: "56px",
                height: "56px",
                borderRadius: "var(--t-radius-xl)",
                background: "var(--t-accent-soft)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                marginBottom: "8px",
              }}
            >
              <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
                <path
                  d="M14 3C7.925 3 3 7.925 3 14s4.925 11 11 11 11-4.925 11-11S20.075 3 14 3z"
                  stroke="var(--t-accent)"
                  strokeWidth="1.5"
                />
                <path d="M10 13.5h8M10 17h5" stroke="var(--t-accent)" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </div>
            <h2>Bonjour !</h2>
            <p>Pose une question pour démarrer la conversation.</p>
          </div>
        )}

        {messages.map((message, index) => (
          <div key={index} className={`message-row ${message.role}`}>
            <div className="message-content">
              {/* Role indicator for assistant */}
              {message.role === "assistant" && index > 0 && (
                <div
                  style={{
                    fontSize: "var(--t-text-xs)",
                    color: "var(--t-text-muted)",
                    marginBottom: "6px",
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    fontWeight: 500,
                    letterSpacing: "0.04em",
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: "6px",
                      height: "6px",
                      borderRadius: "50%",
                      background: "var(--t-accent)",
                      flexShrink: 0,
                    }}
                  />
                  TERANGA
                </div>
              )}

              <div className="message-bubble">
                {message.streaming && !message.content ? (
                  <LoadingDots />
                ) : (
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm, remarkMath]}
                    rehypePlugins={[rehypeKatex, rehypeHighlight]}
                  >
                    {message.content || "…"}
                  </ReactMarkdown>
                )}
                {message.attachments && message.attachments.length > 0 && (
                  <div className="message-attachments">
                    {message.attachments.map((attachment) => (
                      <div className="message-attachment-chip" key={attachment.id}>
                        <IconPaperclip />
                        <span>{attachment.original_name}</span>
                        <span className="attachment-size">
                          {(attachment.size_bytes / (1024 * 1024)).toFixed(2)} Mo
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {message.citations && message.citations.length > 0 && (
                  <div className="message-citations">
                    <span style={{ fontWeight: 600 }}>Sources :</span>
                    {message.citations.map((citation) => (
                      <span
                        className="citation-chip"
                        key={citation.passageId}
                        title={
                          citation.trustStatus === "unverified"
                            ? "Source non vérifiée"
                            : citation.trustStatus
                        }
                      >
                        {citation.title} — passage {citation.passageIndex + 1}
                      </span>
                    ))}
                  </div>
                )}
                {message.streaming && message.content && (
                  <span className="cursor-blink" aria-hidden="true">{"\u2588"}</span>
                )}
              </div>

              {/* Assistant message actions */}
              {message.role === "assistant" &&
                message.content.trim() &&
                !message.streaming && (
                  <div className="message-actions">
                    <button
                      type="button"
                      className="speak-btn"
                      onClick={() => handleCopy(index, message.content)}
                      aria-label="Copier la réponse"
                    >
                      <IconCopy />
                      {copiedIndex === index ? "Copié !" : "Copier"}
                    </button>
                    <button
                      type="button"
                      className="speak-btn"
                      onClick={() => handleSpeak(index, message.content)}
                      aria-pressed={speakingIndex === index}
                      aria-label={
                        speakingIndex === index
                          ? "Arrêter la lecture vocale"
                          : "Lire la réponse à voix haute"
                      }
                    >
                      <IconSpeaker />
                      {speakingIndex === index ? "Arrêter" : "Écouter"}
                    </button>
                  </div>
                )}

              {/* User message actions */}
              {message.role === "user" && message.id && !isGenerating && (
                <div className="message-actions">
                  <button
                    type="button"
                    className="speak-btn"
                    onClick={() => handleEditMessage(message)}
                    aria-label="Modifier ce message"
                  >
                    <IconEdit />
                    Modifier
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}

        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
        {ragNotice && (
          <div
            className={ragNotice.level === "warning" ? "error-banner" : "voice-feedback"}
            role={ragNotice.level === "warning" ? "alert" : "status"}
          >
            {ragNotice.message}
            {ragNotice.correlationId && (
              <div>Référence de diagnostic : {ragNotice.correlationId}</div>
            )}
          </div>
        )}
      </div>

      {voiceError && (
        <div className="voice-feedback voice-feedback-error" role="status">
          {voiceError}
        </div>
      )}

      {selectedFiles.length > 0 && (
        <div className="pending-attachments" aria-label="Fichiers a envoyer">
          {selectedFiles.map((file, index) => (
            <div
              className="pending-attachment"
              key={`${file.name}-${file.lastModified}-${index}`}
            >
              <span className="pending-attachment-name">
                <IconPaperclip /> {file.name} ({(file.size / (1024 * 1024)).toFixed(2)} Mo)
              </span>
              <button
                type="button"
                onClick={() => handleRemoveSelectedFile(index)}
                aria-label={`Retirer ${file.name}`}
                title="Retirer ce fichier"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {editingMessageId && (
        <div className="editing-banner" role="status">
          <span>Modification d'un message précédent</span>
          <button
            type="button"
            className="editing-cancel"
            onClick={handleCancelEdit}
          >
            Annuler
          </button>
        </div>
      )}

      <div className="composer">
        <input
          ref={fileInputRef}
          className="file-input-hidden"
          type="file"
          multiple
          accept=".pdf,.docx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp"
          onChange={handleFilesSelected}
          aria-label="Selectionner des pieces jointes"
        />
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              handleSend();
            }
          }}
          placeholder={editingMessageId ? "Modifie ton message puis clique sur Renvoyer…" : "Message à TERANGA…"}
          rows={1}
          aria-label="Message à envoyer à TERANGA"
        />

        <div className="composer-actions">
          <button
            type="button"
            className="attach-btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={isGenerating}
            aria-label="Joindre des fichiers"
            title="Joindre un PDF, un document ou une image"
          >
            <IconPaperclip />
          </button>
          <button
            type="button"
            className={`voice-btn ${isListening ? "is-active" : ""}`}
            onClick={handleToggleListening}
            disabled={isGenerating}
            aria-pressed={isListening}
            aria-label={
              isListening ? "Arrêter la dictée" : "Dicter un message"
            }
            title={
              isListening ? "Arrêter la dictée" : "Dicter un message"
            }
          >
            <IconMic />
          </button>

          {isGenerating ? (
            <button
              type="button"
              className="stop-btn"
              onClick={handleStop}
              aria-label="Arrêter la génération"
            >
              <IconStop />
              <span style={{ marginLeft: "6px" }}>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              className="send-btn"
              onClick={handleSend}
              disabled={!input.trim() && selectedFiles.length === 0}
              aria-label={editingMessageId ? "Renvoyer le message" : "Envoyer le message"}
            >
              <IconSend />
              <span style={{ marginLeft: "6px" }}>
                {editingMessageId ? "Renvoyer" : "Envoyer"}
              </span>
            </button>
          )}
        </div>
      </div>

      <p className="voice-privacy-note">
        La dictée nécessite l'autorisation du microphone. Selon le navigateur,
        la reconnaissance vocale peut être traitée en ligne. Vérifie le texte
        reconnu avant de l'envoyer.
      </p>
    </div>
  );
}
