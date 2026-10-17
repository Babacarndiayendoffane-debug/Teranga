const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:4000/api";

function getToken(): string | null {
  return localStorage.getItem("teranga_token");
}

export function setToken(token: string) {
  localStorage.setItem("teranga_token", token);
}

export function clearToken() {
  localStorage.removeItem("teranga_token");
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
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

export interface Message {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  created_at: string;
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
export const api = {
  register: (email: string, password: string, displayName: string) =>
    request<{ token: string; user: { id: string; email: string; displayName: string; role: "owner" | "user" } }>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, displayName }),
    }),

  login: (email: string, password: string) =>
    request<{ token: string; user: { id: string; email: string; displayName: string; role: "owner" | "user" } }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  logout: () => request<void>("/auth/logout", { method: "POST" }),

  listConversations: (q?: string) =>
    request<{ conversations: Conversation[] }>(`/conversations${q ? `?q=${encodeURIComponent(q)}` : ""}`),

  createConversation: () => request<{ conversation: Conversation }>("/conversations", { method: "POST" }),

  getMessages: (id: string) => request<{ messages: Message[] }>(`/conversations/${id}/messages`),

  renameConversation: (id: string, title: string) =>
    request<void>(`/conversations/${id}`, { method: "PATCH", body: JSON.stringify({ title }) }),

  deleteConversation: (id: string) => request<void>(`/conversations/${id}`, { method: "DELETE" }),

  getOwnerProfile: () =>
    request<{ owner: { id: string; displayName: string; email: string; role: "owner" } }>("/owner/me"),

  getOwnerDashboard: () => request<OwnerDashboard>("/owner/dashboard"),
};

/**
 * Envoie un message et consomme le flux SSE de la rÃ©ponse.
 * Retourne un AbortController permettant d'arrÃªter rÃ©ellement la gÃ©nÃ©ration.
 */
export function streamChat(
  conversationId: string,
  message: string,
  handlers: {
    onDelta: (text: string) => void;
    onDone: () => void;
    onError: (error: string) => void;
  }
): AbortController {
  const controller = new AbortController();
  const token = getToken();

  (async () => {
    try {
      const res = await fetch(`${API_BASE}/chat`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ conversationId, message }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({ error: "Erreur serveur" }));
        handlers.onError(body.error || `Erreur ${res.status}`);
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
          const evt = JSON.parse(line.slice(5).trim());
          if (evt.type === "delta") handlers.onDelta(evt.text);
          else if (evt.type === "done") handlers.onDone();
          else if (evt.type === "error") handlers.onError(evt.error);
        }
      }
    } catch (err: any) {
      if (err.name !== "AbortError") handlers.onError(err.message);
    }
  })();

  return controller;
}
