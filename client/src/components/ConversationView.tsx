import { Check, CheckCheck, Clock, LoaderCircle, Search, X, ChevronUp, ChevronDown, Smile, Reply, Pencil, ArrowDown } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MdArrowBack, MdAttachFile, MdDelete, MdFileCopy, MdImage, MdMic, MdPause, MdSend, MdVideocam } from 'react-icons/md';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { Skeleton } from '~/components/ui/skeleton';
import { ChatComposer, composerActionClass, composerIconClass } from '~/components/chat-composer';
import LinkifiedText from '~/components/LinkifiedText';
import RenderAttachment from '~/components/RenderAttachment';
import { useAuth } from '~/context/AuthContext';
import { useSocket } from '~/context/SocketContext';
import { useConversation } from '~/hooks/useConversation';
import { api, fileUrl, errorMessage } from '~/lib/api';
import type { ChatSummary, Message, ReplyRef } from '~/types';
import { fileFormat } from '~/utils/files';
import { formatClock, formatDayLabel, formatLastSeen } from '~/utils/format';
import { getChatPassphrase, setChatPassphrase } from '~/lib/e2ee';
// (merge handled in hook)

const MAX_STAGED = 5;
const personPic = '/assets/person.jpg';
const EMOJI_CATS: { name: string; items: string[] }[] = [
	{ name: 'Smileys', items: ['😀','😁','😂','🤣','😊','😍','😘','😎','🤔','😢','😭','😡','👍','🙏','👏','🎉'] },
	{ name: 'Gestures', items: ['👌','🤝','🙌','💪','👋','🤞','✌️','🤙','👀','💯','🔥','❤️'] },
	{ name: 'Things', items: ['📎','📷','🎵','✅','⭐','💡','📌','🚀','☕','🍕','🌟','💬'] },
];
const QUICK_REACTIONS = ['👍','❤️','😂','😮','😢','🙏'];

