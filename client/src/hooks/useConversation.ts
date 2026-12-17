import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage } from "~/lib/api";
import { useAuth } from "~/context/AuthContext";
import { useSocket, useSocketEvent } from "~/context/SocketContext";
import type { Message, MessageStatus } from "~/types";
import { makeMessageId, mergeMessages } from "~/utils/messages";
import { toast } from "sonner";

const SEND_TIMEOUT_MS = 10_000;

type Pending = { text: string; replyTo?: string | null };

/**
 * Everything about one open conversation: its messages, sending (optimistic, with retry), ticks, typing.
 *
 * Sending: the message is shown at once as "sending" with an id made in the browser. The server saves it with the same
 * id and answers with `messageSent` ("sent"). No answer in 10 s -> "failed", and the retry button sends the same id again
 * (the server stores a message id only once, so a retry can never duplicate it).
 */
export const useConversation = (chatId: string) => {
  const { user } = useAuth();
  const { socket } = useSocket();
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [partnerTyping, setPartnerTyping] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const pending = useRef(new Map<string, Pending>());
  const typingTimer = useRef<ReturnType<typeof setTimeout>>();
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;
  const hasMoreRef = useRef(false);
  hasMoreRef.current = hasMore;
  const loadingOlderRef = useRef(false);
  const me = user?._id ?? "";

  const setStatus = useCallback(
    (id: string, status: MessageStatus, onlyIf?: MessageStatus[]) => {
      setMessages((prev) =>
        prev.map((m) =>
          m._id === id && (!onlyIf || onlyIf.includes(m.status))
            ? { ...m, status }
            : m,
        ),
      );
    },
    [],
  );

  /** Tells the server that I have seen the partner's messages that are not yet "read" */
  const reportRead = useCallback(
    (list: Message[]) => {
      const ids = list
        .filter((m) => m.sender !== me && m.status !== "read")
        .map((m) => m._id);
      if (ids.length && socket && document.visibilityState === "visible")
        socket.emit("messages_read", { chatId, messageIds: ids });
    },
    [socket, chatId, me],
  );

  // Loads the latest page. Messages still being sent stay in the list.
  const load = useCallback(async () => {
    const { data } = await api.get(`/messages/${chatId}`);
    setMessages((prev) =>
      mergeMessages(
        data.messages as Message[],
        prev.filter((m) => m.status === "sending" || m.status === "failed"),
      ),
    );
    setHasMore(!!data.hasMore);
    reportRead(data.messages);
  }, [chatId, reportRead]);

  // Loads the page before the oldest message we have. Returns true if older messages were added.
  const loadOlder = useCallback(async () => {
    if (loadingOlderRef.current || !hasMoreRef.current) return false;
    const oldest = messagesRef.current[0];
    if (!oldest) return false;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const { data } = await api.get(`/messages/${chatId}`, {
        params: { before: oldest._id },
      });
      const older = (data.messages as Message[]) || [];
      if (older.length) {
        setMessages((prev) => mergeMessages(older, prev));
      }
      setHasMore(!!data.hasMore);
      return older.length > 0;
    } catch (err) {
      toast.error(errorMessage(err, "Could not load older messages"));
      return false;
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [chatId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setMessages([]);
    setHasMore(false);
    setLoadingOlder(false);
    loadingOlderRef.current = false;
    setPartnerTyping(false);
    load()
      .catch(
        (err) =>
          !cancelled && setError(errorMessage(err, "Could not load messages")),
      )
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, !!socket]);

  // After a lost connection comes back, fetch what was missed meanwhile
  useEffect(() => {
    if (!socket) return;
    const onReconnect = () => load().catch(() => {});
    socket.io.on("reconnect", onReconnect);
    return () => {
      socket.io.off("reconnect", onReconnect);
    };
  }, [socket, load]);

  // coming back to this tab: what arrived meanwhile is now read
  useEffect(() => {
    const onVisible = () => reportRead(messagesRef.current);
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [reportRead]);

  useSocketEvent<Message>("messageSent", (msg) => {
    if (msg.chat !== chatId) return;
    pending.current.delete(msg._id);
    setMessages((prev) => mergeMessages(prev, [msg]));
  });

  useSocketEvent<Message>("newMessageReceived", (msg) => {
    if (msg.chat !== chatId) return;
    setMessages((prev) => mergeMessages(prev, [msg]));
    setPartnerTyping(false);
  });

  useSocketEvent<Message>("messageReaction", (msg) => {
    if (msg.chat !== chatId) return;
    setMessages((prev) => mergeMessages(prev, [msg]));
  });

  useSocketEvent<Message>("messageEdited", (msg) => {
    if (msg.chat !== chatId) return;
    setMessages((prev) => mergeMessages(prev, [msg]));
  });

  useSocketEvent<{
    chatId: string;
    messageId: string;
    mode: "me" | "everyone";
    message?: Message;
  }>("messageDeleted", ({ chatId: deletedChat, messageId, mode, message }) => {
    if (deletedChat !== chatId) return;
    if (mode === "me") {
      setMessages((prev) => prev.filter((m) => m._id !== messageId));
    } else if (message) {
      setMessages((prev) => mergeMessages(prev, [message]));
    } else {
      setMessages((prev) =>
        prev.map((m) =>
          m._id === messageId
            ? { ...m, isDeleted: true, content: "", attachments: [], reactions: [] }
            : m,
        ),
      );
    }
  });

  /** Edit my own message's text (sender only, within the server's 15-minute window). */
  const editMessage = useCallback(
    async (messageId: string, content: string): Promise<boolean> => {
      const text = content.trim();
      if (!text) {
        toast.error("Message cannot be empty");
        return false;
      }
      try {
        const apply = (updated: Message) =>
          setMessages((prev) => mergeMessages(prev, [updated]));
        if (socket) {
          const res = await new Promise<{
            ok: boolean;
            message?: Message;
            error?: string;
          }>((resolve) => {
            socket
              .timeout(SEND_TIMEOUT_MS)
              .emit(
                "editMessage",
                { chatId, messageId, content: text },
                (
                  err: Error | null,
                  answer?: { ok: boolean; message?: Message; error?: string },
                ) =>
                  resolve(
                    err
                      ? { ok: false, error: "Could not edit the message" }
                      : answer || { ok: false },
                  ),
              );
          });
          if (!res.ok) {
            toast.error(res.error || "Could not edit the message");
            return false;
          }
          if (res.message) apply(res.message);
          return true;
        }
        const { data } = await api.put(`/messages/${messageId}`, {
          content: text,
        });
        apply(data.message as Message);
        return true;
      } catch (err) {
        toast.error(errorMessage(err, "Could not edit the message"));
        return false;
      }
    },
    [socket, chatId],
  );

  /** Delete for me (anyone) or delete for everyone (sender, within the server's 15-minute window). */
  const deleteMessage = useCallback(
    async (messageId: string, mode: "me" | "everyone") => {
      try {
        const apply = (result: { message?: Message }) => {
          if (mode === "me")
            setMessages((prev) => prev.filter((m) => m._id !== messageId));
          else if (result.message)
            setMessages((prev) => mergeMessages(prev, [result.message!]));
        };
        if (socket) {
          const res = await new Promise<{
            ok: boolean;
            message?: Message;
            error?: string;
          }>((resolve) => {
            socket
              .timeout(SEND_TIMEOUT_MS)
              .emit(
                "deleteMessage",
                { chatId, messageId, mode },
                (
                  err: Error | null,
                  answer?: { ok: boolean; message?: Message; error?: string },
                ) =>
                  resolve(
                    err
                      ? { ok: false, error: "Could not delete the message" }
                      : answer || { ok: false },
                  ),
              );
          });
          if (!res.ok) {
            toast.error(res.error || "Could not delete the message");
            return false;
          }
          apply(res);
          return true;
        }
        const { data } = await api.delete(`/messages/${messageId}`, {
          data: { mode },
        });
        apply(data);
        return true;
      } catch (err) {
        toast.error(errorMessage(err, "Could not delete the message"));
        return false;
      }
    },
    [socket, chatId],
  );

  /** Set, change or remove my reaction on a message (empty emoji removes it). */
  const toggleReaction = useCallback(
    async (messageId: string, emoji: string) => {
      try {
        if (socket) {
          const res = await new Promise<{
            ok: boolean;
            message?: Message;
            error?: string;
          }>((resolve) => {
            socket
              .timeout(SEND_TIMEOUT_MS)
              .emit(
                "reactToMessage",
                { chatId, messageId, emoji },
                (
                  err: Error | null,
                  answer?: { ok: boolean; message?: Message; error?: string },
                ) =>
                  resolve(
                    err
                      ? { ok: false, error: "Could not save the reaction" }
                      : answer || { ok: false },
                  ),
              );
          });
          if (!res.ok) {
            toast.error(res.error || "Could not save the reaction");
            return;
          }
          if (res.message) setMessages((prev) => mergeMessages(prev, [res.message!]));
          return;
        }
        const { data } = await api.put(`/messages/${messageId}/reaction`, {
          emoji,
        });
        setMessages((prev) => mergeMessages(prev, [data.message as Message]));
      } catch (err) {
        toast.error(errorMessage(err, "Could not save the reaction"));
      }
    },
    [socket, chatId],
  );

  useSocketEvent<{
    chatId: string;
    messageIds: string[];
    status: MessageStatus;
  }>("messages_status", (e) => {
    if (e.chatId !== chatId) return;
    setMessages((prev) =>
      mergeMessages(
        prev,
        prev
          .filter((m) => e.messageIds.includes(m._id))
          .map((m) => ({ ...m, status: e.status })),
      ),
    );
  });

  useSocketEvent<{ chatId: string; senderId: string }>("typing", (e) => {
    if (e.chatId !== chatId || e.senderId === me) return;
    setPartnerTyping(true);
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => setPartnerTyping(false), 6000); // in case "stopTyping" never comes
  });
  useSocketEvent<{ chatId: string }>(
    "stopTyping",
    (e) => e.chatId === chatId && setPartnerTyping(false),
  );
  useEffect(() => () => clearTimeout(typingTimer.current), []);

  const emitText = useCallback(
    (id: string, text: string, replyTo?: string | null) => {
      if (!socket) return setStatus(id, "failed");
      socket
        .timeout(SEND_TIMEOUT_MS)
        .emit(
          "newMessage",
          { chatId, message: text, _id: id, replyTo: replyTo || null },
          (err: Error | null, res?: { ok: boolean }) => {
            if (err || !res?.ok) setStatus(id, "failed", ["sending"]);
          },
        );
    },
    [socket, chatId, setStatus],
  );

  // Files and voice notes: a "Sending…" placeholder shows while they upload, then the real message replaces it
  const [uploads, setUploads] = useState<{ id: string; label: string }[]>([]);

  const sendFiles = useCallback(
    async (
      files: File[] | Blob,
      type: string,
      replyToId?: string | null,
      caption?: string,
    ) => {
      const list = Array.isArray(files) ? files : [files];
      if (!list.length) return;
      if (Array.isArray(files) && files.length > 5)
        return toast.info(`You can only send up to 5 ${type} at a time.`);
      const form = new FormData();
      form.append("chatId", chatId);
      if (replyToId) form.append("replyTo", replyToId);
      const content = caption?.trim() || "";
      if (content) form.append("content", content);
      if (Array.isArray(files)) files.forEach((f) => form.append("files", f));
      else {
        // A voice note: named after the format the browser recorded, so it plays everywhere
        const mime = (files.type || "audio/webm").split(";")[0];
        const ext = mime.includes("mp4")
          ? "m4a"
          : mime.includes("ogg")
            ? "ogg"
            : mime.includes("wav")
              ? "wav"
              : "webm";
        form.append("files", files, `${type}_${Date.now()}.${ext}`);
      }
      const uploadId = `upload-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const label =
        type === "audio"
          ? "voice message"
          : `${list.length} ${type.toLowerCase().replace(/s$/, "")}${list.length > 1 ? "s" : ""}`;
      setUploads((prev) => [...prev, { id: uploadId, label }]);
      try {
        const { data } = await api.post("/messages/attachments", form, {
          timeout: 120_000,
        });
        setMessages((prev) => mergeMessages(prev, [data.message]));
      } catch (err) {
        toast.error(errorMessage(err, `Failed to send ${type}`));
      } finally {
        setUploads((prev) => prev.filter((u) => u.id !== uploadId));
      }
    },
    [chatId],
  );

  const send = useCallback(
    (text: string, replyTo?: { _id: string; sender: string; content: string; attachments?: any[]; deleted?: boolean } | null) => {
      const content = text.trim();
      if (!content) return;
      const id = makeMessageId();
      setMessages((prev) =>
        mergeMessages(prev, [
          {
            _id: id,
            chat: chatId,
            sender: me,
            content,
            status: "sending",
            replyTo: replyTo || null,
            createdAt: new Date().toISOString(),
          } as any,
        ]),
      );
      pending.current.set(id, { text: content, replyTo: replyTo?._id || null });
      emitText(id, content, replyTo?._id || null);
      clearTimeout(typingTimer.current);
      socket?.emit("stopTyping", { chatId });
    },
    [chatId, me, socket, emitText],
  );

  const retry = useCallback(
    (id: string) => {
      const p = pending.current.get(id);
      if (!p) return;
      setStatus(id, "sending");
      emitText(id, p.text, p.replyTo || null);
    },
    [setStatus, emitText],
  );

  // "typing…" for the partner: sent at most every 2.5 s while I type, and "stopTyping" 2 s after the last key
  const lastTypingSent = useRef(0);
  const stopTimer = useRef<ReturnType<typeof setTimeout>>();
  const notifyTyping = useCallback(() => {
    const now = Date.now();
    if (now - lastTypingSent.current > 2500) {
      lastTypingSent.current = now;
      socket?.emit("typing", { chatId });
    }
    clearTimeout(stopTimer.current);
    stopTimer.current = setTimeout(() => {
      lastTypingSent.current = 0;
      socket?.emit("stopTyping", { chatId });
    }, 2000);
  }, [socket, chatId]);
  useEffect(() => () => clearTimeout(stopTimer.current), [chatId]);

  return {
    messages,
    uploads,
    loading,
    error,
    partnerTyping,
    send,
    sendFiles,
    retry,
    toggleReaction,
    editMessage,
    deleteMessage,
    notifyTyping,
    hasMore,
    loadingOlder,
    loadOlder,
  };
};
