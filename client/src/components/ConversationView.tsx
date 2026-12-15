import { ArrowDown, Check, CheckCheck, ChevronDown, ChevronUp, Clock, LoaderCircle, Search, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MdArrowBack, MdAttachFile, MdDelete, MdFileCopy, MdImage, MdMic, MdPause, MdSend, MdVideocam } from 'react-icons/md';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { Skeleton } from '~/components/ui/skeleton';
import { ChatComposer, composerActionClass, composerIconClass } from '~/components/chat-composer';
import LinkifiedText from '~/components/LinkifiedText';
import RenderAttachment from '~/components/RenderAttachment';
import { useAuth } from '~/context/AuthContext';
import { useSocket } from '~/context/SocketContext';
import { useChatSearch } from '~/hooks/useChatSearch';
import { useConversation } from '~/hooks/useConversation';
import { fileUrl } from '~/lib/api';
import type { ChatSummary } from '~/types';
import { fileFormat } from '~/utils/files';
import { formatClock } from '~/utils/format';

const MAX_STAGED = 5;
const personPic = '/assets/person.jpg';

/** One open chat: header, messages, typing bar, and the message box with attachments and voice notes */
export const ConversationView = ({ chat }: { chat: ChatSummary }) => {
	const navigate = useNavigate();
	const { user } = useAuth();
	const { onlineUsers } = useSocket();
	const {
		messages,
		uploads,
		loading,
		error,
		hasMoreOlder,
		hasMoreNewer,
		loadingOlder,
		loadingNewer,
		jumping,
		partnerTyping,
		send,
		sendFiles,
		retry,
		notifyTyping,
		loadOlder,
		loadNewer,
		jumpToMessage,
		jumpToLatest,
	} = useConversation(chat._id);
	const bottomRef = useRef<HTMLDivElement>(null);
	const stickToBottom = useRef(true);
	const prevLastIdRef = useRef<string | undefined>(undefined);
	const messageRefs = useRef(new Map<string, HTMLDivElement>());
	const searchInputRef = useRef<HTMLInputElement>(null);
	const navigateTokenRef = useRef(0);
	const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);
	const [pulseId, setPulseId] = useState<string | null>(null);

	const messageInputRef = useRef<HTMLTextAreaElement>(null);
	const imageRef = useRef<HTMLInputElement>(null);
	const fileRef = useRef<HTMLInputElement>(null);
	const videoRef = useRef<HTMLInputElement>(null);
	const [newMessage, setNewMessage] = useState('');
	const partner = chat.partner;
	const online = !!partner && (onlineUsers.has(partner._id) || !!partner.online);

	const navigateToMatch = useCallback(
		async (messageId: string) => {
			const token = ++navigateTokenRef.current;
			stickToBottom.current = false;
			const found = await jumpToMessage(messageId);
			if (navigateTokenRef.current !== token || !found) return;
			setPendingScrollId(messageId);
		},
		[jumpToMessage]
	);

	const search = useChatSearch(chat._id, navigateToMatch);

	const closeSearch = () => {
		navigateTokenRef.current++;
		search.close();
		setPendingScrollId(null);
		setPulseId(null);
	};

	useEffect(() => {
		if (!search.open) return;
		const t = setTimeout(() => searchInputRef.current?.focus(), 0);
		return () => clearTimeout(t);
	}, [search.open]);

	useEffect(() => {
		if (!pendingScrollId) return;
		const el = messageRefs.current.get(pendingScrollId);
		if (!el) return;
		stickToBottom.current = false;
		el.scrollIntoView({ behavior: 'smooth', block: 'center' });
		setPulseId(pendingScrollId);
		setPendingScrollId(null);
	}, [pendingScrollId, messages]);

	useEffect(() => {
		if (!pulseId) return;
		const t = setTimeout(() => setPulseId(null), 1800);
		return () => clearTimeout(t);
	}, [pulseId]);

	// Follow new messages, unless the reader scrolled up or is viewing a searched slice
	useLayoutEffect(() => {
		const el = bottomRef.current;
		if (!el) return;
		const last = messages[messages.length - 1];
		const isNewTail = !!last?._id && last._id !== prevLastIdRef.current;
		prevLastIdRef.current = last?._id;
		if (pendingScrollId || hasMoreNewer) return;
		if (stickToBottom.current || (isNewTail && last?.sender === user?._id)) el.scrollTop = el.scrollHeight;
	}, [messages, uploads, partnerTyping, loading, user?._id, pendingScrollId, hasMoreNewer]);

	// ---- Voice notes ----
	// Recorded in the browser's own format (WebM in Chrome, MP4 in Safari) and named so, so it plays everywhere.
	const [recording, setRecording] = useState(false);
	const [recordingPaused, setRecordingPaused] = useState(false);
	const [recordingSeconds, setRecordingSeconds] = useState(0);
	const [mediaRecorder, setMediaRecorder] = useState<MediaRecorder | null>(null);
	const [audioUrl, setAudioUrl] = useState<string | null>(null);
	const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
	const [isOpen, setIsOpen] = useState(false);
	const recordingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const recordedChunksRef = useRef<Blob[]>([]);
	const sendWhenStoppedRef = useRef(false);
	const mediaStreamRef = useRef<MediaStream | null>(null);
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
			const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
			const mimeType = preferred.find((type) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(type));
			const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
			recordedChunksRef.current = [];
			sendWhenStoppedRef.current = false;
			recorder.ondataavailable = (e) => {
				if (e.data && e.data.size > 0) recordedChunksRef.current.push(e.data);
			};
			recorder.onstop = () => {
				releaseMicrophone();
				const type = (recorder.mimeType || 'audio/webm').split(';')[0];
				const blob = new Blob(recordedChunksRef.current, { type });
				recordedChunksRef.current = [];
				if (blob.size === 0) return;
				if (sendWhenStoppedRef.current) {
					sendWhenStoppedRef.current = false;
					sendFiles(blob, 'audio');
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
			recordingIntervalRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
		} catch (error) {
			console.error('Error accessing microphone:', error);
			releaseMicrophone();
			setRecording(false);
			toast.error('Error accessing microphone');
		}
	};

	const startRecordingTimer = () => {
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
		recordingIntervalRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
	};

	const togglePauseRecording = () => {
		if (!mediaRecorder) return;
		if (mediaRecorder.state === 'recording') {
			mediaRecorder.pause();
			if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
			setRecordingPaused(true);
		} else if (mediaRecorder.state === 'paused') {
			mediaRecorder.resume();
			startRecordingTimer();
			setRecordingPaused(false);
		}
	};

	// Stops recording. send: send it straight away (the Send button while recording), else show the preview
	const stopRecording = (sendNow = false) => {
		setRecordingPaused(false);
		sendWhenStoppedRef.current = sendNow;
		if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
		else releaseMicrophone();
		setRecording(false);
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
	};

	// Discard the recording (while recording, or from the preview)
	const cancelRecording = () => {
		recordedChunksRef.current = [];
		sendWhenStoppedRef.current = false;
		if (mediaRecorder && mediaRecorder.state !== 'inactive') {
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
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
		onClose();
	};

	const sendAudioMessage = () => {
		if (!audioBlob) return;
		onClose();
		sendFiles(audioBlob, 'audio');
		setAudioUrl(null);
	};

	// Stop the microphone if the page closes mid-recording
	useEffect(() => () => releaseMicrophone(), []);

	// ---- Files: picked from the menu (sent at once) or pasted (staged until Send) ----
	const [stagedFiles, setStagedFiles] = useState<{ id: string; file: File; preview: string | null }[]>([]);

	const fileChangeHandler = (e: React.ChangeEvent<HTMLInputElement>, key: string) => {
		const files = e.target?.files ? Array.from(e.target.files) : [];
		e.target.value = '';
		sendFiles(files, key);
	};

	const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
		const files = Array.from(e.clipboardData?.files || []);
		if (files.length === 0) return;
		e.preventDefault();
		const room = Math.max(0, MAX_STAGED - stagedFiles.length);
		if (files.length > room) toast.info(`You can send up to ${MAX_STAGED} files at a time.`);
		const added = files.slice(0, room).map((file) => ({
			id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
			file,
			preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
		}));
		if (added.length) setStagedFiles((prev) => [...prev, ...added]);
		messageInputRef.current?.focus();
	};

	const removeStagedFile = (id: string) => {
		const gone = stagedFiles.find((f) => f.id === id);
		if (gone?.preview) URL.revokeObjectURL(gone.preview);
		setStagedFiles((prev) => prev.filter((f) => f.id !== id));
	};

	const sendStagedFiles = () => {
		if (stagedFiles.length === 0) return;
		const files = stagedFiles.map((f) => f.file);
		stagedFiles.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
		setStagedFiles([]);
		const images = files.filter((f) => f.type.startsWith('image/'));
		const videos = files.filter((f) => f.type.startsWith('video/'));
		const others = files.filter((f) => !f.type.startsWith('image/') && !f.type.startsWith('video/'));
		if (images.length) sendFiles(images, 'Images');
		if (videos.length) sendFiles(videos, 'Videos');
		if (others.length) sendFiles(others, 'Files');
	};

	const handleEnterSend = () => {
		sendStagedFiles();
		if (newMessage.trim()) {
			send(newMessage);
			setNewMessage('');
			messageInputRef.current?.focus();
		}
	};

	const handleReturnToLatest = () => {
		stickToBottom.current = true;
		void jumpToLatest();
	};

	const highlightQuery = search.open ? search.query.trim() : '';

	return (
		<div className='relative flex h-[100dvh] min-h-0 w-full flex-col overflow-hidden bg-gray-50 md:h-full'>
			{/* Header */}
			<div className='sticky top-0 z-20 flex-shrink-0 border-b bg-white shadow-sm'>
				<div className='flex items-center justify-between gap-2 px-4 py-3'>
					<div className='flex min-w-0 flex-1 items-center gap-3'>
						<Button variant='ghost' size='icon' className='-ml-2 text-gray-600 md:hidden' aria-label='Back to chats' onClick={() => navigate('/chats')}>
							<MdArrowBack size={24} />
						</Button>
						<div className='flex min-w-0 flex-1 items-center gap-3 text-left'>
							<img
								className='h-10 w-10 flex-shrink-0 rounded-full object-cover'
								src={partner?.avatarUrl ? fileUrl(partner.avatarUrl) : personPic}
								onError={(e) => {
									e.currentTarget.src = personPic;
								}}
								alt='profile'
							/>
							<div className='flex min-w-0 flex-1 flex-col'>
								<span className='truncate font-semibold text-gray-900'>{partner?.name || 'Deleted user'}</span>
								<span className='h-4 text-xs text-gray-500'>{partnerTyping ? <span className='font-medium text-green-600'>typing…</span> : online ? 'Online' : ''}</span>
							</div>
						</div>
					</div>
					<Button
						variant='ghost'
						size='icon'
						type='button'
						aria-label={search.open ? 'Close search' : 'Search in chat'}
						title='Search in chat'
						onClick={() => (search.open ? closeSearch() : search.setOpen(true))}
						className={`shrink-0 rounded-full ${search.open ? 'bg-purple-100 text-[#641368]' : 'text-gray-600 hover:bg-gray-100'}`}
					>
						<Search className='h-5 w-5' />
					</Button>
				</div>

				{search.open && (
					<div className='flex items-center gap-1.5 border-t border-gray-100 bg-gray-50/80 px-3 py-2 sm:gap-2 sm:px-4'>
						<label className='flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full border border-purple-100 bg-white px-3 text-gray-500 shadow-sm focus-within:ring-2 focus-within:ring-purple-200'>
							<Search className='h-4 w-4 shrink-0 text-gray-400' />
							<input
								ref={searchInputRef}
								value={search.query}
								onChange={(e) => search.setQuery(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === 'Escape') closeSearch();
									else if (e.key === 'Enter') {
										e.preventDefault();
										if (e.shiftKey) search.stepNewer();
										else void search.stepOlder();
									}
								}}
								placeholder='Search messages'
								aria-label='Search messages in this chat'
								className='min-w-0 flex-1 bg-transparent text-sm text-gray-900 outline-none placeholder:text-gray-400'
							/>
							{search.query && (
								<button
									type='button'
									aria-label='Clear search'
									onClick={() => {
										search.setQuery('');
										searchInputRef.current?.focus();
									}}
									className='rounded-full p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600'
								>
									<X className='h-3.5 w-3.5' />
								</button>
							)}
						</label>

						<div className='flex shrink-0 items-center gap-0.5 sm:gap-1'>
							{search.loading || search.loadingMore || jumping ? (
								<LoaderCircle className='mx-1.5 h-4 w-4 animate-spin text-[#641368]' />
							) : search.error ? (
								<span className='px-1 text-xs text-red-600'>{search.error}</span>
							) : (
								search.query.trim() && (
									<span className='whitespace-nowrap px-1 text-xs font-medium tabular-nums text-gray-600'>
										{search.total === 0 ? 'No matches' : `${search.activeIndex + 1} / ${search.total}`}
									</span>
								)
							)}
							<Button
								variant='ghost'
								size='icon'
								type='button'
								aria-label='Older match'
								title='Older match (Enter)'
								disabled={!search.canStepOlder || jumping}
								onClick={() => void search.stepOlder()}
								className='h-8 w-8 rounded-full text-gray-600 hover:bg-purple-50 hover:text-[#641368]'
							>
								<ChevronUp className='h-4 w-4' />
							</Button>
							<Button
								variant='ghost'
								size='icon'
								type='button'
								aria-label='Newer match'
								title='Newer match (Shift+Enter)'
								disabled={!search.canStepNewer || jumping}
								onClick={search.stepNewer}
								className='h-8 w-8 rounded-full text-gray-600 hover:bg-purple-50 hover:text-[#641368]'
							>
								<ChevronDown className='h-4 w-4' />
							</Button>
							<Button
								variant='ghost'
								size='icon'
								type='button'
								aria-label='Close search'
								title='Close search (Esc)'
								onClick={closeSearch}
								className='h-8 w-8 rounded-full text-gray-500 hover:bg-gray-200/70'
							>
								<X className='h-4 w-4' />
							</Button>
						</div>
					</div>
				)}
			</div>

			<div
				className='min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden bg-gray-50 p-4'
				ref={bottomRef}
				onScroll={(e) => {
					const el = e.currentTarget;
					stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
				}}
				style={{ scrollbarWidth: 'thin', scrollbarColor: '#641368 #f3e8ff' }}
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
          `,
					}}
				/>
				{!loading ? (
					<>
						{error && <p className='mx-auto w-fit rounded-lg bg-white px-4 py-2 text-sm text-red-600 shadow-sm'>{error}</p>}
						{hasMoreOlder && (
							<div className='flex justify-center'>
								<button
									type='button'
									disabled={loadingOlder}
									onClick={() => void loadOlder()}
									className='rounded-full border border-purple-100 bg-white px-3.5 py-1 text-xs font-medium text-[#641368] shadow-sm hover:bg-purple-50 disabled:opacity-60'
								>
									{loadingOlder ? 'Loading…' : 'Load older messages'}
								</button>
							</div>
						)}
						{!error && messages.length === 0 && uploads.length === 0 && (
							<div className='flex justify-center'>
								<p className='rounded-lg bg-white px-4 py-2 text-sm text-gray-500 shadow-sm'>No messages yet. Say hello 👋</p>
							</div>
						)}
						{messages.map((msg, msgIndex, list) => {
							const isUserMessage = msg.sender === user?._id;
							const prevMsg = msgIndex > 0 ? list[msgIndex - 1] : null;
							const continuesGroup = !!prevMsg && (prevMsg.sender === user?._id) === isUserMessage;
							const showTail = !continuesGroup;
							const isActiveMatch = search.open && search.activeMatch?._id === msg._id;
							const isPulsing = pulseId === msg._id;
							return (
								<div
									ref={(el) => {
										if (el) messageRefs.current.set(msg._id, el);
										else messageRefs.current.delete(msg._id);
									}}
									data-message-id={msg._id}
									className={`flex ${isUserMessage ? 'justify-end' : 'justify-start'} ${continuesGroup ? '!mt-1' : ''}`}
									key={msg._id}
								>
									<div
										className={`relative max-w-[85%] rounded-xl border px-4 py-3 shadow-sm transition-shadow lg:max-w-2xl ${
											isUserMessage ? 'border-[#FFE1FE] bg-[#FFE1FE] text-black' : 'border-gray-200 bg-white text-gray-900'
										} ${showTail ? (isUserMessage ? 'rounded-tr-none' : 'rounded-tl-none') : ''} ${
											isPulsing ? 'ring-2 ring-[#641368] ring-offset-2' : isActiveMatch ? 'ring-2 ring-purple-400/80 ring-offset-1' : ''
										}`}
									>
										{/* Pointed tail at the top corner on the sender's side: 8 px stick out into the list's padding and 2 px lie over the bubble's border */}
										{showTail &&
											(isUserMessage ? (
												<svg aria-hidden width='10' height='12' viewBox='0 0 10 12' className='pointer-events-none absolute' style={{ top: -1, right: -9 }}>
													<path d='M0 0 H10 L2 12 H0 Z' fill='#FFE1FE' />
												</svg>
											) : (
												<svg aria-hidden width='10' height='12' viewBox='0 0 10 12' className='pointer-events-none absolute' style={{ top: -1, left: -9 }}>
													<path d='M10 0 H0 L8 12 H10 Z' fill='#FFFFFF' />
													{/* the bubble's grey border, continued around the tail */}
													<path d='M10 0.5 H0.9 L8.5 12' fill='none' stroke='#E5E7EB' strokeWidth='1' />
												</svg>
											))}
										{msg.attachments?.map((attachment, index) => (
											<div className='mb-2 max-w-[100%]' key={index}>
												<RenderAttachment file={fileFormat(attachment.url, attachment.kind)} url={fileUrl(attachment.url)} name={attachment.name} />
											</div>
										))}
										{/* A very long word (or link) breaks inside the bubble instead of running out of it */}
										{msg.content && (
											<LinkifiedText
												className='whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere] sm:text-base'
												text={msg.content.trim()}
												highlight={highlightQuery}
												activeHighlight={isActiveMatch}
											/>
										)}
										<p className={`mt-1 flex items-center justify-end gap-1 text-right text-[10px] ${isUserMessage ? 'text-black/60' : 'text-gray-400'}`}>
											<span>{formatClock(msg.createdAt)}</span>
											{isUserMessage && (
												<span>
													{msg.status === 'sending' && <Clock className='inline h-3 w-3 text-gray-500' />}
													{msg.status === 'failed' && (
														<button type='button' onClick={() => retry(msg._id)} className='font-medium text-red-600 underline'>
															Not sent, tap to retry
														</button>
													)}
													{(!msg.status || msg.status === 'sent') && <Check className='inline h-3 w-3 text-gray-500' />}
													{msg.status === 'delivered' && <CheckCheck className='inline h-3.5 w-3.5 text-gray-500' />}
													{msg.status === 'read' && <CheckCheck className='inline h-3.5 w-3.5 text-sky-500' />}
												</span>
											)}
										</p>
									</div>
								</div>
							);
						})}
						{hasMoreNewer && (
							<div className='flex justify-center gap-2 pt-1'>
								<button
									type='button'
									disabled={loadingNewer}
									onClick={() => void loadNewer()}
									className='rounded-full border border-purple-100 bg-white px-3.5 py-1 text-xs font-medium text-[#641368] shadow-sm hover:bg-purple-50 disabled:opacity-60'
								>
									{loadingNewer ? 'Loading…' : 'Load newer messages'}
								</button>
							</div>
						)}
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

			{/* Jump back to live bottom when viewing an older search slice */}
			{hasMoreNewer && (
				<div className='pointer-events-none absolute bottom-20 right-4 z-10'>
					<button
						type='button'
						onClick={handleReturnToLatest}
						className='pointer-events-auto flex items-center gap-1.5 rounded-full border border-purple-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#641368] shadow-md hover:bg-purple-50'
					>
						<span>Jump to latest</span>
						<ArrowDown className='h-3.5 w-3.5' />
					</button>
				</div>
			)}

			{/* Typing indicator bar, just above the input */}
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

			{/* Message Input */}
			<div className='sticky bottom-0 z-10 border-t border-purple-100/80 bg-white/95 px-2 pt-2 backdrop-blur sm:px-4' style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}>
				<input type='file' multiple accept='image/png, image/jpeg, image/jpg, image/gif' style={{ display: 'none' }} onChange={(e) => fileChangeHandler(e, 'Images')} ref={imageRef} />
				<input type='file' multiple accept='.pdf,.doc,.docx' style={{ display: 'none' }} onChange={(e) => fileChangeHandler(e, 'Files')} ref={fileRef} />
				<input type='file' multiple accept='video/*' style={{ display: 'none' }} onChange={(e) => fileChangeHandler(e, 'Videos')} ref={videoRef} />
				{stagedFiles.length > 0 && (
					<div className='mb-2 flex gap-2 overflow-x-auto px-1 pb-1'>
						{stagedFiles.map(({ id, file, preview }) => (
							<div key={id} className='relative flex h-20 w-20 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg border border-purple-100 bg-purple-50'>
								{preview ? (
									<img src={preview} alt={file.name || 'Pasted image'} className='h-full w-full object-cover' />
								) : (
									<span className='line-clamp-3 break-all px-1.5 text-center text-[10px] text-gray-700'>{file.name || 'File'}</span>
								)}
								<button type='button' aria-label='Remove' onClick={() => removeStagedFile(id)} className='absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-xs text-white hover:bg-black/80'>
									×
								</button>
							</div>
						))}
					</div>
				)}
				<ChatComposer
					textareaRef={messageInputRef}
					placeholder='Type a message'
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
									<Button variant='ghost' size='icon' type='button' aria-label='Discard recording' title='Discard recording' onClick={cancelRecording} className={`${composerIconClass} text-red-500 hover:text-red-600`}>
										<MdDelete />
									</Button>
									<span className='ml-1 flex shrink-0 items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-red-600'>
										<span className={`h-1.5 w-1.5 rounded-full bg-red-500 ${recordingPaused ? '' : 'animate-pulse'}`} />
										{Math.floor(recordingSeconds / 60)}:{String(recordingSeconds % 60).padStart(2, '0')}
									</span>
									<Button variant='ghost' size='icon' type='button' aria-label={recordingPaused ? 'Resume recording' : 'Pause recording'} title={recordingPaused ? 'Resume recording' : 'Pause recording'} onClick={togglePauseRecording} className={`${composerIconClass} text-red-500 hover:text-red-600`}>
										{recordingPaused ? <MdMic /> : <MdPause />}
									</Button>
								</>
							)}
						</>
					}
					action={
						recording ? (
							<Button type='button' aria-label='Send voice message' title='Send voice message' onClick={() => stopRecording(true)} className={composerActionClass}>
								<MdSend className='ml-0.5' />
							</Button>
						) : newMessage.trim() || stagedFiles.length > 0 ? (
							<Button type='button' aria-label='Send message' title='Send message' onClick={handleEnterSend} className={composerActionClass}>
								<MdSend className='ml-0.5' />
							</Button>
						) : (
							<Button type='button' aria-label='Record voice message' title='Record voice message' onClick={startRecording} className={`${composerActionClass} sm:bg-transparent sm:text-gray-500 sm:shadow-none sm:hover:bg-gray-100 sm:hover:text-purple-700 sm:[&_svg]:size-[22px]`}>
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
					<DialogClose />
					{audioUrl && <RenderAttachment file='audio' url={audioUrl} />}
					<div className='mt-4 flex justify-end'>
						<Button className='mr-3' onClick={cancelRecording}>
							Cancel
						</Button>
						<Button onClick={sendAudioMessage}>Send Voice Message</Button>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
};
