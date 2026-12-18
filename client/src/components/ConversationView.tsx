import { Check, CheckCheck, ChevronDown, ChevronUp, Clock, Forward, LoaderCircle, Pencil, Reply, Search, Star, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  MdArrowBack,
  MdAttachFile,
  MdDelete,
  MdFileCopy,
  MdImage,
  MdMic,
  MdPause,
  MdSend,
  MdVideocam,
} from "react-icons/md";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "~/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Skeleton } from "~/components/ui/skeleton";
import {
  ChatComposer,
  composerActionClass,
  composerIconClass,
} from "~/components/chat-composer";
import LinkifiedText from "~/components/LinkifiedText";
import { EmojiPicker } from "~/components/EmojiPicker";
import RenderAttachment from "~/components/RenderAttachment";
import { useAuth } from "~/context/AuthContext";
import { useSocket } from "~/context/SocketContext";
import { useConversation } from "~/hooks/useConversation";
import { api, errorMessage, fileUrl } from "~/lib/api";
import type { ChatSummary, Message } from "~/types";
import { fileFormat } from "~/utils/files";
import { formatClock, formatLastSeen } from "~/utils/format";

const MAX_STAGED = 5;
// Keep in sync with server/src/services/messageService.js (B3/B4).
const DELETE_FOR_EVERYONE_WINDOW_MS = 15 * 60 * 1000;
const EDIT_WINDOW_MS = 15 * 60 * 1000;
const personPic = "/assets/person.jpg";
const QUICK_REACTIONS = ["❤️", "😂", "👍", "😮", "😢", "🙏"];
const MORE_REACTIONS = [
  ...QUICK_REACTIONS,
  "😍",
  "😡",
  "🎉",
  "👏",
  "🔥",
  "🤔",
];

