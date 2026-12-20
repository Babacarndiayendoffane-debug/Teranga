const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:4000/api";
const PUBLIC_CHAT_ERROR =
  "TERANGA rencontre momentanément une difficulté pour générer une réponse. Réessaie dans quelques instants.";
const PUBLIC_RETRIEVAL_NOTICES = {
  no_relevant_passages: {
    level: "info",
    message: "Aucun passage documentaire pertinent n'a été trouvé; aucun extrait RAG ne sera utilisé pour cette réponse.",
  },
  semantic_gate_unavailable: {
    level: "warning",
    message: "La pertinence documentaire n'a pas pu être confirmée; aucun document de la base ne sera transmis ni cité pour cette réponse.",
  },
  retrieval_unavailable: {
    level: "warning",
    message: "La recherche documentaire a échoué; aucune source issue de la base ne sera transmise ni citée pour cette réponse.",
  },
} as const;
type PublicRetrievalNoticeCode = keyof typeof PUBLIC_RETRIEVAL_NOTICES;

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
  citations?: Citation[];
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
    providers: Array<{ id: string; name: string; configured: boolean; status: "reachable" | "degraded" | "quota_exhausted" | "unavailable" | "not_configured"; checkedAt: string | null; latencyMs: number | null; reason: "authentication" | "configuration" | "dns" | "tls" | "rate_limit" | "not_found" | "invalid_request" | "upstream" | "network" | "timeout" | "unknown" | null; diagnostic: string | null; statusCode: number | null; errorCode: string | number | null; monitoringAvailable: boolean; lastError: { category: string | null; statusCode: number | null; message: string | null; occurredAt: string } | null; lastUsedAt: string | null; fallbackCount: number | null; circuit: { state: "closed" | "open"; openUntil: string | null; failures: number } | null; quota: { limitRequests?: number; remainingRequests?: number; limitTokens?: number; remainingTokens?: number; resetRequests?: string; resetTokens?: string; neuronsUsed?: number } | null }>;
    lastUsedProvider: string | null;
    lastUsedProviderAvailable: boolean;
    primaryProvider: string;
    cloudflareFreeUsage: { model: string; usedNeurons: number; dailyFreeNeurons: number; applicationCeiling: number; remainingNeurons: number; resetAt: string } | null;
    openrouterCatalog?: { freeModelCount: number; models: Array<{ id: string; name: string; capabilities: string[]; contextLength: number }>; refreshedAt: string | null; selectedModel: string | null; unavailableReason: string | null };
  };
  stats: {
    users: {
      total: number;
      activeLast30Days: number;
      newLast7Days: number;
    } | null;
    conversations: {
      total: number;
      createdLast7Days: number;
    } | null;
    messages: {
      total: number;
      last24Hours: number;
    } | null;
    files: {
      total: number;
      indexed: number;
      errors: number;
    } | null;
    toolCalls: {
      total: number;
      failed: number;
    } | null;
  };
  recentConversations: Array<{ id: string; title: string; updatedAt: string; userId: string; userName: string; userEmail: string; messageCount: number }> | null;
  recentActivity: Array<{ type: string; label: string; occurredAt: string; userName: string; conversationId: string | null }> | null;
  recentErrors: Array<{ type: string; label: string; occurredAt: string; userName: string }> | null;
  sectionErrors: Record<string, string>;
}
export interface OwnerUser { id: string; email: string; displayName: string; role: "owner" | "user"; createdAt: string; conversationCount: number; messageCount: number; lastActiveAt: string | null }
export interface OwnerUserDetail { user: Omit<OwnerUser, "conversationCount" | "messageCount" | "lastActiveAt">; conversations: Array<{ id: string; title: string; createdAt: string; updatedAt: string; messageCount: number }>; usage: { requests: number; inputTokens: number; outputTokens: number; lastUsedAt: string | null }; files: { total: number; indexed: number; errors: number } }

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

export interface Citation {
  documentId: string;
  documentVersion: number;
  passageId: string;
  title: string;
  passageIndex: number;
  excerptHash: string | null;
  trustStatus:
    | "unverified"
    | "pending_review"
    | "verified"
    | "rejected"
    | "outdated"
    | "superseded";
}

export interface KnowledgeDocument {
  documentId: string;
  originConversationId: string | null;
  operationalStatus: "active" | "archived" | "deleted";
  lifecycleStatus: string;
  currentVersionId: string | null;
  currentVersion: number | null;
  mimeType: string | null;
  sizeBytes: number | null;
  versionCreatedAt: string | null;
  fileId: string | null;
  title: string | null;
  indexingStatus: string | null;
  fileLifecycleStatus: "active" | "archived" | "deleted" | null;
  createdAt: string | null;
}