function dayKey(d: string) { const x = new Date(d); return `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`; }
function snippet(m: Message | ReplyRef | null | undefined) {
	if (!m) return '';
	if ((m as any).deletedForEveryone) return 'This message was deleted';
	const text = (m as any).content || '';
	if (text) return text;
	const atts = (m as any).attachments || [];
	if (atts.length) return `📎 ${atts[0].kind || 'Attachment'}`;
	return '';
}
function escapeRegExp(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

const Highlighted = ({ text, q }: { text: string; q: string }) => {
	if (!q.trim()) return <>{text}</>;
	const parts = text.split(new RegExp(`(${escapeRegExp(q)})`, 'ig'));
	return <>{parts.map((p, i) => p.toLowerCase() === q.toLowerCase() ? <mark key={i} className='bg-yellow-200 rounded px-0.5'>{p}</mark> : <span key={i}>{p}</span>)}</>;
};

export const ConversationView = ({ chat }: { chat: ChatSummary }) => {
	const navigate = useNavigate();
	const { user } = useAuth();
	const { onlineUsers } = useSocket();
	const { messages, uploads, loading, loadingOlder, hasMore, error, partnerTyping, send, sendFiles, retry, notifyTyping, loadOlder, loadAround, editMessage, deleteMessage, reactToMessage } = useConversation(chat._id);
	const listRef = useRef<HTMLDivElement>(null);
	const stickToBottom = useRef(true);
	const messageInputRef = useRef<HTMLTextAreaElement>(null);
	const imageRef = useRef<HTMLInputElement>(null);
	const fileRef = useRef<HTMLInputElement>(null);
	const videoRef = useRef<HTMLInputElement>(null);
	const [newMessage, setNewMessage] = useState('');
	const [replyTo, setReplyTo] = useState<Message | null>(null);
	const [editing, setEditing] = useState<Message | null>(null);
	const [showPicker, setShowPicker] = useState(false);
	const [pickerCat, setPickerCat] = useState(0);
	const pickerRef = useRef<HTMLDivElement>(null);
	const [menuFor, setMenuFor] = useState<string | null>(null);
	const [newCount, setNewCount] = useState(0);
	const prevLenRef = useRef(0);
	const prevChatRef = useRef(chat._id);
	const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});
	const [highlightId, setHighlightId] = useState<string | null>(null);

	// search (B5)
	const [searchOpen, setSearchOpen] = useState(false);
	const [searchQ, setSearchQ] = useState('');
	const [searchResults, setSearchResults] = useState<Message[]>([]);
	const [searchIdx, setSearchIdx] = useState(0);
	const [searching, setSearching] = useState(false);
	const searchInputRef = useRef<HTMLInputElement>(null);

	const partner = chat.partner;
	const online = !!partner && (onlineUsers.has(partner._id) || !!partner.online);
	const me = user?._id ?? '';
	const lastSeen = (partner as any)?.lastSeenAt;
	const isGroup = !!(chat as any).isGroup;
	const chatName = isGroup ? ((chat as any).name || 'Group') : (partner?.name || 'Deleted user');
	const members = ((chat as any).participants || []) as Array<{ _id: string; name: string }>;

	// reset on chat change
	useEffect(() => { setNewCount(0); prevLenRef.current = 0; prevChatRef.current = chat._id; setReplyTo(null); setEditing(null); setSearchOpen(false); setSearchQ(''); setSearchResults([]); stickToBottom.current = true; }, [chat._id]);

	// A2: detect new incoming messages while scrolled up
	useEffect(() => {
		if (prevChatRef.current !== chat._id) { prevLenRef.current = messages.length; prevChatRef.current = chat._id; return; }
		if (messages.length > prevLenRef.current) {
			const added = messages.slice(prevLenRef.current);
			const incoming = added.filter((m) => m.sender !== me && !String(m._id).startsWith('upload-'));
			if (!stickToBottom.current && incoming.length) setNewCount((c) => c + incoming.length);
		}
		prevLenRef.current = messages.length;
	}, [messages, me, chat._id]);

	// follow new messages unless scrolled up (own messages always scroll down)
	useLayoutEffect(() => {
		const el = listRef.current;
		if (!el) return;
		const last = messages[messages.length - 1];
		const isOwn = last?.sender === me;
		if (stickToBottom.current || isOwn) {
			el.scrollTop = el.scrollHeight;
			if (stickToBottom.current) setNewCount(0);
		}
	}, [messages, uploads, partnerTyping, loading, me]);

	// A1: load older when scrolled to top, preserve scroll position
	const onScroll = async (e: React.UIEvent<HTMLDivElement>) => {
		const el = e.currentTarget;
		stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
		if (stickToBottom.current) setNewCount(0);
		if (el.scrollTop < 60 && hasMore && !loadingOlder && !loading) {
			const prevHeight = el.scrollHeight;
			const prevTop = el.scrollTop;
			await loadOlder();
			requestAnimationFrame(() => {
				const el2 = listRef.current;
				if (el2) el2.scrollTop = el2.scrollHeight - prevHeight + prevTop;
			});
		}
	};

	const scrollToBottom = () => { const el = listRef.current; if (el) { el.scrollTop = el.scrollHeight; stickToBottom.current = true; setNewCount(0); } };

	const scrollToMessage = async (id: string) => {
		const tryScroll = () => {
			const el = msgRefs.current[id];
			if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); setHighlightId(id); setTimeout(() => setHighlightId((h) => (h === id ? null : h)), 1500); return true; }
			return false;
		};
		if (tryScroll()) return;
		try { await loadAround(id); } catch { /* ignore */ }
		setTimeout(() => { if (!tryScroll()) { /* give up */ } }, 100);
	};

	// B5 search
	useEffect(() => { if (searchOpen) setTimeout(() => searchInputRef.current?.focus(), 0); }, [searchOpen]);
	const runSearch = async () => {
		const q = searchQ.trim();
		if (!q) { setSearchResults([]); setSearchIdx(0); return; }
		setSearching(true);
		try {
			const { data } = await api.get(`/messages/${chat._id}/search`, { params: { q, limit: 200 } });
			const results = (data.messages || []) as Message[];
			setSearchResults(results);
			setSearchIdx(0);
			if (results.length) await jumpToSearch(0, results);
		} catch (err) { toast.error(errorMessage(err, 'Search failed')); }
		finally { setSearching(false); }
	};
	const jumpToSearch = async (idx: number, results = searchResults) => {
		if (!results.length) return;
		const safe = (idx + results.length) % results.length;
		setSearchIdx(safe);
		const target = results[safe];
		if (!messages.find((m) => m._id === target._id)) {
			try { await loadAround(target._id); } catch {}
		}
		setTimeout(() => scrollToMessage(target._id), 80);
	};

	// close emoji picker on outside click
	useEffect(() => {
		if (!showPicker) return;
		const onDown = (e: MouseEvent) => { if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) setShowPicker(false); };
		document.addEventListener('mousedown', onDown);
		return () => document.removeEventListener('mousedown', onDown);
	}, [showPicker]);

	useEffect(() => {
		if (!menuFor) return;
		const onDown = (e: MouseEvent) => {
			const target = e.target as HTMLElement;
			if (target.closest('[data-msg-menu]') || target.closest('[data-msg-menu-btn]')) return;
			setMenuFor(null);
		};
		document.addEventListener('mousedown', onDown);
		return () => document.removeEventListener('mousedown', onDown);
	}, [menuFor]);

	const insertEmoji = (emoji: string) => {
		const el = messageInputRef.current;
		if (!el) { setNewMessage((v) => v + emoji); return; }
		const start = el.selectionStart ?? newMessage.length;
		const end = el.selectionEnd ?? newMessage.length;
		const next = newMessage.slice(0, start) + emoji + newMessage.slice(end);
		setNewMessage(next);
		requestAnimationFrame(() => { el.focus(); const pos = start + emoji.length; el.setSelectionRange(pos, pos); });
	};

	// ---- Voice notes ----
	const [recording, setRecording] = useState(false);
	const [recordingPaused, setRecordingPaused] = useState(false);
	const [recordingSeconds, setRecordingSeconds] = useState(0);
	const [mediaRecorder, setMediaRecorder] = useState<MediaRecorder | null>(null);
	const [audioUrl, setAudioUrl] = useState<string | null>(null);
	const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
	const [isOpen, setIsOpen] = useState(false);
	const [recordingUi, setRecordingUi] = useState<'idle' | 'hold' | 'locked'>('idle');
	const [slideCancel, setSlideCancel] = useState(false);
	const recordingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const recordedChunksRef = useRef<Blob[]>([]);
	const sendWhenStoppedRef = useRef(false);
	const mediaStreamRef = useRef<MediaStream | null>(null);
	const holdStartXRef = useRef<number | null>(null);
	const holdPointerIdRef = useRef<number | null>(null);
	const discardOnStopRef = useRef(false);
	const onOpen = () => setIsOpen(true);
	const onClose = () => setIsOpen(false);

	const releaseMicrophone = () => { mediaStreamRef.current?.getTracks().forEach((track) => track.stop()); mediaStreamRef.current = null; };
	const startRecording = async (mode: 'hold' | 'locked' = 'locked') => {
		try {
			const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			mediaStreamRef.current = stream;
			const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
			const mimeType = preferred.find((type) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(type));
			const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
			recordedChunksRef.current = []; sendWhenStoppedRef.current = false; discardOnStopRef.current = false;
			recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) recordedChunksRef.current.push(ev.data); };
			recorder.onstop = () => {
				releaseMicrophone();
				const type = (recorder.mimeType || 'audio/webm').split(';')[0];
				const blob = new Blob(recordedChunksRef.current, { type });
				recordedChunksRef.current = [];
				if (discardOnStopRef.current) { discardOnStopRef.current = false; sendWhenStoppedRef.current = false; return; }
				if (blob.size === 0) return;
				if (sendWhenStoppedRef.current) { sendWhenStoppedRef.current = false; sendFiles(blob, 'audio', { replyTo: replyTo?._id || null }); setReplyTo(null); return; }
				setAudioBlob(blob); setAudioUrl(URL.createObjectURL(blob)); onOpen();
			};
			setMediaRecorder(recorder); recorder.start(); setRecording(true); setRecordingUi(mode); setSlideCancel(false); setRecordingSeconds(0);
			recordingIntervalRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
		} catch (err) { console.error('Error accessing microphone:', err); releaseMicrophone(); setRecording(false); setRecordingUi('idle'); toast.error('Error accessing microphone'); }
	};
	const startRecordingTimer = () => { if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current); recordingIntervalRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000); };
	const togglePauseRecording = () => {
		if (!mediaRecorder) return;
		if (mediaRecorder.state === 'recording') { mediaRecorder.pause(); if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current); setRecordingPaused(true); }
		else if (mediaRecorder.state === 'paused') { mediaRecorder.resume(); startRecordingTimer(); setRecordingPaused(false); }
	};
	const stopRecording = (sendNow = false) => {
		setRecordingPaused(false); sendWhenStoppedRef.current = sendNow;
		if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop(); else releaseMicrophone();
		setRecording(false); setRecordingUi('idle'); setSlideCancel(false); holdStartXRef.current = null; holdPointerIdRef.current = null;
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
	};
	const cancelRecording = () => {
		recordedChunksRef.current = []; sendWhenStoppedRef.current = false; discardOnStopRef.current = false;
		if (mediaRecorder && mediaRecorder.state !== 'inactive') { mediaRecorder.onstop = () => releaseMicrophone(); mediaRecorder.stop(); } else { releaseMicrophone(); }
		setAudioUrl(null); setAudioBlob(null); setRecording(false); setRecordingPaused(false); setRecordingSeconds(0); setRecordingUi('idle'); setSlideCancel(false);
		holdStartXRef.current = null; holdPointerIdRef.current = null; holdPendingRef.current = null;
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current); onClose();
	};
	const sendAudioMessage = () => { if (!audioBlob) return; onClose(); sendFiles(audioBlob, 'audio', { replyTo: replyTo?._id || null }); setReplyTo(null); setAudioUrl(null); };
	useEffect(() => () => releaseMicrophone(), []);

	// C1: hold-to-record + slide-to-cancel (touch). Desktop keeps click-to-start.
	const holdUsedRef = useRef(false);
	const holdPendingRef = useRef<{ pointerId: number; startX: number; cancelled: boolean } | null>(null);
	const beginHoldRecording = async (e: React.PointerEvent) => {
		if (e.pointerType !== 'touch' || recording || (!partner && !isGroup)) return;
		e.preventDefault();
		holdUsedRef.current = true;
		holdStartXRef.current = e.clientX;
		holdPointerIdRef.current = e.pointerId;
		holdPendingRef.current = { pointerId: e.pointerId, startX: e.clientX, cancelled: false };
		(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
		await startRecording('hold');
		// if released before start completed
		const pending = holdPendingRef.current;
		if (pending && pending.cancelled) { discardOnStopRef.current = true; stopRecording(false); }
		else if (pending && pending.pointerId === -1) { stopRecording(true); }
		holdPendingRef.current = null;
	};
	const moveHoldRecording = (e: React.PointerEvent) => {
		if (holdPointerIdRef.current !== e.pointerId || holdStartXRef.current == null) return;
		const dx = e.clientX - holdStartXRef.current;
		const cancel = dx < -70;
		setSlideCancel(cancel);
		if (holdPendingRef.current) holdPendingRef.current.cancelled = cancel;
	};
	const endHoldRecording = (e: React.PointerEvent) => {
		if (holdPointerIdRef.current !== e.pointerId) return;
		const dx = holdStartXRef.current == null ? 0 : e.clientX - holdStartXRef.current;
		const shouldCancel = dx < -70;
		holdStartXRef.current = null;
		holdPointerIdRef.current = null;
		if (recordingUi !== 'hold') {
			// recording hasn't started yet; mark intent
			if (holdPendingRef.current) { holdPendingRef.current.cancelled = shouldCancel; if (!shouldCancel) holdPendingRef.current.pointerId = -1; }
			return;
		}
		if (shouldCancel) {
			discardOnStopRef.current = true;
			stopRecording(false);
			toast.info('Recording cancelled');
		} else {
			stopRecording(true);
		}
	};

	// ---- Files / B6 image preview with caption ----
	const [stagedFiles, setStagedFiles] = useState<{ id: string; file: File; preview: string | null; kind: 'image' | 'video' | 'file' }[]>([]);
	const [caption, setCaption] = useState('');
	const [showImagePreview, setShowImagePreview] = useState(false);

	const kindOf = (f: File): 'image' | 'video' | 'file' => f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : 'file';

	const fileChangeHandler = (e: React.ChangeEvent<HTMLInputElement>, _key: string) => {
		const files = e.target?.files ? Array.from(e.target.files) : [];
		e.target.value = '';
		if (!files.length) return;
		// B6: photos picked from menu are previewed first with caption
		const images = files.filter((f) => f.type.startsWith('image/'));
		const others = files.filter((f) => !f.type.startsWith('image/'));
		if (images.length) {
			const room = Math.max(0, MAX_STAGED - stagedFiles.length);
			const added = images.slice(0, room).map((file) => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, file, preview: URL.createObjectURL(file), kind: 'image' as const }));
			if (images.length > room) toast.info(`You can send up to ${MAX_STAGED} files at a time.`);
			setStagedFiles((prev) => [...prev, ...added]);
			setShowImagePreview(true);
		}
		if (others.length) {
			// non-images: send as before (videos/docs)
			const videos = others.filter((f) => f.type.startsWith('video/'));
			const docs = others.filter((f) => !f.type.startsWith('video/'));
			if (videos.length) sendFiles(videos, 'Videos', { replyTo: replyTo?._id || null }).then(() => setReplyTo(null));
			if (docs.length) sendFiles(docs, 'Files', { replyTo: replyTo?._id || null }).then(() => setReplyTo(null));
		}
	};

	const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
		const files = Array.from(e.clipboardData?.files || []);
		if (files.length === 0) return;
		e.preventDefault();
		const room = Math.max(0, MAX_STAGED - stagedFiles.length);
		if (files.length > room) toast.info(`You can send up to ${MAX_STAGED} files at a time.`);
		const added = files.slice(0, room).map((file) => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, file, preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null, kind: kindOf(file) }));
		if (added.length) { setStagedFiles((prev) => [...prev, ...added]); if (added.some((a) => a.kind === 'image')) setShowImagePreview(true); }
		messageInputRef.current?.focus();
	};

	const removeStagedFile = (id: string) => {
		const gone = stagedFiles.find((f) => f.id === id);
		if (gone?.preview) URL.revokeObjectURL(gone.preview);
		setStagedFiles((prev) => { const next = prev.filter((f) => f.id !== id); if (!next.length) { setShowImagePreview(false); setCaption(''); } return next; });
	};

	const sendStagedFiles = async () => {
		if (stagedFiles.length === 0) return;
		const files = stagedFiles.map((f) => f.file);
		const cap = caption.trim();
		stagedFiles.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
		setStagedFiles([]); setShowImagePreview(false); setCaption('');
		const images = files.filter((f) => f.type.startsWith('image/'));
		const videos = files.filter((f) => f.type.startsWith('video/'));
		const others = files.filter((f) => !f.type.startsWith('image/') && !f.type.startsWith('video/'));
		// B6: caption goes with images (and we send together)
		if (images.length) await sendFiles(images, 'Images', { content: cap, replyTo: replyTo?._id || null });
		if (videos.length) await sendFiles(videos, 'Videos', { replyTo: replyTo?._id || null });
		if (others.length) await sendFiles(others, 'Files', { replyTo: replyTo?._id || null });
		if (images.length || videos.length || others.length) setReplyTo(null);
	};

	const handleEnterSend = () => {
		if (editing) {
			const content = newMessage.trim();
			if (!content) return;
			editMessage(editing._id, content).then(() => { setEditing(null); setNewMessage(''); }).catch((err) => toast.error(errorMessage(err, 'Could not edit message')));
			return;
		}
		if (stagedFiles.length > 0) { void sendStagedFiles(); if (newMessage.trim() && !showImagePreview) { /* caption handled */ } return; }
		if (newMessage.trim()) { send(newMessage, replyTo); setNewMessage(''); setReplyTo(null); messageInputRef.current?.focus(); }
	};

	const startReply = (msg: Message) => { setReplyTo(msg); setEditing(null); setMenuFor(null); messageInputRef.current?.focus(); };
	const startEdit = (msg: Message) => { setEditing(msg); setReplyTo(null); setNewMessage(msg.content || ''); setMenuFor(null); messageInputRef.current?.focus(); };
	const doDelete = async (msg: Message, scope: 'me' | 'everyone') => {
		setMenuFor(null);
		try { await deleteMessage(msg._id, scope); } catch (err) { toast.error(errorMessage(err, 'Could not delete message')); }
	};
	const doReact = async (msg: Message, emoji: string) => {
		const mine = (msg.reactions || []).find((r) => r.user === me);
		const next = mine?.emoji === emoji ? '' : emoji;
		setMenuFor(null);
		try { await reactToMessage(msg._id, next); } catch (err) { toast.error(errorMessage(err, 'Could not react')); }
	};
	const toggleStar = async (msg: Message) => {
		const starred = !(msg.starredBy || []).includes(me);
		setMenuFor(null);
		try {
			await api.post(`/messages/${msg._id}/star`, { starred });
			// optimistic local update
			(window as any).__noop;
			// reload around not needed; mutate via event-like local hack:
			msg.starredBy = starred ? [...(msg.starredBy||[]), me] : (msg.starredBy||[]).filter((id) => id !== me);
			// force rerender
			setSearchQ((q) => q);
		} catch (err) { toast.error(errorMessage(err, 'Could not star message')); }
	};
	const forwardMsg = async (msg: Message) => {
		setMenuFor(null);
		const ids = window.prompt('Forward to chat IDs (comma-separated). Tip: copy from URL /chats/<id>');
		if (!ids) return;
		const chatIds = ids.split(',').map((s) => s.trim()).filter(Boolean);
		if (!chatIds.length) return;
		try { await api.post(`/messages/${msg._id}/forward`, { chatIds }); toast.success('Message forwarded'); }
		catch (err) { toast.error(errorMessage(err, 'Could not forward message')); }
	};

	const canEdit = (msg: Message) => msg.sender === me && !msg.deletedForEveryone && (Date.now() - new Date(msg.createdAt).getTime() <= 15 * 60 * 1000) && !msg.attachments?.length;
	const canDeleteEveryone = (msg: Message) => msg.sender === me && !msg.deletedForEveryone && (Date.now() - new Date(msg.createdAt).getTime() <= 60 * 60 * 1000);

	const headerSubtitle = partnerTyping
		? <span className='font-medium text-green-600'>typing…</span>
		: online
			? 'Online'
			: (lastSeen ? formatLastSeen(lastSeen) : '');

	const grouped = useMemo(() => {
		const out: Array<{ kind: 'day'; key: string; label: string } | { kind: 'msg'; msg: Message; continues: boolean; showTail: boolean }> = [];
		let lastDay = ''; let prev: Message | null = null;
		for (const msg of messages) {
			const dk = dayKey(msg.createdAt);
			if (dk !== lastDay) { out.push({ kind: 'day', key: dk, label: formatDayLabel(msg.createdAt) }); lastDay = dk; prev = null; }
			const continues = !!prev && prev.sender === msg.sender;
			out.push({ kind: 'msg', msg, continues, showTail: !continues });
			prev = msg;
		}
		return out;
	}, [messages]);

	const activeSearchId = searchResults[searchIdx]?._id;

	return (
		<div className='flex h-[100dvh] min-h-0 w-full flex-col overflow-hidden bg-gray-50 md:h-full'>
			{/* Header */}
			<div className='sticky top-0 z-20 flex flex-shrink-0 items-center justify-between border-b bg-white px-4 py-3 shadow-sm'>
				<div className='flex min-w-0 flex-1 items-center gap-3'>
					<Button variant='ghost' size='icon' className='-ml-2 text-gray-600 md:hidden' aria-label='Back to chats' onClick={() => navigate('/chats')}>
						<MdArrowBack size={24} />
					</Button>
					<div className='flex min-w-0 flex-1 items-center gap-3 text-left'>
						{isGroup ? <div className='flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-purple-100 text-purple-700 font-semibold'>#</div> : <img className='h-10 w-10 flex-shrink-0 rounded-full object-cover' src={partner?.avatarUrl ? fileUrl(partner.avatarUrl) : personPic} onError={(e) => { e.currentTarget.src = personPic; }} alt='profile' />}
						<div className='flex min-w-0 flex-1 flex-col'>
							<span className='truncate font-semibold text-gray-900'>{chatName}</span>
							<span className='h-4 truncate text-xs text-gray-500'>{isGroup ? `${members.length} members` : headerSubtitle}</span>
						</div>
					</div>
				</div>
				<div className='flex items-center gap-1'>
					<Button variant='ghost' size='icon' aria-label='E2EE' title={getChatPassphrase(chat._id) ? 'E2EE enabled (click to change/clear)' : 'Enable E2EE (set passphrase)'} onClick={() => {
						const current = getChatPassphrase(chat._id);
						const next = window.prompt(current ? 'E2EE passphrase (blank to disable). Share this passphrase with chat members out-of-band.' : 'Set E2EE passphrase for this chat. Messages will be encrypted in browser; server stores ciphertext. Share passphrase out-of-band.', current);
						if (next === null) return;
						setChatPassphrase(chat._id, next.trim());
						toast.success(next.trim() ? 'E2EE passphrase set for this chat' : 'E2EE disabled for this chat');
					}} className='text-gray-600'>
						<span className='text-sm'>{getChatPassphrase(chat._id) ? '??' : '??'}</span>
					</Button>
					<Button variant='ghost' size='icon' aria-label='Search in chat' title='Search in chat' onClick={() => { setSearchOpen((v) => !v); setSearchResults([]); setSearchQ(''); }} className='text-gray-600'>
						{searchOpen ? <X size={18} /> : <Search size={18} />}
					</Button>
				</div>
			</div>

			{searchOpen && (
				<div className='flex items-center gap-2 border-b bg-white px-3 py-2'>
					<input ref={searchInputRef} value={searchQ} onChange={(e) => setSearchQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (searchResults.length && searchQ.trim()) { void jumpToSearch(searchIdx + (e.shiftKey ? -1 : 1)); } else { void runSearch(); } } if (e.key === 'Escape') setSearchOpen(false); }} placeholder='Search messages' className='min-w-0 flex-1 rounded-md border px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-purple-200' />
					<Button size='sm' variant='secondary' onClick={() => void runSearch()} disabled={searching}>{searching ? '...' : 'Find'}</Button>
					<span className='w-16 text-center text-xs text-gray-500'>{searchResults.length ? `${searchIdx + 1}/${searchResults.length}` : '0/0'}</span>
					<Button variant='ghost' size='icon' aria-label='Previous match' onClick={() => void jumpToSearch(searchIdx - 1)} disabled={!searchResults.length}><ChevronUp size={16} /></Button>
					<Button variant='ghost' size='icon' aria-label='Next match' onClick={() => void jumpToSearch(searchIdx + 1)} disabled={!searchResults.length}><ChevronDown size={16} /></Button>
				</div>
			)}

			<div className='relative min-h-0 flex-1'>
				<div className='h-full space-y-4 overflow-y-auto overflow-x-hidden bg-gray-50 p-4' ref={listRef} onScroll={onScroll} style={{ scrollbarWidth: 'thin', scrollbarColor: '#641368 #f3e8ff' }}>
					{loadingOlder && <div className='flex justify-center py-2'><LoaderCircle className='h-5 w-5 animate-spin text-[#641368]' /></div>}
					{!loading ? (
						<>
							{error && <p className='mx-auto w-fit rounded-lg bg-white px-4 py-2 text-sm text-red-600 shadow-sm'>{error}</p>}
							{!error && messages.length === 0 && uploads.length === 0 && (
								<div className='flex justify-center'><p className='rounded-lg bg-white px-4 py-2 text-sm text-gray-500 shadow-sm'>No messages yet. Say hello 👋</p></div>
							)}
							{grouped.map((item) => {
								if (item.kind === 'day') return <div key={item.key} className='flex justify-center'><span className='rounded-full bg-white px-3 py-1 text-xs text-gray-500 shadow-sm'>{item.label}</span></div>;
								const msg = item.msg;
								if ((msg as any).type === 'system') {
									return (
										<div key={msg._id} className='flex justify-center' ref={(el) => { msgRefs.current[msg._id] = el; }}>
											<span className='rounded-full bg-white px-3 py-1 text-xs text-gray-500 shadow-sm'>{msg.content}</span>
										</div>
									);
								}
								const isUserMessage = msg.sender === me;
								const mineReaction = (msg.reactions || []).find((r) => r.user === me)?.emoji;
								const isActiveSearch = activeSearchId === msg._id;
								const isHighlighted = highlightId === msg._id || isActiveSearch;
								const senderName = isGroup && !isUserMessage ? (members.find((m) => m._id === msg.sender)?.name || 'Member') : '';
								const displayContent = msg.encrypted ? ((msg as any)._decryptedContent ?? '[Encrypted message]') : msg.content;
								return (
									<div className={`flex ${isUserMessage ? 'justify-end' : 'justify-start'} ${item.continues ? '!mt-1' : ''}`} key={msg._id} ref={(el) => { msgRefs.current[msg._id] = el; }}>
										<div className={`group relative max-w-[85%] rounded-xl border px-4 py-3 shadow-sm lg:max-w-2xl ${isUserMessage ? 'border-[#FFE1FE] bg-[#FFE1FE] text-black' : 'border-gray-200 bg-white text-gray-900'} ${item.showTail ? (isUserMessage ? 'rounded-tr-none' : 'rounded-tl-none') : ''} ${isHighlighted ? 'ring-2 ring-yellow-400' : ''}`}>
											{senderName && <div className='mb-1 text-xs font-semibold text-purple-700'>{senderName}</div>}
											{item.showTail && (isUserMessage ? (
												<svg aria-hidden width='10' height='12' viewBox='0 0 10 12' className='pointer-events-none absolute' style={{ top: -1, right: -9 }}><path d='M0 0 H10 L2 12 H0 Z' fill='#FFE1FE' /></svg>
											) : (
												<svg aria-hidden width='10' height='12' viewBox='0 0 10 12' className='pointer-events-none absolute' style={{ top: -1, left: -9 }}><path d='M10 0 H0 L8 12 H10 Z' fill='#FFFFFF' /><path d='M10 0.5 H0.9 L8.5 12' fill='none' stroke='#E5E7EB' strokeWidth='1' /></svg>
											))}

											{msg.forwardedFrom && !msg.deletedForEveryone && <div className='mb-1 text-[11px] italic text-gray-500'>Forwarded</div>}
											{/* B1 reply preview */}
											{msg.replyTo && typeof msg.replyTo === 'object' && (
												<button type='button' onClick={() => scrollToMessage((msg.replyTo as ReplyRef)._id)} className={`mb-2 w-full rounded-md border-l-4 px-2 py-1 text-left text-xs ${isUserMessage ? 'border-purple-400 bg-white/50' : 'border-purple-300 bg-purple-50'}`}>
													<div className='font-semibold text-purple-700'>{(msg.replyTo as ReplyRef).sender === me ? 'You' : (partner?.name || 'User')}</div>
													<div className='truncate text-gray-600'>{(msg.replyTo as ReplyRef).deletedForEveryone ? <span className='italic'>Message deleted</span> : snippet(msg.replyTo as ReplyRef)}</div>
												</button>
											)}

											{!msg.deletedForEveryone && msg.attachments?.map((attachment, index) => (
												<div className='mb-2 max-w-[100%]' key={index}>
													<RenderAttachment file={fileFormat(attachment.url, attachment.kind)} url={fileUrl(attachment.url)} name={attachment.name} />
												</div>
											))}
											{msg.deletedForEveryone ? (
												<p className='text-sm italic text-gray-500'>This message was deleted</p>
											) : (
												displayContent && (searchOpen && searchQ.trim()
													? <div className='whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere] sm:text-base'><Highlighted text={String(displayContent).trim()} q={searchQ} /></div>
													: <LinkifiedText className='whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere] sm:text-base' text={String(displayContent).trim()} />)
											)}

											<p className={`mt-1 flex items-center justify-end gap-1 text-right text-[10px] ${isUserMessage ? 'text-black/60' : 'text-gray-400'}`}>
												{(msg.starredBy||[]).includes(me) && !msg.deletedForEveryone && <span title='Starred'>?</span>}
												{msg.editedAt && !msg.deletedForEveryone && <span>edited</span>}
												<span>{formatClock(msg.createdAt)}</span>
												{isUserMessage && !msg.deletedForEveryone && (
													<span>
														{msg.status === 'sending' && <Clock className='inline h-3 w-3 text-gray-500' />}
														{msg.status === 'failed' && <button type='button' onClick={() => retry(msg._id)} className='font-medium text-red-600 underline'>Not sent, tap to retry</button>}
														{(!msg.status || msg.status === 'sent') && <Check className='inline h-3 w-3 text-gray-500' />}
														{msg.status === 'delivered' && <CheckCheck className='inline h-3.5 w-3.5 text-gray-500' />}
														{msg.status === 'read' && <CheckCheck className='inline h-3.5 w-3.5 text-sky-500' />}
													</span>
												)}
											</p>

											{/* B2 reactions display */}
											{!!msg.reactions?.length && !msg.deletedForEveryone && (
												<div className='mt-1 flex flex-wrap gap-1'>
													{Object.entries(msg.reactions.reduce<Record<string, number>>((acc, r) => { acc[r.emoji] = (acc[r.emoji] || 0) + 1; return acc; }, {})).map(([emoji, count]) => (
														<button key={emoji} type='button' onClick={() => doReact(msg, emoji)} className={`rounded-full border px-1.5 py-0.5 text-xs ${mineReaction === emoji ? 'border-purple-400 bg-purple-100' : 'border-gray-200 bg-white'}`}>{emoji} {count > 1 ? count : ''}</button>
													))}
												</div>
											)}

											{/* hover actions */}
											{!msg.deletedForEveryone && (
												<div className={`absolute -top-3 ${isUserMessage ? 'left-0' : 'right-0'} hidden gap-1 rounded-full border bg-white px-1 py-0.5 shadow-sm group-hover:flex`}>
													<button type='button' data-msg-menu-btn className='rounded-full p-1 hover:bg-gray-100' title='React' aria-label='React' onClick={() => setMenuFor(menuFor === msg._id ? null : msg._id)}><Smile size={14} /></button>
													<button type='button' className='rounded-full p-1 hover:bg-gray-100' title='Reply' aria-label='Reply' onClick={() => startReply(msg)}><Reply size={14} /></button>
													{isUserMessage && canEdit(msg) && <button type='button' className='rounded-full p-1 hover:bg-gray-100' title='Edit' aria-label='Edit' onClick={() => startEdit(msg)}><Pencil size={14} /></button>}
													<button type='button' data-msg-menu-btn className='rounded-full p-1 hover:bg-gray-100' title='More' aria-label='More' onClick={() => setMenuFor(menuFor === msg._id ? null : msg._id)}><span className='text-xs px-1'>⋯</span></button>
												</div>
											)}
											{/* simple reaction/menu popover */}
											{menuFor === msg._id && !msg.deletedForEveryone && (
												<div data-msg-menu className={`absolute z-30 mt-1 ${isUserMessage ? 'right-0' : 'left-0'} top-full rounded-lg border bg-white p-2 shadow-lg`}>
													<div className='mb-2 flex gap-1'>
														{QUICK_REACTIONS.map((e) => <button key={e} type='button' className={`rounded p-1 text-lg hover:bg-gray-100 ${mineReaction===e?'bg-purple-100':''}`} onClick={() => doReact(msg, e)}>{e}</button>)}
													</div>
													<div className='flex flex-col text-sm'>
														<button type='button' className='rounded px-2 py-1 text-left hover:bg-gray-100' onClick={() => startReply(msg)}>Reply</button>
														<button type='button' className='rounded px-2 py-1 text-left hover:bg-gray-100' onClick={() => toggleStar(msg)}>{(msg.starredBy||[]).includes(me) ? 'Unstar' : 'Star'}</button>
														<button type='button' className='rounded px-2 py-1 text-left hover:bg-gray-100' onClick={() => forwardMsg(msg)}>Forward</button>
														{msg.content && <button type='button' className='rounded px-2 py-1 text-left hover:bg-gray-100' onClick={() => { navigator.clipboard?.writeText(msg.content || ''); setMenuFor(null); }}>Copy</button>}
														{isUserMessage && canEdit(msg) && <button type='button' className='rounded px-2 py-1 text-left hover:bg-gray-100' onClick={() => startEdit(msg)}>Edit</button>}
														<button type='button' className='rounded px-2 py-1 text-left hover:bg-gray-100' onClick={() => doDelete(msg, 'me')}>Delete for me</button>
														{isUserMessage && canDeleteEveryone(msg) && <button type='button' className='rounded px-2 py-1 text-left text-red-600 hover:bg-red-50' onClick={() => doDelete(msg, 'everyone')}>Delete for everyone</button>}
													</div>
												</div>
											)}
										</div>
									</div>
								);
							})}
							{uploads.map((u) => (
								<div className='flex justify-end' key={u.id}>
									<div className='flex items-center gap-2 rounded-xl border border-[#FFE1FE] bg-[#FFE1FE]/70 px-4 py-3 text-sm text-gray-700 shadow-sm'>
										<LoaderCircle className='h-4 w-4 animate-spin text-[#641368]' />
										<span>Sending {u.label}…</span>
									</div>
								</div>
							))}
						</>
					) : (
						<div className='flex flex-col items-center space-y-4'>
							{Array.from({ length: 4 }).map((_, index) => (
								<div key={index} className={`flex w-full ${index % 2 === 0 ? 'justify-end' : 'justify-start'}`}>
									<Skeleton className={`h-16 w-[70%] rounded-xl ${index % 2 === 0 ? 'bg-orange-100' : 'bg-gray-100'}`} />
								</div>
							))}
						</div>
					)}
				</div>

				{/* A2 scroll-to-bottom */}
				{!stickToBottom.current && newCount > 0 && (
					<button type='button' onClick={scrollToBottom} className='absolute bottom-4 right-4 flex items-center gap-2 rounded-full bg-[#641368] px-3 py-2 text-sm font-medium text-white shadow-lg'>
						<ArrowDown size={16} />
						<span>{newCount} new</span>
					</button>
				)}
			</div>

			{/* Typing indicator bar */}
			{partnerTyping && (
				<div className='bg-transparent px-3 py-1.5 sm:px-4'>
					<div className='flex w-full items-center justify-start'>
						<div className='flex items-center gap-2 rounded-full border border-purple-200 bg-white/90 px-3.5 py-1.5 shadow-sm backdrop-blur-sm'>
							<span className='text-xs font-medium text-purple-700'>{partner?.name || 'User'} is typing</span>
							<div className='flex items-center gap-1'>
								<span className='h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600' style={{ animationDelay: '0ms' }} />
								<span className='h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600' style={{ animationDelay: '150ms' }} />
								<span className='h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600' style={{ animationDelay: '300ms' }} />
							</div>
						</div>
					</div>
				</div>
			)}

			{/* reply / edit banner */}
			{(replyTo || editing) && (
				<div className='flex items-center justify-between gap-2 border-t bg-purple-50 px-4 py-2 text-sm'>
					<div className='min-w-0'>
						<div className='font-semibold text-purple-700'>{editing ? 'Editing message' : `Replying to ${replyTo?.sender === me ? 'yourself' : (partner?.name || 'user')}`}</div>
						<div className='truncate text-gray-600'>{editing ? snippet(editing) : snippet(replyTo)}</div>
					</div>
					<button type='button' className='rounded p-1 hover:bg-purple-100' aria-label='Cancel' onClick={() => { setReplyTo(null); if (editing) { setEditing(null); setNewMessage(''); } }}><X size={16} /></button>
				</div>
			)}

			{/* Message Input */}
			<div className='sticky bottom-0 z-10 border-t border-purple-100/80 bg-white/95 px-2 pt-2 backdrop-blur sm:px-4' style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}>
				<input type='file' multiple accept='image/png, image/jpeg, image/jpg, image/gif, image/webp' style={{ display: 'none' }} onChange={(e) => fileChangeHandler(e, 'Images')} ref={imageRef} />
				<input type='file' multiple accept='.pdf,.doc,.docx,.txt,.zip' style={{ display: 'none' }} onChange={(e) => fileChangeHandler(e, 'Files')} ref={fileRef} />
				<input type='file' multiple accept='video/*' style={{ display: 'none' }} onChange={(e) => fileChangeHandler(e, 'Videos')} ref={videoRef} />
				{stagedFiles.length > 0 && !showImagePreview && (
					<div className='mb-2 flex gap-2 overflow-x-auto px-1 pb-1'>
						{stagedFiles.map(({ id, file, preview }) => (
							<div key={id} className='relative flex h-20 w-20 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg border border-purple-100 bg-purple-50'>
								{preview ? <img src={preview} alt={file.name || 'Pasted image'} className='h-full w-full object-cover' /> : <span className='line-clamp-3 break-all px-1.5 text-center text-[10px] text-gray-700'>{file.name || 'File'}</span>}
								<button type='button' aria-label='Remove' onClick={() => removeStagedFile(id)} className='absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-xs text-white hover:bg-black/80'>×</button>
							</div>
						))}
					</div>
				)}

				{/* A3 emoji picker */}
				<div className='relative'>
					{showPicker && (
						<div ref={pickerRef} className='absolute bottom-14 left-0 z-30 w-72 rounded-xl border bg-white p-2 shadow-lg'>
							<div className='mb-2 flex gap-1'>
								{EMOJI_CATS.map((c, i) => (
									<button key={c.name} type='button' className={`rounded px-2 py-1 text-xs ${pickerCat===i?'bg-purple-100 text-purple-800':'hover:bg-gray-100'}`} onClick={() => setPickerCat(i)}>{c.name}</button>
								))}
							</div>
							<div className='grid grid-cols-8 gap-1'>
								{EMOJI_CATS[pickerCat].items.map((em) => (
									<button key={em} type='button' className='rounded p-1 text-lg hover:bg-gray-100' onClick={() => insertEmoji(em)} aria-label={`Insert ${em}`}>{em}</button>
								))}
							</div>
						</div>
					)}
				</div>

				<ChatComposer
					textareaRef={messageInputRef}
					placeholder={editing ? 'Edit message' : 'Type a message'}
					disabled={!partner && !isGroup}
					value={newMessage}
					onChange={(e) => { setNewMessage(e.target.value); if (e.target.value.trim()) notifyTyping(); }}
					onSend={handleEnterSend}
					onPaste={handlePaste}
					leading={
						<>
							<Button variant='ghost' size='icon' type='button' aria-label='Emoji picker' title='Emoji picker' className={composerIconClass} onClick={() => setShowPicker((v) => !v)}>
								<Smile size={20} />
							</Button>
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button variant='ghost' size='icon' type='button' aria-label='Attach a file' title='Attach a file' className={composerIconClass}>
										<MdAttachFile />
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent side='top' align='start' className='w-44 rounded-xl border-gray-200 p-1.5 shadow-lg'>
									<DropdownMenuItem onSelect={() => setTimeout(() => imageRef.current?.click(), 0)} className='cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800'>
										<MdImage size={18} className='text-purple-600' />
										Photo
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setTimeout(() => videoRef.current?.click(), 0)} className='cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800'>
										<MdVideocam size={18} className='text-purple-600' />
										Video
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setTimeout(() => fileRef.current?.click(), 0)} className='cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800'>
										<MdFileCopy size={18} className='text-purple-600' />
										Document
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
							{recording && (
								<>
									{recordingUi !== 'hold' && (
										<Button variant='ghost' size='icon' type='button' aria-label='Discard recording' title='Discard recording' onClick={cancelRecording} className={`${composerIconClass} text-red-500 hover:text-red-600`}>
											<MdDelete />
										</Button>
									)}
									<span className='ml-1 flex shrink-0 items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-red-600'>
										<span className={`h-1.5 w-1.5 rounded-full bg-red-500 ${recordingPaused ? '' : 'animate-pulse'}`} />
										{Math.floor(recordingSeconds / 60)}:{String(recordingSeconds % 60).padStart(2, '0')}
									</span>
									{recordingUi === 'hold' ? (
										<span className={`ml-2 text-xs ${slideCancel ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>{slideCancel ? 'Release to cancel' : '< Slide to cancel'}</span>
									) : (
										<Button variant='ghost' size='icon' type='button' aria-label={recordingPaused ? 'Resume recording' : 'Pause recording'} title={recordingPaused ? 'Resume recording' : 'Pause recording'} onClick={togglePauseRecording} className={`${composerIconClass} text-red-500 hover:text-red-600`}>
											{recordingPaused ? <MdMic /> : <MdPause />}
										</Button>
									)}
								</>
							)}
						</>
					}
					action={
						recording ? (
							recordingUi === 'hold' ? (
								<div className={`${composerActionClass} opacity-80`} aria-hidden><MdMic /></div>
							) : (
								<Button type='button' aria-label='Send voice message' title='Send voice message' onClick={() => stopRecording(true)} className={composerActionClass}>
									<MdSend className='ml-0.5' />
								</Button>
							)
						) : newMessage.trim() || stagedFiles.length > 0 ? (
							<Button type='button' aria-label='Send message' title='Send message' onClick={handleEnterSend} className={composerActionClass}>
								<MdSend className='ml-0.5' />
							</Button>
						) : (
							<Button type='button' aria-label='Record voice message' title='Hold to record (slide left to cancel)' onPointerDown={beginHoldRecording} onPointerMove={moveHoldRecording} onPointerUp={endHoldRecording} onPointerCancel={endHoldRecording} onClick={() => { if (holdUsedRef.current) { holdUsedRef.current = false; return; } void startRecording('locked'); }} className={`${composerActionClass} sm:bg-transparent sm:text-gray-500 sm:shadow-none sm:hover:bg-gray-100 sm:hover:text-purple-700 sm:[&_svg]:size-[22px]`}>
								<MdMic />
							</Button>
						)
					}
				/>
			</div>

			{/* Voice Message Preview Modal */}
			<Dialog open={isOpen}>
				<DialogContent>
					<DialogTitle>Preview Voice Message</DialogTitle>
					{audioUrl && <RenderAttachment file='audio' url={audioUrl} />}
					<div className='mt-4 flex justify-end'>
						<Button className='mr-3' onClick={cancelRecording}>Cancel</Button>
						<Button onClick={sendAudioMessage}>Send Voice Message</Button>
					</div>
				</DialogContent>
			</Dialog>

			{/* B6 Image preview before sending, with caption */}
			<Dialog open={showImagePreview && stagedFiles.some((f) => f.kind === 'image')} onOpenChange={(o) => { if (!o) { setShowImagePreview(false); } }}>
				<DialogContent className='max-w-2xl'>
					<DialogTitle>Preview images</DialogTitle>
					<div className='grid grid-cols-2 gap-3 max-h-[50vh] overflow-auto'>
						{stagedFiles.filter((f) => f.kind === 'image').map((f) => (
							<div key={f.id} className='relative'>
								<img src={f.preview || ''} alt={f.file.name} className='max-h-64 w-full rounded-lg object-contain bg-gray-50' />
								<button type='button' aria-label='Remove' onClick={() => removeStagedFile(f.id)} className='absolute right-2 top-2 rounded-full bg-black/60 px-2 py-1 text-xs text-white'>Remove</button>
							</div>
						))}
					</div>
					<div className='mt-2 flex items-center gap-2'>
						<Button variant='secondary' onClick={() => imageRef.current?.click()}>Add more</Button>
						<input value={caption} onChange={(e) => setCaption(e.target.value)} placeholder='Add a caption...' className='min-w-0 flex-1 rounded-md border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-purple-200' />
					</div>
					<div className='mt-4 flex justify-end gap-2'>
						<Button variant='ghost' onClick={() => { stagedFiles.forEach((f) => f.preview && URL.revokeObjectURL(f.preview)); setStagedFiles([]); setCaption(''); setShowImagePreview(false); }}>Cancel</Button>
						<Button onClick={() => void sendStagedFiles()} disabled={!stagedFiles.length}>Send</Button>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
};