/** One open chat: header, messages, typing bar, and the message box with attachments and voice notes */
export const ConversationView = ({ chat, availableChats }: { chat: ChatSummary; availableChats: ChatSummary[] }) => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { onlineUsers } = useSocket();
  const {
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
    setStarred,
    notifyTyping,
    hasMore,
    loadingOlder,
    loadOlder,
  } = useConversation(chat._id);
  const hasMoreRef = useRef(hasMore);
  hasMoreRef.current = hasMore;
  const loadingOlderRef = useRef(loadingOlder);
  loadingOlderRef.current = loadingOlder;
  const bottomRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const prependAnchorRef = useRef<{
    prevHeight: number;
    prevTop: number;
  } | null>(null);
  const prevMessagesRef = useRef<Message[]>([]);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const imageRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);
  const [newMessage, setNewMessage] = useState("");
  const [newMessageCount, setNewMessageCount] = useState(0);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(
    null,
  );
  const [starredOpen, setStarredOpen] = useState(false);
  const [starredLoading, setStarredLoading] = useState(false);
  const [starredMessages, setStarredMessages] = useState<Message[]>([]);
  const [forwardMessage, setForwardMessage] = useState<Message | null>(null);
  const [forwardTargets, setForwardTargets] = useState<string[]>([]);
  const [forwarding, setForwarding] = useState(false);

  const openStarred = async () => {
    setStarredOpen(true);
    setStarredLoading(true);
    try {
      const { data } = await api.get('/messages/starred');
      setStarredMessages(data.messages as Message[]);
    } catch {
      toast.error('Could not load starred messages');
    } finally {
      setStarredLoading(false);
    }
  };

  const forwardSelected = async () => {
    if (!forwardMessage || !forwardTargets.length) return;
    setForwarding(true);
    try {
      await api.post(`/messages/${forwardMessage._id}/forward`, { targetChatIds: forwardTargets });
      toast.success(`Forwarded to ${forwardTargets.length} chat${forwardTargets.length === 1 ? '' : 's'}`);
      setForwardMessage(null);
      setForwardTargets([]);
    } catch (error) {
      toast.error(errorMessage(error, 'Could not forward message'));
    } finally {
      setForwarding(false);
    }
  };

  // In-chat search (B5): server finds matches (including not-loaded ones), we step through and jump/highlight.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<string[]>([]); // message ids, newest first
  const [searchIndex, setSearchIndex] = useState(0);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchReqRef = useRef(0);
  const replyToRef = useRef<Message | null>(null);
  useEffect(() => {
    replyToRef.current = replyTo;
  }, [replyTo]);

  // If the message being edited disappears (deleted here or in another tab), close the editor.
  useEffect(() => {
    if (
      editing &&
      !messages.some((m) => m._id === editing.id && !m.isDeleted)
    )
      setEditing(null);
  }, [messages, editing]);

  const saveEdit = async () => {
    if (!editing) return;
    const saved = await editMessage(editing.id, editing.text);
    if (saved) setEditing(null);
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setSearchQuery("");
    setSearchHits([]);
    setSearchIndex(0);
    setSearchTotal(0);
    setSearchHasMore(false);
    searchReqRef.current += 1;
  };

  useEffect(() => {
    closeSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat._id]);

  useEffect(() => {
    if (!searchOpen) return;
    const needle = searchQuery.trim();
    if (!needle) {
      setSearchHits([]);
      setSearchIndex(0);
      setSearchTotal(0);
      setSearchHasMore(false);
      return;
    }
    const handle = window.setTimeout(async () => {
      const req = ++searchReqRef.current;
      setSearching(true);
      try {
        const { data } = await api.get(`/messages/${chat._id}/search`, {
          params: { q: needle, limit: 50 },
        });
        if (req !== searchReqRef.current) return;
        const hits = ((data.matches as Message[]) || []).map((m) => m._id);
        setSearchHits(hits);
        setSearchTotal(data.total || 0);
        setSearchHasMore(!!data.hasMore);
        setSearchIndex(0);
        if (hits[0]) void scrollToMessage(hits[0]);
      } catch {
        if (req === searchReqRef.current) toast.error("Could not search messages");
      } finally {
        if (req === searchReqRef.current) setSearching(false);
      }
    }, 300);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, searchOpen, chat._id]);

  const goToSearchHit = async (direction: 1 | -1) => {
    if (!searchHits.length && !searchHasMore) return;
    let hits = searchHits;
    let nextIndex = searchIndex + direction;
    if (nextIndex >= hits.length && searchHasMore) {
      const needle = searchQuery.trim();
      const before = hits[hits.length - 1];
      if (needle && before) {
        try {
          const { data } = await api.get(`/messages/${chat._id}/search`, {
            params: { q: needle, limit: 50, before },
          });
          const more = ((data.matches as Message[]) || []).map((m) => m._id);
          hits = [...hits, ...more];
          setSearchHits(hits);
          setSearchHasMore(!!data.hasMore);
        } catch {
          toast.error("Could not load more results");
          return;
        }
      }
    }
    if (!hits.length) return;
    const wrapped = ((nextIndex % hits.length) + hits.length) % hits.length;
    setSearchIndex(wrapped);
    await scrollToMessage(hits[wrapped]);
  };
  const partner = chat.partner;
  const me = user?._id || "";
  const [reactionMenu, setReactionMenu] = useState<{
    messageId: string;
    x: number;
    y: number;
  } | null>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressOrigin = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const clearLongPress = () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
    longPressOrigin.current = null;
  };
  useEffect(() => () => clearLongPress(), []);

  // Close the long-press picker on outside tap or Escape.
  useEffect(() => {
    if (!reactionMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest("[data-reaction-menu]"))
        setReactionMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setReactionMenu(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [reactionMenu]);
  const online =
    !!partner && (onlineUsers.has(partner._id) || !!partner.online);
  const menuMessage = reactionMenu
    ? messages.find((m) => m._id === reactionMenu.messageId)
    : null;

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    const el = bottomRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    stickToBottom.current = true;
    setNewMessageCount(0);
  };

  const waitForRender = () =>
    new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

  // Jump to a message, loading older pages until it is on screen. Used by reply preview and search (B5).
  const scrollToMessage = async (id: string) => {
    const el = bottomRef.current;
    if (!el) return false;
    let found = el.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
    while (!found && hasMoreRef.current && !loadingOlderRef.current && !loading) {
      const added = await loadOlder();
      if (!added) break;
      await waitForRender();
      found = bottomRef.current?.querySelector<HTMLElement>(`[data-message-id="${id}"]`) || null;
    }
    if (!found) {
      await waitForRender();
      found = bottomRef.current?.querySelector<HTMLElement>(`[data-message-id="${id}"]`) || null;
    }
    if (!found) return false;
    found.scrollIntoView({ behavior: "smooth", block: "center" });
    found.classList.add("reply-highlight");
    const target = found;
    window.setTimeout(() => target.classList.remove("reply-highlight"), 1200);
    return true;
  };

  const insertEmoji = (emoji: string) => {
    const textarea = messageInputRef.current;
    const start = textarea?.selectionStart ?? newMessage.length;
    const end = textarea?.selectionEnd ?? newMessage.length;
    const next = newMessage.slice(0, start) + emoji + newMessage.slice(end);
    setNewMessage(next);
    if (next.trim()) notifyTyping();
    requestAnimationFrame(() => {
      const el = messageInputRef.current;
      if (!el) return;
      const cursor = start + emoji.length;
      el.focus();
      el.setSelectionRange(cursor, cursor);
    });
  };

  // Hold a message for 450 ms to open the reaction picker on touch, pen, or mouse.
  const openReactionMenu = (id: string, x: number, y: number) => {
    clearLongPress();
    const message = messages.find((m) => m._id === id);
    if (!message || message.isDeleted || message.status === "sending" || message.status === "failed") return;
    setReactionMenu({
      messageId: id,
      x: Math.max(8, Math.min(x, window.innerWidth - 232)),
      y: Math.max(8, Math.min(y, window.innerHeight - 150)),
    });
  };
  const onMessagePointerDown = (id: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button, textarea, input")) return;
    clearLongPress();
    longPressOrigin.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
    longPressTimer.current = setTimeout(
      () => openReactionMenu(id, e.clientX, e.clientY),
      450,
    );
  };
  const onMessagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = longPressOrigin.current;
    if (!origin || origin.pointerId !== e.pointerId) return;
    if (Math.abs(e.clientX - origin.x) > 10 || Math.abs(e.clientY - origin.y) > 10) clearLongPress();
  };
  const suppressContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
  };

  // Follow new messages, unless the reader scrolled up (their own messages always scroll down).
  // When older messages are prepended, keep the reader's position anchored instead of jumping.
  useLayoutEffect(() => {
    const el = bottomRef.current;
    if (!el) return;
    if (prependAnchorRef.current) {
      const { prevHeight, prevTop } = prependAnchorRef.current;
      const newHeight = el.scrollHeight;
      el.scrollTop = newHeight - prevHeight + prevTop;
      // Keep the anchor through the loadingOlder state changes (spinner mount/unmount) and clear once settled.
      if (loadingOlder) {
        prependAnchorRef.current = {
          prevHeight: newHeight,
          prevTop: el.scrollTop,
        };
      } else {
        prependAnchorRef.current = null;
      }
      return;
    }
    const last = messages[messages.length - 1];
    const previousIds = new Set(prevMessagesRef.current.map((message) => message._id));
    const newOwnMessage = last?.sender === user?._id && !previousIds.has(last._id);
    if (stickToBottom.current || newOwnMessage) {
      el.scrollTop = el.scrollHeight;
      stickToBottom.current = true;
      setNewMessageCount((count) => (count === 0 ? count : 0));
    }
  }, [messages, uploads, partnerTyping, loading, loadingOlder, user?._id]);

  // Count new messages that arrived while the reader is scrolled up (own messages don't count).
  useEffect(() => {
    const prev = prevMessagesRef.current;
    prevMessagesRef.current = messages;
    if (loading || prev.length === 0) return;
    if (messages.length <= prev.length) return;

    const prevLastId = prev[prev.length - 1]?._id;
    const newLastId = messages[messages.length - 1]?._id;
    const prevFirstId = prev[0]?._id;
    const newFirstId = messages[0]?._id;
    // Older page prepended at the top: not "new" incoming messages.
    if (prevLastId === newLastId && prevFirstId !== newFirstId) return;

    const prevIds = new Set(prev.map((m) => m._id));
    const incoming = messages.filter(
      (m) => !prevIds.has(m._id) && m.sender !== user?._id,
    );
    if (incoming.length === 0) return;

    if (stickToBottom.current) {
      setNewMessageCount(0);
      return;
    }
    setNewMessageCount((count) => count + incoming.length);
  }, [messages, loading, user?._id]);

  // ---- Voice notes ----
  // Recorded in the browser's own format (WebM in Chrome, MP4 in Safari) and named so, so it plays everywhere.
  const [recording, setRecording] = useState(false);
  const [recordingPaused, setRecordingPaused] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [mediaRecorder, setMediaRecorder] = useState<MediaRecorder | null>(
    null,
  );
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const recordingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  const recordedChunksRef = useRef<Blob[]>([]);
  const sendWhenStoppedRef = useRef(false);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const micButtonRef = useRef<HTMLButtonElement>(null);
  const holdActiveRef = useRef(false);
  const holdCancelledRef = useRef(false);
  const holdPendingRef = useRef(false);
  const holdPointerIdRef = useRef<number | null>(null);
  const pendingHoldCancelledRef = useRef(false);
  const [holdToCancel, setHoldToCancel] = useState(false);
  const onOpen = () => setIsOpen(true);
  const onClose = () => setIsOpen(false);

  const releaseMicrophone = () => {
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      if (holdPendingRef.current && !holdActiveRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        holdPendingRef.current = false;
        if (pendingHoldCancelledRef.current) {
          pendingHoldCancelledRef.current = false;
          holdCancelledRef.current = false;
        }
        return;
      }
      const preferred = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
        "audio/ogg;codecs=opus",
      ];
      const mimeType = preferred.find(
        (type) =>
          typeof MediaRecorder !== "undefined" &&
          MediaRecorder.isTypeSupported?.(type),
      );
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recordedChunksRef.current = [];
      sendWhenStoppedRef.current = false;
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recordedChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        releaseMicrophone();
        const type = (recorder.mimeType || "audio/webm").split(";")[0];
        const blob = new Blob(recordedChunksRef.current, { type });
        recordedChunksRef.current = [];
        if (blob.size === 0) return;
        if (holdCancelledRef.current) {
          holdCancelledRef.current = false;
          sendWhenStoppedRef.current = false;
          return;
        }
        if (sendWhenStoppedRef.current) {
          sendWhenStoppedRef.current = false;
          const replyToId = replyToRef.current?._id || null;
          sendFiles(blob, "audio", replyToId);
          setReplyTo(null);
          return;
        }
        setAudioBlob(blob);
        setAudioUrl(URL.createObjectURL(blob));
        onOpen();
      };
      setMediaRecorder(recorder);
      recorder.start();
      setRecording(true);
      setRecordingSeconds(0);
      recordingIntervalRef.current = setInterval(
        () => setRecordingSeconds((s) => s + 1),
        1000,
      );
    } catch (error) {
      console.error("Error accessing microphone:", error);
      releaseMicrophone();
      setRecording(false);
      toast.error("Error accessing microphone");
    }
  };

  const startRecordingTimer = () => {
    if (recordingIntervalRef.current)
      clearInterval(recordingIntervalRef.current);
    recordingIntervalRef.current = setInterval(
      () => setRecordingSeconds((s) => s + 1),
      1000,
    );
  };

  const togglePauseRecording = () => {
    if (!mediaRecorder) return;
    if (mediaRecorder.state === "recording") {
      mediaRecorder.pause();
      if (recordingIntervalRef.current)
        clearInterval(recordingIntervalRef.current);
      setRecordingPaused(true);
    } else if (mediaRecorder.state === "paused") {
      mediaRecorder.resume();
      startRecordingTimer();
      setRecordingPaused(false);
    }
  };

  // Stops recording. send: send it straight away (the Send button while recording), else show the preview
  const stopRecording = (sendNow = false) => {
    setRecordingPaused(false);
    sendWhenStoppedRef.current = sendNow;
    if (mediaRecorder && mediaRecorder.state !== "inactive")
      mediaRecorder.stop();
    else releaseMicrophone();
    setRecording(false);
    if (recordingIntervalRef.current)
      clearInterval(recordingIntervalRef.current);
  };

  const updateHoldGesture = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (holdPointerIdRef.current !== event.pointerId || !holdActiveRef.current) return;
    const rect = micButtonRef.current?.getBoundingClientRect();
    const cancel = !!rect && (event.clientX < rect.left - 80 || event.clientY < rect.top - 70);
    holdCancelledRef.current = cancel;
    setHoldToCancel(cancel);
  };

  const beginHoldRecording = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === "mouse") return;
    event.preventDefault();
    holdPointerIdRef.current = event.pointerId;
    holdActiveRef.current = true;
    holdPendingRef.current = true;
    pendingHoldCancelledRef.current = false;
    holdCancelledRef.current = false;
    setHoldToCancel(false);
    micButtonRef.current?.setPointerCapture(event.pointerId);
    void startRecording();
  };

  const endHoldRecording = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (holdPointerIdRef.current !== event.pointerId || !holdActiveRef.current) return;
    updateHoldGesture(event);
    const discard = holdCancelledRef.current;
    if (holdPendingRef.current) pendingHoldCancelledRef.current = discard;
    holdActiveRef.current = false;
    holdPendingRef.current = false;
    holdPointerIdRef.current = null;
    setHoldToCancel(false);
    if (discard) cancelRecording();
    else if (recording) stopRecording(false);
  };

  // Discard the recording (while recording, or from the preview)
  const cancelRecording = () => {
    recordedChunksRef.current = [];
    sendWhenStoppedRef.current = false;
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.onstop = () => releaseMicrophone();
      mediaRecorder.stop();
    } else {
      releaseMicrophone();
    }
    setAudioUrl(null);
    setAudioBlob(null);
    setRecording(false);
    setRecordingPaused(false);
    setRecordingSeconds(0);
    if (recordingIntervalRef.current)
      clearInterval(recordingIntervalRef.current);
    onClose();
  };

  const sendAudioMessage = () => {
    if (!audioBlob) return;
    onClose();
    const replyToId = replyTo?._id || null;
    sendFiles(audioBlob, "audio", replyToId);
    setAudioUrl(null);
    setReplyTo(null);
  };

  // Stop the microphone if the page closes mid-recording
  useEffect(() => () => releaseMicrophone(), []);

  // ---- Files: picked from the menu (sent at once) or pasted (staged until Send) ----
  const [stagedFiles, setStagedFiles] = useState<
    { id: string; file: File; preview: string | null }[]
  >([]);
  // B6: image preview before sending (with caption). Photos picked from menu are staged here.
  const [imageDraft, setImageDraft] = useState<
    { id: string; file: File; preview: string }[]
  >([]);
  const [imageCaption, setImageCaption] = useState("");
  const addMoreImageRef = useRef<HTMLInputElement>(null);

  const fileChangeHandler = (
    e: React.ChangeEvent<HTMLInputElement>,
    key: string,
  ) => {
    const files = e.target?.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (!files.length) return;

    // B6: photos are previewed before sending so the user can add a caption / remove / add more.
    if (key === "Images") {
      const room = Math.max(0, MAX_STAGED - imageDraft.length);
      if (files.length > room)
        toast.info(`You can send up to ${MAX_STAGED} images at a time.`);
      const added = files.slice(0, room).map((file) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        preview: URL.createObjectURL(file),
      }));
      if (added.length) setImageDraft((prev) => [...prev, ...added]);
      return;
    }

    const replyToId = replyTo?._id || null;
    sendFiles(files, key, replyToId);
    setReplyTo(null);
  };

  const removeImageDraft = (id: string) => {
    setImageDraft((prev) => {
      const gone = prev.find((f) => f.id === id);
      if (gone) URL.revokeObjectURL(gone.preview);
      return prev.filter((f) => f.id !== id);
    });
  };

  const closeImageDraft = () => {
    imageDraft.forEach((f) => URL.revokeObjectURL(f.preview));
    setImageDraft([]);
    setImageCaption("");
  };

  const sendImageDraft = () => {
    if (!imageDraft.length) return;
    const files = imageDraft.map((f) => f.file);
    const caption = imageCaption;
    const replyToId = replyTo?._id || null;
    imageDraft.forEach((f) => URL.revokeObjectURL(f.preview));
    setImageDraft([]);
    setImageCaption("");
    setReplyTo(null);
    void sendFiles(files, "Images", replyToId, caption);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files || []);
    if (files.length === 0) return;
    e.preventDefault();
    const room = Math.max(0, MAX_STAGED - stagedFiles.length);
    if (files.length > room)
      toast.info(`You can send up to ${MAX_STAGED} files at a time.`);
    const added = files.slice(0, room).map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      file,
      preview: file.type.startsWith("image/")
        ? URL.createObjectURL(file)
        : null,
    }));
    if (added.length) setStagedFiles((prev) => [...prev, ...added]);
    messageInputRef.current?.focus();
  };

  const removeStagedFile = (id: string) => {
    const gone = stagedFiles.find((f) => f.id === id);
    if (gone?.preview) URL.revokeObjectURL(gone.preview);
    setStagedFiles((prev) => prev.filter((f) => f.id !== id));
  };

  const sendStagedFiles = (replyToId?: string | null) => {
    if (stagedFiles.length === 0) return;
    const files = stagedFiles.map((f) => f.file);
    stagedFiles.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
    setStagedFiles([]);
    const images = files.filter((f) => f.type.startsWith("image/"));
    const videos = files.filter((f) => f.type.startsWith("video/"));
    const others = files.filter(
      (f) => !f.type.startsWith("image/") && !f.type.startsWith("video/"),
    );
    if (images.length) sendFiles(images, "Images", replyToId);
    if (videos.length) sendFiles(videos, "Videos", replyToId);
    if (others.length) sendFiles(others, "Files", replyToId);
  };

  const handleEnterSend = () => {
    const replying = replyTo;
    const hadStaged = stagedFiles.length > 0;
    sendStagedFiles(replying?._id || null);
    if (newMessage.trim()) {
      send(newMessage, replying);
      setNewMessage("");
      setReplyTo(null);
      messageInputRef.current?.focus();
    } else if (hadStaged) {
      setReplyTo(null);
    }
  };

  return (
    <div className="flex h-[100dvh] min-h-0 w-full flex-col overflow-hidden bg-gray-50 md:h-full">
      {/* Header */}
      <div className="sticky top-0 z-20 flex-shrink-0 border-b bg-white shadow-sm">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="-ml-2 text-gray-600 md:hidden"
              aria-label="Back to chats"
              onClick={() => navigate("/chats")}
            >
              <MdArrowBack size={24} />
            </Button>
            <div className="flex min-w-0 flex-1 items-center gap-3 text-left">
              <img
                className="h-10 w-10 flex-shrink-0 rounded-full object-cover"
                src={partner?.avatarUrl ? fileUrl(partner.avatarUrl) : personPic}
                onError={(e) => {
                  e.currentTarget.src = personPic;
                }}
                alt="profile"
              />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-semibold text-gray-900">
                  {partner?.name || "Deleted user"}
                </span>
                <span className="h-4 text-xs text-gray-500">
                  {partnerTyping ? (
                    <span className="font-medium text-green-600">typing...</span>
                  ) : online ? (
                    "Online"
                  ) : (
                    formatLastSeen(partner?.lastSeenAt)
                  )}
                </span>
              </div>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Starred messages"
            title="Starred messages"
            onClick={() => void openStarred()}
          >
            <Star size={19} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Search messages"
            title="Search in chat"
            className={searchOpen ? "bg-purple-100 text-[#641368]" : "text-gray-600"}
            onClick={() => {
              setSearchOpen((v) => {
                const next = !v;
                if (!next) closeSearch();
                else requestAnimationFrame(() => searchInputRef.current?.focus());
                return next;
              });
            }}
          >
            <Search size={20} />
          </Button>
        </div>
        {searchOpen && (
          <div className="flex items-center gap-2 border-t bg-purple-50/60 px-3 py-2">
            <Search size={16} className="shrink-0 text-gray-400" />
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void goToSearchHit(e.shiftKey ? -1 : 1);
                } else if (e.key === "Escape") {
                  closeSearch();
                }
              }}
              placeholder="Search messages"
              aria-label="Search messages in this chat"
              className="min-w-0 flex-1 rounded-md border border-purple-100 bg-white px-2 py-1.5 text-sm outline-none focus:ring-2 focus:ring-[#641368]"
            />
            <span className="w-16 shrink-0 text-center text-xs text-gray-500">
              {searching
                ? "..."
                : searchTotal === 0
                  ? searchQuery.trim()
                    ? "0/0"
                    : ""
                  : `${Math.min(searchIndex + 1, Math.max(searchHits.length, 1))}/${searchTotal}${searchHasMore ? "+" : ""}`}
            </span>
            <Button variant="ghost" size="icon" aria-label="Previous match" className="h-8 w-8" disabled={!searchHits.length && !searchHasMore} onClick={() => void goToSearchHit(-1)}>
              <ChevronUp size={16} />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Next match" className="h-8 w-8" disabled={!searchHits.length && !searchHasMore} onClick={() => void goToSearchHit(1)}>
              <ChevronDown size={16} />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Close search" className="h-8 w-8" onClick={closeSearch}>
              <X size={16} />
            </Button>
          </div>
        )}
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          className="h-full space-y-4 overflow-y-auto overflow-x-hidden bg-gray-50 p-4"
          ref={bottomRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            stickToBottom.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 120;
            if (stickToBottom.current) setNewMessageCount(0);
            if (
              el.scrollTop < 80 &&
              hasMore &&
              !loadingOlder &&
              !loading &&
              messages.length > 0
            ) {
              prependAnchorRef.current = {
                prevHeight: el.scrollHeight,
                prevTop: el.scrollTop,
              };
              void loadOlder().then((added) => {
                if (!added) prependAnchorRef.current = null;
              });
            }
          }}
          style={{ scrollbarWidth: "thin", scrollbarColor: "#641368 #f3e8ff" }}
        >
        <style
          dangerouslySetInnerHTML={{
            __html: `
            div::-webkit-scrollbar {
                width: 6px;
            }
            div::-webkit-scrollbar-track {
                background: #f3e8ff;
            }
            div::-webkit-scrollbar-thumb {
                background: #641368;
                border-radius: 10px;
            }
            div::-webkit-scrollbar-thumb:hover {
                background: #7a1a7e;
            }
            .reply-highlight > div {
                outline: 2px solid #641368;
                outline-offset: 2px;
                border-radius: 12px;
            }
          `,
          }}
        />
        {!loading ? (
          <>
            {loadingOlder && (
              <div className="flex justify-center py-2">
                <LoaderCircle
                  className="h-5 w-5 animate-spin text-[#641368]"
                  aria-label="Loading older messages"
                />
              </div>
            )}
            {error && (
              <p className="mx-auto w-fit rounded-lg bg-white px-4 py-2 text-sm text-red-600 shadow-sm">
                {error}
              </p>
            )}
            {!error && messages.length === 0 && uploads.length === 0 && (
              <div className="flex justify-center">
                <p className="rounded-lg bg-white px-4 py-2 text-sm text-gray-500 shadow-sm">
                  No messages yet. Say hello 👋
                </p>
              </div>
            )}
            {messages.map((msg, msgIndex, list) => {
              const isUserMessage = msg.sender === user?._id;
              const prevMsg = msgIndex > 0 ? list[msgIndex - 1] : null;
              const continuesGroup =
                !!prevMsg && (prevMsg.sender === user?._id) === isUserMessage;
              const showTail = !continuesGroup;
              const isDeleted = !!msg.isDeleted;
              const saved = msg.status !== "sending" && msg.status !== "failed";
              const canDeleteForEveryone =
                isUserMessage &&
                saved &&
                !isDeleted &&
                Date.now() - new Date(msg.createdAt).getTime() <=
                  DELETE_FOR_EVERYONE_WINDOW_MS;
              const canEdit =
                isUserMessage &&
                saved &&
                !isDeleted &&
                Date.now() - new Date(msg.createdAt).getTime() <=
                  EDIT_WINDOW_MS;
              return (
                <div
                  className={`group flex ${isUserMessage ? "justify-end" : "justify-start"} ${continuesGroup ? "!mt-1" : ""}`}
                  data-message-id={msg._id}
                  key={msg._id}
                  onPointerDown={onMessagePointerDown(msg._id)}
                  onPointerUp={clearLongPress}
                  onPointerCancel={clearLongPress}
                  onPointerMove={onMessagePointerMove}
                  onPointerLeave={clearLongPress}
                  onContextMenu={suppressContextMenu}
                >
                  <div
                    className={`flex max-w-[85%] flex-col ${isUserMessage ? "items-end" : "items-start"} lg:max-w-2xl`}
                  >
                  <div
                    className={`relative w-full rounded-xl border px-4 py-3 shadow-sm ${
                      isUserMessage
                        ? "border-[#FFE1FE] bg-[#FFE1FE] text-black"
                        : "border-gray-200 bg-white text-gray-900"
                    } ${showTail ? (isUserMessage ? "rounded-tr-none" : "rounded-tl-none") : ""}`}
                  >
                    {/* Pointed tail at the top corner on the sender's side: 8 px stick out into the list's padding and 2 px lie over the bubble's border */}
                    {showTail &&
                      (isUserMessage ? (
                        <svg
                          aria-hidden
                          width="10"
                          height="12"
                          viewBox="0 0 10 12"
                          className="pointer-events-none absolute"
                          style={{ top: -1, right: -9 }}
                        >
                          <path d="M0 0 H10 L2 12 H0 Z" fill="#FFE1FE" />
                        </svg>
                      ) : (
                        <svg
                          aria-hidden
                          width="10"
                          height="12"
                          viewBox="0 0 10 12"
                          className="pointer-events-none absolute"
                          style={{ top: -1, left: -9 }}
                        >
                          <path d="M10 0 H0 L8 12 H10 Z" fill="#FFFFFF" />
                          {/* the bubble's grey border, continued around the tail */}
                          <path
                            d="M10 0.5 H0.9 L8.5 12"
                            fill="none"
                            stroke="#E5E7EB"
                            strokeWidth="1"
                          />
                        </svg>
                      ))}
                    {isDeleted ? (
                      <p className="py-1 text-sm italic text-gray-500">
                        This message was deleted
                      </p>
                    ) : (
                      <>
                    {msg.forwarded && <p className="mb-1 flex items-center gap-1 text-[11px] italic text-gray-500"><Forward size={12} /> Forwarded</p>}
                    {msg.replyTo && (
                      <button
                        type="button"
                        onClick={() => void scrollToMessage(msg.replyTo!._id)}
                        className={`mb-2 block w-full rounded-md border-l-4 px-2 py-1.5 text-left text-xs transition ${isUserMessage ? "border-[#641368] bg-white/60 hover:bg-white" : "border-gray-300 bg-gray-50 hover:bg-gray-100"}`}
                        title="Jump to the original message"
                      >
                        <span className="block font-semibold text-[#641368]">
                          {msg.replyTo.sender === user?._id
                            ? "You"
                            : partner?.name || "User"}
                        </span>
                        <span className="block truncate text-gray-600">
                          {msg.replyTo.deleted
                            ? "Message deleted"
                            : msg.replyTo.content?.trim() ||
                              (msg.replyTo.attachments?.length
                                ? `Attachment${msg.replyTo.attachments.length > 1 ? "s" : ""}`
                                : "Message")}
                        </span>
                      </button>
                    )}
                    {msg.attachments?.map((attachment, index) => (
                      <div className="mb-2 max-w-[100%]" key={index}>
                        <RenderAttachment
                          file={fileFormat(attachment.url, attachment.kind)}
                          url={fileUrl(attachment.url)}
                          name={attachment.name}
                        />
                      </div>
                    ))}
                    {editing?.id === msg._id ? (
                      <div className="w-64 max-w-full sm:w-80">
                        <textarea
                          aria-label="Edit message"
                          autoFocus
                          rows={3}
                          maxLength={4000}
                          value={editing.text}
                          onChange={(e) =>
                            setEditing({ id: msg._id, text: e.target.value })
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              void saveEdit();
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              setEditing(null);
                            }
                          }}
                          className="w-full resize-none rounded-md border border-purple-200 bg-white p-2 text-sm text-gray-900 outline-none focus:ring-2 focus:ring-[#641368]"
                        />
                        <div className="mt-1 flex justify-end gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => setEditing(null)}
                            className="rounded px-2 py-1 text-gray-600 hover:bg-black/5"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void saveEdit()}
                            disabled={!editing.text.trim()}
                            className="rounded bg-[#641368] px-2 py-1 font-medium text-white disabled:opacity-50"
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      /* A very long word (or link) breaks inside the bubble instead of running out of it */
                      msg.content && (
                        <LinkifiedText
                          className="whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere] sm:text-base"
                          text={msg.content.trim()}
                          highlight={searchOpen ? searchQuery : undefined}
                        />
                      )
                    )}
                      </>
                    )}
                    <p
                      className={`mt-1 flex items-center justify-end gap-1 text-right text-[10px] ${isUserMessage ? "text-black/60" : "text-gray-400"}`}
                    >
                      <span>{formatClock(msg.createdAt)}</span>
                      {msg.editedAt && <span title="Edited">edited</span>}
                      {saved && !isDeleted && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              aria-label="Message actions"
                              title="Message actions"
                              className="-my-1 rounded p-1 text-gray-500 hover:bg-black/5"
                            >
                              <Reply className="h-3.5 w-3.5" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent side="top" align="end" className="w-48 rounded-lg p-1 text-sm">
                            <DropdownMenuItem
                              className="cursor-pointer gap-2 rounded px-2 py-1.5"
                              onSelect={() => {
                                setReplyTo(msg);
                                messageInputRef.current?.focus();
                              }}
                            >
                              <Reply size={16} /> Reply
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="cursor-pointer gap-2 rounded px-2 py-1.5"
                              onSelect={() => void setStarred(msg._id, !msg.isStarred)}
                            >
                              <Star size={16} /> {msg.isStarred ? 'Unstar message' : 'Star message'}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="cursor-pointer gap-2 rounded px-2 py-1.5"
                              onSelect={() => {
                                setForwardMessage(msg);
                                setForwardTargets([]);
                              }}
                            >
                              <Forward size={16} /> Forward
                            </DropdownMenuItem>
                            {isUserMessage && (
                              <>
                                {canEdit && (
                                  <DropdownMenuItem
                                    className="cursor-pointer gap-2 rounded px-2 py-1.5"
                                    onSelect={() =>
                                      setEditing({ id: msg._id, text: msg.content })
                                    }
                                  >
                                    <Pencil size={16} /> Edit
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem
                                  className="cursor-pointer gap-2 rounded px-2 py-1.5"
                                  onSelect={() => void deleteMessage(msg._id, "me")}
                                >
                                  <MdDelete size={16} /> Delete for me
                                </DropdownMenuItem>
                                {canDeleteForEveryone && (
                                  <DropdownMenuItem
                                    className="cursor-pointer gap-2 rounded px-2 py-1.5 text-red-600 focus:text-red-700"
                                    onSelect={() => void deleteMessage(msg._id, "everyone")}
                                  >
                                    <MdDelete size={16} /> Delete for everyone
                                  </DropdownMenuItem>
                                )}
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                      {isUserMessage && (
                        <span>
                          {msg.status === "sending" && (
                            <Clock className="inline h-3 w-3 text-gray-500" />
                          )}
                          {msg.status === "failed" && (
                            <button
                              type="button"
                              onClick={() => retry(msg._id)}
                              className="font-medium text-red-600 underline"
                            >
                              Not sent, tap to retry
                            </button>
                          )}
                          {(!msg.status || msg.status === "sent") && (
                            <Check className="inline h-3 w-3 text-gray-500" />
                          )}
                          {msg.status === "delivered" && (
                            <CheckCheck className="inline h-3.5 w-3.5 text-gray-500" />
                          )}
                          {msg.status === "read" && (
                            <CheckCheck className="inline h-3.5 w-3.5 text-sky-500" />
                          )}
                        </span>
                      )}
                    </p>
                  </div>
                  {!!msg.reactions?.length && (
                    <div className={`mt-1 flex flex-wrap gap-1 ${isUserMessage ? "justify-end" : "justify-start"}`}>
                      {msg.reactions.map((r) => {
                        const mine = r.users.includes(me);
                        return (
                          <button
                            key={r.emoji}
                            type="button"
                            aria-label={`${r.emoji} ${r.count}${mine ? ", remove your reaction" : ", add reaction"}`}
                            title={
                              mine
                                ? "Remove your reaction"
                                : `React with ${r.emoji}`
                            }
                            onClick={() => void toggleReaction(msg._id, r.emoji)}
                            className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition ${
                              mine
                                ? "border-[#641368] bg-purple-100 text-[#641368]"
                                : "border-gray-200 bg-white text-gray-600 hover:bg-purple-50"
                            }`}
                          >
                            <span>{r.emoji}</span>
                            <span className="font-semibold">{r.count}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  </div>
                </div>
              );
            })}
            {uploads.map((u) => (
              <div className="flex justify-end" key={u.id}>
                <div className="flex items-center gap-2 rounded-xl border border-[#FFE1FE] bg-[#FFE1FE]/70 px-4 py-3 text-sm text-gray-700 shadow-sm">
                  <LoaderCircle className="h-4 w-4 animate-spin text-[#641368]" />
                  <span>Sending {u.label}…</span>
                </div>
              </div>
            ))}
          </>
        ) : (
          <div className="flex flex-col items-center space-y-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <div
                key={index}
                className={`flex w-full ${index % 2 === 0 ? "justify-end" : "justify-start"}`}
              >
                <Skeleton
                  className={`h-16 w-[70%] rounded-xl ${index % 2 === 0 ? "bg-orange-100" : "bg-gray-100"}`}
                />
              </div>
            ))}
          </div>
        )}
        </div>

        {newMessageCount > 0 && (
          <button
            type="button"
            aria-label="Scroll to latest messages"
            onClick={() => scrollToBottom("smooth")}
            className="absolute bottom-4 right-4 z-10 flex items-center gap-1.5 rounded-full bg-[#641368] px-3 py-2 text-sm font-medium text-white shadow-lg transition hover:bg-[#7a1a7e]"
          >
            <ChevronDown className="h-4 w-4" />
            <span>{newMessageCount} new</span>
          </button>
        )}
      </div>

      {/* Typing indicator bar, just above the input */}
      {partnerTyping && (
        <div className="bg-transparent px-3 py-1.5 sm:px-4">
          <div className="flex w-full items-center justify-start">
            <div className="flex items-center gap-2 rounded-full border border-purple-200 bg-white/90 px-3.5 py-1.5 shadow-sm backdrop-blur-sm">
              <span className="text-xs font-medium text-purple-700">
                {partner?.name || "User"} is typing
              </span>
              <div className="flex items-center gap-1">
                <span
                  className="h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600"
                  style={{ animationDelay: "0ms" }}
                />
                <span
                  className="h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600"
                  style={{ animationDelay: "150ms" }}
                />
                <span
                  className="h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600"
                  style={{ animationDelay: "300ms" }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Message Input */}
      <div
        className="sticky bottom-0 z-10 border-t border-purple-100/80 bg-white/95 px-2 pt-2 backdrop-blur sm:px-4"
        style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}
      >
        <input
          type="file"
          multiple
          accept="image/png, image/jpeg, image/jpg, image/gif"
          style={{ display: "none" }}
          onChange={(e) => fileChangeHandler(e, "Images")}
          ref={imageRef}
        />
        <input
          type="file"
          multiple
          accept=".pdf,.doc,.docx"
          style={{ display: "none" }}
          onChange={(e) => fileChangeHandler(e, "Files")}
          ref={fileRef}
        />
        <input
          type="file"
          multiple
          accept="video/*"
          style={{ display: "none" }}
          onChange={(e) => fileChangeHandler(e, "Videos")}
          ref={videoRef}
        />
        {imageDraft.length > 0 && (
          <div className="mb-2 rounded-xl border border-purple-100 bg-purple-50/40 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-[#641368]">
                Preview {imageDraft.length} photo{imageDraft.length > 1 ? "s" : ""}
              </p>
              <button
                type="button"
                aria-label="Close image preview"
                onClick={closeImageDraft}
                className="rounded p-1 text-gray-500 hover:bg-purple-100"
              >
                <X size={18} />
              </button>
            </div>
            <div className="mb-3 grid max-h-72 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
              {imageDraft.map((item) => (
                <div key={item.id} className="relative overflow-hidden rounded-lg border border-purple-100 bg-black/5">
                  <img
                    src={item.preview}
                    alt={item.file.name || "Selected image"}
                    className="max-h-72 w-full object-contain"
                  />
                  <button
                    type="button"
                    aria-label={`Remove ${item.file.name || "image"}`}
                    onClick={() => removeImageDraft(item.id)}
                    className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
            <input
              value={imageCaption}
              onChange={(e) => setImageCaption(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  sendImageDraft();
                }
              }}
              placeholder="Add a caption..."
              aria-label="Image caption"
              className="mb-3 w-full rounded-lg border border-purple-100 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#641368]"
            />
            <div className="flex items-center justify-between gap-2">
              <div>
                <input
                  ref={addMoreImageRef}
                  type="file"
                  multiple
                  accept="image/png, image/jpeg, image/jpg, image/gif"
                  className="hidden"
                  onChange={(e) => fileChangeHandler(e, "Images")}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => addMoreImageRef.current?.click()}
                  disabled={imageDraft.length >= MAX_STAGED}
                >
                  Add more
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={closeImageDraft}>
                  Cancel
                </Button>
                <Button type="button" size="sm" className="bg-[#641368] text-white hover:bg-[#7a1a7e]" onClick={sendImageDraft}>
                  <MdSend className="mr-1" /> Send
                </Button>
              </div>
            </div>
          </div>
        )}
        {replyTo && (
          <div className="mb-2 flex items-start justify-between gap-2 rounded-lg border-l-4 border-[#641368] bg-purple-50 px-3 py-2 text-sm">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#641368]">
                Replying to {replyTo.sender === user?._id ? "yourself" : (partner?.name || "User")}
              </p>
              <p className="truncate text-gray-600">
                {replyTo.content?.trim() || (replyTo.attachments?.length ? `Attachment${replyTo.attachments.length > 1 ? "s" : ""}` : "Message")}
              </p>
            </div>
            <button
              type="button"
              aria-label="Cancel reply"
              onClick={() => setReplyTo(null)}
              className="shrink-0 rounded p-1 text-gray-500 hover:bg-purple-100"
            >
              ✕
            </button>
          </div>
        )}
        {stagedFiles.length > 0 && (
          <div className="mb-2 flex gap-2 overflow-x-auto px-1 pb-1">
            {stagedFiles.map(({ id, file, preview }) => (
              <div
                key={id}
                className="relative flex h-20 w-20 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg border border-purple-100 bg-purple-50"
              >
                {preview ? (
                  <img
                    src={preview}
                    alt={file.name || "Pasted image"}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="line-clamp-3 break-all px-1.5 text-center text-[10px] text-gray-700">
                    {file.name || "File"}
                  </span>
                )}
                <button
                  type="button"
                  aria-label="Remove"
                  onClick={() => removeStagedFile(id)}
                  className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-xs text-white hover:bg-black/80"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <ChatComposer
          textareaRef={messageInputRef}
          placeholder="Type a message"
          disabled={!partner}
          value={newMessage}
          onChange={(e) => {
            setNewMessage(e.target.value);
            if (e.target.value.trim()) notifyTyping();
          }}
          onSend={handleEnterSend}
          onPaste={handlePaste}
          leading={
            <>
              <EmojiPicker onSelect={insertEmoji} disabled={!partner} />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    type="button"
                    aria-label="Attach a file"
                    title="Attach a file"
                    className={composerIconClass}
                  >
                    <MdAttachFile />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  side="top"
                  align="start"
                  className="w-44 rounded-xl border-gray-200 p-1.5 shadow-lg"
                >
                  <DropdownMenuItem
                    onSelect={() =>
                      setTimeout(() => imageRef.current?.click(), 0)
                    }
                    className="cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800"
                  >
                    <MdImage size={18} className="text-purple-600" />
                    Photo
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() =>
                      setTimeout(() => videoRef.current?.click(), 0)
                    }
                    className="cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800"
                  >
                    <MdVideocam size={18} className="text-purple-600" />
                    Video
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() =>
                      setTimeout(() => fileRef.current?.click(), 0)
                    }
                    className="cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800"
                  >
                    <MdFileCopy size={18} className="text-purple-600" />
                    Document
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {recording && (
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    type="button"
                    aria-label="Discard recording"
                    title="Discard recording"
                    onClick={cancelRecording}
                    className={`${composerIconClass} text-red-500 hover:text-red-600`}
                  >
                    <MdDelete />
                  </Button>
                  <span className="ml-1 flex shrink-0 items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-red-600">
                    <span
                      className={`h-1.5 w-1.5 rounded-full bg-red-500 ${recordingPaused ? "" : "animate-pulse"}`}
                    />
                    {Math.floor(recordingSeconds / 60)}:
                    {String(recordingSeconds % 60).padStart(2, "0")}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    type="button"
                    aria-label={
                      recordingPaused ? "Resume recording" : "Pause recording"
                    }
                    title={
                      recordingPaused ? "Resume recording" : "Pause recording"
                    }
                    onClick={togglePauseRecording}
                    className={`${composerIconClass} text-red-500 hover:text-red-600`}
                  >
                    {recordingPaused ? <MdMic /> : <MdPause />}
                  </Button>
                </>
              )}
            </>
          }
          action={
            recording ? (
              <Button
                type="button"
                aria-label="Send voice message"
                title="Send voice message"
                onClick={() => stopRecording(true)}
                className={composerActionClass}
              >
                <MdSend className="ml-0.5" />
              </Button>
            ) : newMessage.trim() || stagedFiles.length > 0 ? (
              <Button
                type="button"
                aria-label="Send message"
                title="Send message"
                onClick={handleEnterSend}
                className={composerActionClass}
              >
                <MdSend className="ml-0.5" />
              </Button>
            ) : (
              <Button
                type="button"
                aria-label="Record voice message"
                title="Record voice message"
                ref={micButtonRef}
                onClick={() => { if (!recording) void startRecording(); }}
                onPointerDown={beginHoldRecording}
                onPointerMove={updateHoldGesture}
                onPointerUp={endHoldRecording}
                onPointerCancel={endHoldRecording}
                className={`${composerActionClass} sm:bg-transparent sm:text-gray-500 sm:shadow-none sm:hover:bg-gray-100 sm:hover:text-purple-700 sm:[&_svg]:size-[22px]`}
              >
                <MdMic />
              </Button>
            )
          }
        />
      </div>

      {/* Long-press reaction picker */}
      {reactionMenu && (
        <div
          data-reaction-menu
          role="menu"
          aria-label="Pick a reaction"
          className="fixed z-[300] w-56 rounded-xl border border-purple-100 bg-white p-2 shadow-xl"
          style={{ left: reactionMenu.x, top: reactionMenu.y }}
        >
          <p className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wide text-purple-700">
            React
          </p>
          <div className="flex flex-wrap gap-1">
            {MORE_REACTIONS.map((emoji) => {
              const mine = menuMessage?.reactions?.some(
                (r) => r.emoji === emoji && r.users.includes(me),
              );
              return (
                <button
                  key={emoji}
                  type="button"
                  role="menuitem"
                  aria-label={`React ${emoji}`}
                  onClick={() => {
                    void toggleReaction(reactionMenu.messageId, emoji);
                    setReactionMenu(null);
                  }}
                  className={`flex h-9 w-9 items-center justify-center rounded-lg text-xl hover:bg-purple-100 ${
                    mine ? "bg-purple-100 ring-1 ring-[#641368]" : ""
                  }`}
                >
                  {emoji}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              void toggleReaction(reactionMenu.messageId, "");
              setReactionMenu(null);
            }}
            className="mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-red-600 hover:bg-red-50"
          >
            <X size={15} /> Remove my reaction
          </button>
        </div>
      )}

      <Dialog open={starredOpen} onOpenChange={setStarredOpen}>
        <DialogContent>
          <DialogTitle>Starred messages</DialogTitle>
          <div className="max-h-[60vh] space-y-2 overflow-y-auto">
            {starredLoading ? <p className="py-6 text-center text-sm text-gray-500">Loading…</p> : starredMessages.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No starred messages yet.</p> : starredMessages.map((item) => {
              const sourceChat = availableChats.find((candidate) => candidate._id === item.chat);
              const preview = item.content?.trim() || (item.attachments?.length ? 'Attachment' : 'Message');
              return <div key={item._id} className="flex items-center gap-2 rounded-lg border p-2">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { setStarredOpen(false); if (item.chat !== chat._id) navigate(`/chats/${item.chat}`); else void scrollToMessage(item._id); }}>
                  <span className="block text-xs font-semibold text-[#641368]">{sourceChat?.partner?.name || 'Chat'}</span>
                  <span className="block truncate text-sm text-gray-700">{preview}</span>
                </button>
                <button type="button" aria-label="Unstar message" className="rounded p-2 text-amber-500 hover:bg-amber-50" onClick={() => { void setStarred(item._id, false); setStarredMessages((prev) => prev.filter((message) => message._id !== item._id)); }}><Star size={16} fill="currentColor" /></button>
              </div>;
            })}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!forwardMessage} onOpenChange={(open) => { if (!open && !forwarding) { setForwardMessage(null); setForwardTargets([]); } }}>
        <DialogContent>
          <DialogTitle>Forward message</DialogTitle>
          <p className="truncate rounded bg-gray-50 p-2 text-sm text-gray-600">{forwardMessage?.content?.trim() || (forwardMessage?.attachments?.length ? 'Attachment' : 'Message')}</p>
          <div className="max-h-[45vh] space-y-1 overflow-y-auto">
            {availableChats.filter((candidate) => candidate._id !== chat._id).map((candidate) => <label key={candidate._id} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-purple-50">
              <input type="checkbox" checked={forwardTargets.includes(candidate._id)} disabled={!forwardTargets.includes(candidate._id) && forwardTargets.length >= 10} onChange={(event) => setForwardTargets((prev) => event.target.checked ? [...prev, candidate._id] : prev.filter((id) => id !== candidate._id))} />
              <span className="truncate text-sm">{candidate.partner?.name || 'Deleted user'}</span>
            </label>)}
            {availableChats.filter((candidate) => candidate._id !== chat._id).length === 0 && <p className="py-4 text-center text-sm text-gray-500">No other chats available.</p>}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={forwarding} onClick={() => setForwardMessage(null)}>Cancel</Button>
            <Button disabled={!forwardTargets.length || forwarding} onClick={() => void forwardSelected()}>{forwarding ? 'Forwarding…' : `Forward${forwardTargets.length ? ` (${forwardTargets.length})` : ''}`}</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Voice Message Preview Modal */}
      <Dialog open={isOpen}>
        <DialogContent>
          <DialogTitle>Preview Voice Message</DialogTitle>
          <DialogClose />
          {audioUrl && <RenderAttachment file="audio" url={audioUrl} />}
          <div className="mt-4 flex justify-end">
            <Button className="mr-3" onClick={cancelRecording}>
              Cancel
            </Button>
            <Button onClick={sendAudioMessage}>Send Voice Message</Button>
          </div>
        </DialogContent>
      </Dialog>
      {recording && holdPointerIdRef.current !== null && (
        <div className={`fixed bottom-24 left-1/2 z-[250] -translate-x-1/2 rounded-full px-4 py-2 text-sm font-medium text-white shadow-lg ${holdToCancel ? "bg-red-600" : "bg-gray-900/85"}`}>
          {holdToCancel ? "Release to cancel" : "Recording · slide up or left to cancel"}
        </div>
      )}
    </div>
  );
};
