import { LoaderCircle } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MdArrowBack, MdAttachFile, MdDelete, MdFileCopy, MdImage, MdMic, MdPause, MdSend, MdVideocam } from 'react-icons/md';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { Skeleton } from '~/components/ui/skeleton';
import { ChatComposer, composerActionClass, composerIconClass } from '~/components/chat-composer';
import { MessageBubble } from '~/components/MessageBubble';
import { QuotedReplyPreview } from '~/components/QuotedReplyPreview';
import RenderAttachment from '~/components/RenderAttachment';
import { useAuth } from '~/context/AuthContext';
import { useSocket } from '~/context/SocketContext';
import { useConversation } from '~/hooks/useConversation';
import { fileUrl } from '~/lib/api';
import type { ChatSummary, Message, ReplyPreview } from '~/types';
import { toReplyPreview } from '~/utils/messages';

const MAX_STAGED = 5;
const personPic = '/assets/person.jpg';

/** One open chat: header, messages, typing bar, and the message box with attachments and voice notes */
export const ConversationView = ({ chat }: { chat: ChatSummary }) => {
	const navigate = useNavigate();
	const { user } = useAuth();
	const { onlineUsers } = useSocket();
	const { messages, uploads, loading, error, partnerTyping, send, sendFiles, retry, notifyTyping, ensureMessageLoaded } = useConversation(chat._id);
	const bottomRef = useRef<HTMLDivElement>(null);
	const stickToBottom = useRef(true);
	const prevLastIdRef = useRef<string | undefined>(undefined);
	const pendingJumpIdRef = useRef<string | null>(null);
	const messageElementsRef = useRef<Map<string, HTMLDivElement>>(new Map());
	const highlightTimerRef = useRef<ReturnType<typeof setTimeout>>();
	const messageInputRef = useRef<HTMLTextAreaElement>(null);
	const imageRef = useRef<HTMLInputElement>(null);
	const fileRef = useRef<HTMLInputElement>(null);
	const videoRef = useRef<HTMLInputElement>(null);
	const [newMessage, setNewMessage] = useState('');
	const [replyingTo, setReplyingTo] = useState<Message | null>(null);
	const [highlightedId, setHighlightedId] = useState<string | null>(null);
	const partner = chat.partner;
	const online = !!partner && (onlineUsers.has(partner._id) || !!partner.online);

	const registerMessageElement = useCallback((id: string, el: HTMLDivElement | null) => {
		if (el) messageElementsRef.current.set(id, el);
		else messageElementsRef.current.delete(id);
	}, []);

	const scrollAndHighlight = useCallback((id: string) => {
		const el = messageElementsRef.current.get(id);
		if (!el) return false;
		stickToBottom.current = false;
		el.scrollIntoView({ behavior: 'smooth', block: 'center' });
		setHighlightedId(id);
		clearTimeout(highlightTimerRef.current);
		highlightTimerRef.current = setTimeout(() => setHighlightedId(null), 1600);
		return true;
	}, []);

	// Reset reply and jump state when switching chats
	useEffect(() => {
		setReplyingTo(null);
		setHighlightedId(null);
		pendingJumpIdRef.current = null;
		prevLastIdRef.current = undefined;
	}, [chat._id]);

	useEffect(() => () => clearTimeout(highlightTimerRef.current), []);

	// Complete deferred scroll once an older page has rendered
	useEffect(() => {
		const targetId = pendingJumpIdRef.current;
		if (!targetId) return;
		if (scrollAndHighlight(targetId)) pendingJumpIdRef.current = null;
	}, [messages, scrollAndHighlight]);

	// Follow new messages, unless the reader scrolled up or is jumping to an older quoted message
	useLayoutEffect(() => {
		const el = bottomRef.current;
		const last = messages[messages.length - 1];
		const appendedOwn = last?._id !== prevLastIdRef.current && last?.sender === user?._id;
		prevLastIdRef.current = last?._id;
		if (!el || pendingJumpIdRef.current) return;
		if (stickToBottom.current || appendedOwn) el.scrollTop = el.scrollHeight;
	}, [messages, uploads, partnerTyping, loading, user?._id]);

	const selectReply = useCallback((msg: Message) => {
		setReplyingTo(msg);
		setTimeout(() => messageInputRef.current?.focus(), 0);
	}, []);

	const cancelReply = useCallback(() => {
		setReplyingTo(null);
		setTimeout(() => messageInputRef.current?.focus(), 0);
	}, []);

	const jumpToMessage = useCallback(
		async (targetId: string) => {
			if (scrollAndHighlight(targetId)) return;
			stickToBottom.current = false;
			pendingJumpIdRef.current = targetId;
			const found = await ensureMessageLoaded(targetId);
			if (!found) {
				pendingJumpIdRef.current = null;
				toast.info('Original message could not be found');
				return;
			}
			if (scrollAndHighlight(targetId)) pendingJumpIdRef.current = null;
		},
		[scrollAndHighlight, ensureMessageLoaded]
	);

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
	const voiceReplyRef = useRef<ReplyPreview | null>(null);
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
					const voiceReply = voiceReplyRef.current;
					voiceReplyRef.current = null;
					sendFiles(blob, 'audio', voiceReply);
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
		if (sendNow && replyingTo) {
			voiceReplyRef.current = toReplyPreview(replyingTo);
			setReplyingTo(null);
		} else {
			voiceReplyRef.current = null;
		}
		if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
		else releaseMicrophone();
		setRecording(false);
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
	};

	// Discard the recording (while recording, or from the preview)
	const cancelRecording = () => {
		recordedChunksRef.current = [];
		sendWhenStoppedRef.current = false;
		voiceReplyRef.current = null;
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
		const reply = replyingTo ? toReplyPreview(replyingTo) : null;
		if (reply) setReplyingTo(null);
		onClose();
		sendFiles(audioBlob, 'audio', reply);
		setAudioUrl(null);
	};

	// Stop the microphone if the page closes mid-recording
	useEffect(() => () => releaseMicrophone(), []);

	// ---- Files: picked from the menu (sent at once) or pasted (staged until Send) ----
	const [stagedFiles, setStagedFiles] = useState<{ id: string; file: File; preview: string | null }[]>([]);

	const fileChangeHandler = (e: React.ChangeEvent<HTMLInputElement>, key: string) => {
		const files = e.target?.files ? Array.from(e.target.files) : [];
		e.target.value = '';
		if (!files.length) return;
		const reply = replyingTo ? toReplyPreview(replyingTo) : null;
		if (reply) setReplyingTo(null);
		sendFiles(files, key, reply);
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

	const sendStagedFiles = (reply: ReplyPreview | null = null) => {
		if (stagedFiles.length === 0) return;
		const files = stagedFiles.map((f) => f.file);
		stagedFiles.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
		setStagedFiles([]);
		const images = files.filter((f) => f.type.startsWith('image/'));
		const videos = files.filter((f) => f.type.startsWith('video/'));
		const others = files.filter((f) => !f.type.startsWith('image/') && !f.type.startsWith('video/'));
		if (images.length) sendFiles(images, 'Images', reply);
		if (videos.length) sendFiles(videos, 'Videos', reply);
		if (others.length) sendFiles(others, 'Files', reply);
	};

	const handleEnterSend = () => {
		const hasStaged = stagedFiles.length > 0;
		const hasText = Boolean(newMessage.trim());
		if (!hasStaged && !hasText) return;
		const reply = replyingTo ? toReplyPreview(replyingTo) : null;
		if (reply) setReplyingTo(null);
		sendStagedFiles(reply);
		if (hasText) {
			send(newMessage, reply);
			setNewMessage('');
			messageInputRef.current?.focus();
		}
	};

	return (
		<div className='flex h-[100dvh] min-h-0 w-full flex-col overflow-hidden bg-gray-50 md:h-full'>
			{/* Header */}
			<div className='sticky top-0 z-20 flex flex-shrink-0 items-center justify-between border-b bg-white px-4 py-3 shadow-sm'>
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
						{!error && messages.length === 0 && uploads.length === 0 && (
							<div className='flex justify-center'>
								<p className='rounded-lg bg-white px-4 py-2 text-sm text-gray-500 shadow-sm'>No messages yet. Say hello 👋</p>
							</div>
						)}
						{messages.map((msg, msgIndex, list) => {
							const isUserMessage = msg.sender === user?._id;
							const prevMsg = msgIndex > 0 ? list[msgIndex - 1] : null;
							const continuesGroup = !!prevMsg && (prevMsg.sender === user?._id) === isUserMessage;
							return (
								<MessageBubble
									key={msg._id}
									msg={msg}
									currentUserId={user?._id}
									partnerName={partner?.name}
									continuesGroup={continuesGroup}
									highlighted={highlightedId === msg._id}
									onReply={selectReply}
									onRetry={retry}
									onJumpToMessage={jumpToMessage}
									registerElement={registerMessageElement}
								/>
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
				{replyingTo && (
					<QuotedReplyPreview
						reply={toReplyPreview(replyingTo)}
						senderLabel={replyingTo.sender === user?._id ? 'You' : partner?.name || 'User'}
						variant='composer'
						onCancel={cancelReply}
					/>
				)}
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
					onKeyDown={(e) => {
						if (e.key === 'Escape' && replyingTo) {
							e.preventDefault();
							cancelReply();
						}
					}}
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
