const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:4000/api";
const PUBLIC_CHAT_ERROR =
  "TERANGA rencontre momentanément une difficulté pour générer une réponse. Réessaie dans quelques instants.";
const PUBLIC_RETRIEVAL_NOTICES = {
  info: "Aucun passage documentaire pertinent n'a été trouvé; aucun extrait RAG ne sera utilisé pour cette réponse.",
  warning: "La recherche documentaire n'a pas pu être effectuée. Cette réponse peut ne pas tenir compte des documents disponibles.",
} as const;

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: "Erreur inconnue" }));
    const error = new Error(body.error || `Erreur ${res.status}`) as Error & { status?: number };
    error.status = res.status;
    throw error;
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export interface Conversation {
  id: string;
  title: string;
  updated_at: string;
}

export interface UploadedFile {
  id: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  status: "uploaded" | "indexed" | "extracting" | "error";
  note?: string;
}

export interface MessageAttachment extends UploadedFile {}
export interface Message {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  created_at: string;
  attachments?: MessageAttachment[];
}

export interface OwnerDashboard {
  generatedAt: string;
  owner: {
    id: string;
    displayName: string;
    email: string;
    role: "owner";
  };
  system: {
    database: string;
    ai: "ready" | "unavailable";
    configuredProviderCount: number;
    reachableProviderCount: number;
    unavailableProviderCount: number;
    aiCheckedAt: string | null;
  };
  stats: {
    users: {
      total: number;
      newLast7Days: number;
    };
    conversations: {
      total: number;
      createdLast7Days: number;
    };
    messages: {
      total: number;
      last24Hours: number;
    };
    files: {
      total: number;
      indexed: number;
      errors: number;
    };
    toolCalls: {
      total: number;
      failed: number;
    };
  };
}
export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: "owner" | "user";
}

export interface UserMemory {
  id: string;
  kind: "user" | "semantic";
  content: string;
  source: string | null;
  created_at: string;
}

export const api = {
  register: (email: string, password: string, displayName: string) =>
    request<{ user: AuthUser }>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, displayName }),
    }),

  login: (email: string, password: string) =>
    request<{ user: AuthUser }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  logout: () => request<void>("/auth/logout", { method: "POST" }),
  getCurrentUser: () => request<{ user: AuthUser }>("/auth/me"),

  listConversations: (q?: string) =>
    request<{ conversations: Conversation[] }>(`/conversations${q ? `?q=${encodeURIComponent(q)}` : ""}`),

  createConversation: () => request<{ conversation: Conversation }>("/conversations", { method: "POST" }),

  getMessages: (id: string) => request<{ messages: Message[] }>(`/conversations/${id}/messages`),

  renameConversation: (id: string, title: string) =>
    request<void>(`/conversations/${id}`, { method: "PATCH", body: JSON.stringify({ title }) }),

  deleteConversation: (id: string) => request<void>(`/conversations/${id}`, { method: "DELETE" }),

  uploadFiles: async (conversationId: string, files: File[]) => {
    const formData = new FormData();

    formData.append("conversationId", conversationId);

    for (const file of files) {
      formData.append("files", file);
    }

    const response = await fetch(`${API_BASE}/files`, {
      method: "POST",
      credentials: "include",
      body: formData,
    });

    const body = await response.json().catch(() => ({
      error: "Impossible de lire la reponse du serveur.",
    }));

    if (!response.ok) {
      throw new Error(body.error || `Erreur ${response.status}`);
    }

    return body as { files: UploadedFile[] };
  },

  deleteFile: (id: string) =>
    request<void>(`/files/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  getMemories: () =>
    request<{ enabled: boolean; memories: UserMemory[] }>("/memories"),

  setMemoryEnabled: (enabled: boolean) =>
    request<{ enabled: boolean }>("/memories/preferences", {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    }),

  addMemory: (content: string) =>
    request<{ memory: UserMemory }>("/memories", {
      method: "POST",
      body: JSON.stringify({ content }),
    }),

  deleteMemory: (id: string) =>
    request<void>(`/memories/${encodeURIComponent(id)}`, { method: "DELETE" }),

  getOwnerProfile: () =>
    request<{ owner: { id: string; displayName: string; email: string; role: "owner" } }>("/owner/me"),

  getOwnerDashboard: () => request<OwnerDashboard>("/owner/dashboard"),
};

/**
 * Envoie un message et consomme le flux SSE de la réponse.
 * Retourne un AbortController permettant d'arrêter réellement la génération.
 */
export function streamChat(
  conversationId: string,
  message: string,
  handlers: {
    onDelta: (text: string) => void;
    onDone: () => void;
    onError: (error: string) => void;
    onNotice?: (notice: { level: "info" | "warning"; message: string }) => void;
  },
  editMessageId?: string,
  fileIds?: string[]
): AbortController {
  const controller = new AbortController();

  (async () => {
    let errorReported = false;
    const reportPublicError = () => {
      if (errorReported) return;
      errorReported = true;
      handlers.onError(PUBLIC_CHAT_ERROR);
    };

    try {
      const res = await fetch(`${API_BASE}/chat`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          conversationId,
          message,
          ...(editMessageId ? { editMessageId } : {}),
          ...(fileIds?.length ? { fileIds } : {}),
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        reportPublicError();
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const evt = JSON.parse(line.slice(5).trim()) as {
            type?: unknown;
            text?: unknown;
            level?: unknown;
          };
          if (evt.type === "delta" && typeof evt.text === "string") handlers.onDelta(evt.text);
          else if (evt.type === "done") handlers.onDone();
          else if (evt.type === "error") reportPublicError();
          else if (
            evt.type === "notice" &&
            (evt.level === "info" || evt.level === "warning") &&
            Object.prototype.hasOwnProperty.call(PUBLIC_RETRIEVAL_NOTICES, evt.level)
          ) {
            handlers.onNotice?.({
              level: evt.level,
              message: PUBLIC_RETRIEVAL_NOTICES[evt.level],
            });
          }
        }
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        reportPublicError();
      }
    }
  })();

  return controller;
}