export interface KnowledgeDocumentHistory {
  document: {
    id: string;
    originConversationId: string | null;
    operational_status: "active" | "archived" | "deleted";
    current_version_id: string | null;
  };
  versions: Array<{
    versionId: string;
    versionNumber: number;
    mimeType: string;
    sizeBytes: number;
    lifecycleStatus: string;
    operationalStatus: "active" | "superseded" | "archived" | "deleted";
    effectiveFrom: string;
    effectiveUntil: string | null;
    createdAt: string;
    fileId: string | null;
    title: string | null;
    fileLifecycleStatus: "active" | "archived" | "deleted" | null;
  }>;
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
  listDocuments: () =>
    request<{ documents: KnowledgeDocument[] }>("/files/documents"),
  getDocumentHistory: (documentId: string) =>
    request<KnowledgeDocumentHistory>(
      `/files/${encodeURIComponent(documentId)}/history`,
    ),
  replaceDocument: async (fileId: string, file: File) => {
    const formData = new FormData();
    formData.append("file", file);
    const response = await fetch(`${API_BASE}/files/${encodeURIComponent(fileId)}/replace`, {
      method: "POST",
      credentials: "include",
      body: formData,
    });
    const body = await response.json().catch(() => ({ error: "Impossible de lire la réponse." }));
    if (!response.ok) throw new Error(body.error || `Erreur ${response.status}`);
    return body as { documentId: string; fileId: string; version: number; lifecycleStatus: string };
  },
  archiveDocument: (fileId: string) =>
    request<{ lifecycleStatus: "archived" }>(
      `/files/${encodeURIComponent(fileId)}/archive`,
      { method: "PATCH" },
    ),
  restoreDocument: (fileId: string) =>
    request<{ lifecycleStatus: "active" }>(
      `/files/${encodeURIComponent(fileId)}/restore`,
      { method: "PATCH" },
    ),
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
  searchOwnerUsers: (q = "") => request<{ users: OwnerUser[] }>("/owner/users?q=" + encodeURIComponent(q)),
  getOwnerUser: (id: string) => request<OwnerUserDetail>("/owner/users/" + encodeURIComponent(id)),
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
    onReplace?: (text: string) => void;
    onDone: () => void;
    onError: (error: string, phase?: "generation" | "persistence") => void;
    onCancelled?: () => void;
    onInterrupted?: (error: string) => void;
    onNotice?: (notice: {
      code: PublicRetrievalNoticeCode;
      level: "info" | "warning";
      message: string;
      correlationId?: string;
    }) => void;
    onCitations?: (citations: Citation[]) => void;
    onMetrics?: (metrics: {
      correlationId?: string;
      clientTimeToFirstTokenMs: number | null;
      serverTiming: Record<string, unknown>;
    }) => void;
  },
  editMessageId?: string,
  fileIds?: string[]
): AbortController {
  const controller = new AbortController();
  const clientRequestStartedAt = performance.now();
  let clientFirstTokenAt: number | undefined;

  (async () => {
    let terminalState: "done" | "error" | "cancelled" | "interrupted" | null = null;
    const finishError = (phase: "generation" | "persistence" = "generation") => {
      if (terminalState) return;
      terminalState = "error";
      handlers.onError(PUBLIC_CHAT_ERROR, phase);
    };
    const finishCancelled = () => {
      if (terminalState) return;
      terminalState = "cancelled";
      handlers.onCancelled?.();
    };
    const finishInterrupted = () => {
      if (terminalState) return;
      terminalState = "interrupted";
      if (handlers.onInterrupted) handlers.onInterrupted(PUBLIC_CHAT_ERROR);
      else handlers.onError(PUBLIC_CHAT_ERROR, "generation");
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
        finishError();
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
          if (terminalState) break;
          if (!line.startsWith("data:")) continue;
          const evt = JSON.parse(line.slice(5).trim()) as {
            type?: unknown;
            text?: unknown;
            level?: unknown;
            code?: unknown;
            correlationId?: unknown;
            citations?: unknown;
            phase?: unknown;
            timing?: unknown;
          };
          if (evt.type === "delta" && typeof evt.text === "string") {
            clientFirstTokenAt ??= performance.now();
            handlers.onDelta(evt.text);
          }
          else if (evt.type === "replace" && typeof evt.text === "string") handlers.onReplace?.(evt.text);
          else if (evt.type === "done") {
            if (evt.timing && typeof evt.timing === "object" && !Array.isArray(evt.timing)) {
              const serverTiming = evt.timing as Record<string, unknown>;
              handlers.onMetrics?.({
                ...(typeof serverTiming.correlationId === "string" ? { correlationId: serverTiming.correlationId } : {}),
                clientTimeToFirstTokenMs: clientFirstTokenAt === undefined
                  ? null
                  : clientFirstTokenAt - clientRequestStartedAt,
                serverTiming,
              });
            }
            terminalState = "done";
            handlers.onDone();
          } else if (evt.type === "error") {
            finishError(evt.phase === "persistence" ? "persistence" : "generation");
          } else if (evt.type === "cancelled") finishCancelled();
          else if (evt.type === "interrupted") finishInterrupted();
          else if (
            evt.type === "notice" &&
            typeof evt.code === "string" &&
            Object.prototype.hasOwnProperty.call(PUBLIC_RETRIEVAL_NOTICES, evt.code)
          ) {
            const code = evt.code as PublicRetrievalNoticeCode;
            const notice = PUBLIC_RETRIEVAL_NOTICES[code];
            handlers.onNotice?.({
              code,
              level: notice.level,
              message: notice.message,
              ...(typeof evt.correlationId === "string" && evt.correlationId.length <= 128
                ? { correlationId: evt.correlationId }
                : {}),
            });
          }
          else if (
            evt.type === "citations" &&
            Array.isArray(evt.citations)
          ) {
            handlers.onCitations?.(evt.citations as Citation[]);
          }
          if (terminalState) break;
        }
        if (terminalState) break;
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") finishCancelled();
      else finishInterrupted();
    }

    if (!terminalState) finishInterrupted();
  })();

  return controller;
}
