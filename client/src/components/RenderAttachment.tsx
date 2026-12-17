/* eslint-disable jsx-a11y/media-has-caption */
import { useEffect, useRef, useState } from 'react';
import { FileText, Download, MoreVertical, Pause, Play } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';

interface RenderAttachmentProps {
	file: 'video' | 'image' | 'audio' | 'document' | 'file' | string;
	url: string;
	/** original file name, when the server kept it */
	name?: string;
}

/**
 * Chrome's MediaRecorder writes WebM without a duration, so a voice note shows 0:00 until it has played through.
 * Seeking far past the end once makes the browser work the real duration out; then go back to the start.
 */
const SPEEDS = [1, 1.5, 2];
const WAVEFORM_BARS = 40;

const savedTimeKey = (url: string) => `vedaz-audio-time:${url}`;
const readSavedTime = (url: string) => {
	try { return Number(localStorage.getItem(savedTimeKey(url))) || 0; } catch { return 0; }
};

const Waveform = ({ progress, seed }: { progress: number; seed: string }) => {
	// Stable pseudo-random heights make a lightweight visual waveform without decoding every audio format.
	let value = 0;
	for (const char of seed) value = (value * 31 + char.charCodeAt(0)) >>> 0;
	const bars = Array.from({ length: WAVEFORM_BARS }, () => {
		value = (value * 1664525 + 1013904223) >>> 0;
		return 0.2 + ((value >>> 8) % 81) / 100;
	});
	const activeBars = Math.round(progress * WAVEFORM_BARS);
	return (
		<div className='flex h-8 min-w-0 flex-1 items-center gap-[2px]' aria-hidden='true'>
			{bars.map((height, index) => (
				<span key={index} className={`w-[2px] flex-1 rounded-full ${index < activeBars ? 'bg-[#641368]' : 'bg-gray-300'}`} style={{ height: `${height * 100}%` }} />
			))}
		</div>
	);
};

const formatTime = (seconds: number) => {
	if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
	const whole = Math.floor(seconds);
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

const AudioPlayer = ({ url }: { url: string }) => {
	const ref = useRef<HTMLAudioElement>(null);
	const fixingRef = useRef(false);
	const [playing, setPlaying] = useState(false);
	const [current, setCurrent] = useState(0);
	const [duration, setDuration] = useState(0);
	const [speed, setSpeed] = useState(1);

	useEffect(() => {
		const audio = ref.current;
		if (!audio) return;
		const readDuration = () => {
			if (Number.isFinite(audio.duration)) {
				setDuration(audio.duration);
				if (fixingRef.current) {
					fixingRef.current = false;
					audio.currentTime = 0;
					setCurrent(0);
				}
			}
		};
		const onMeta = () => {
			if (audio.duration === Infinity || Number.isNaN(audio.duration)) {
				fixingRef.current = true;
				audio.currentTime = 1e101;
			} else {
				readDuration();
			}
		};
		const onTime = () => {
			readDuration();
			if (!fixingRef.current) {
				setCurrent(audio.currentTime);
				try { localStorage.setItem(savedTimeKey(url), String(audio.currentTime)); } catch { /* storage may be unavailable */ }
			}
		};
		const onPlay = () => setPlaying(true);
		const onPause = () => setPlaying(false);
		const onEnded = () => {
			setPlaying(false);
			setCurrent(0);
			try { localStorage.removeItem(savedTimeKey(url)); } catch { /* storage may be unavailable */ }
		};
		const onRestore = () => {
			const saved = readSavedTime(url);
			if (saved > 0 && Number.isFinite(audio.duration) && saved < audio.duration) {
				audio.currentTime = saved;
				setCurrent(saved);
			}
		};
		audio.addEventListener('loadedmetadata', onMeta);
		audio.addEventListener('durationchange', readDuration);
		audio.addEventListener('timeupdate', onTime);
		audio.addEventListener('play', onPlay);
		audio.addEventListener('pause', onPause);
		audio.addEventListener('ended', onEnded);
		audio.addEventListener('loadedmetadata', onRestore);
		return () => {
			audio.removeEventListener('loadedmetadata', onMeta);
			audio.removeEventListener('durationchange', readDuration);
			audio.removeEventListener('timeupdate', onTime);
			audio.removeEventListener('play', onPlay);
			audio.removeEventListener('pause', onPause);
			audio.removeEventListener('ended', onEnded);
			audio.removeEventListener('loadedmetadata', onRestore);
		};
	}, [url]);

	const toggle = () => {
		const audio = ref.current;
		if (!audio) return;
		if (audio.paused) audio.play().catch(() => setPlaying(false));
		else audio.pause();
	};

	const seek = (value: number) => {
		const audio = ref.current;
		if (!audio || !duration) return;
		audio.currentTime = value;
		setCurrent(value);
		try { localStorage.setItem(savedTimeKey(url), String(value)); } catch { /* storage may be unavailable */ }
	};

	const changeSpeed = (value: number) => {
		setSpeed(value);
		if (ref.current) ref.current.playbackRate = value;
	};

	return (
		<div className='flex w-[260px] max-w-full items-center gap-2 rounded-full bg-white/80 px-2 py-1.5'>
			<audio
				ref={ref}
				src={url}
				preload='metadata'
				className='hidden'
			/>
			<button
				type='button'
				onClick={toggle}
				aria-label={playing ? 'Pause' : 'Play'}
				className='flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-[#641368] text-white hover:bg-[#4f0f52]'
			>
				{playing ? <Pause size={14} /> : <Play size={14} className='ml-0.5' />}
			</button>
			<div className='relative min-w-0 flex-1'>
				<Waveform progress={duration ? current / duration : 0} seed={url} />
				<input type='range' min={0} max={duration || 0} step={0.1} value={Math.min(current, duration || 0)} onChange={(e) => seek(Number(e.target.value))} aria-label='Seek' className='absolute inset-0 h-full w-full cursor-pointer opacity-0' />
			</div>
			<span className='flex-shrink-0 text-[11px] tabular-nums text-gray-600'>
				{formatTime(playing || current > 0 ? current : duration)}
			</span>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button
						type='button'
						aria-label='More options'
						className='flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-gray-600 hover:bg-gray-100'
					>
						<MoreVertical size={16} />
					</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent
					align='end'
					className='w-44'
				>
					<DropdownMenuItem asChild>
						<a
							href={url}
							download
							target='_blank'
							rel='noopener noreferrer'
							className='flex cursor-pointer items-center gap-2'
						>
							<Download size={14} />
							Download
						</a>
					</DropdownMenuItem>
					{SPEEDS.map((value) => (
						<DropdownMenuItem
							key={value}
							onSelect={() => changeSpeed(value)}
							className='flex cursor-pointer items-center justify-between'
						>
							<span>Speed {value}x</span>
							{speed === value && <span className='text-[#641368]'>✓</span>}
						</DropdownMenuItem>
					))}
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
};

const extensionOf = (url: string, name?: string) => {
	const source = name || url.split('?')[0];
	const ext = source.includes('.') ? source.split('.').pop() : '';
	return (ext || '').toUpperCase().slice(0, 5);
};

const RenderAttachment = ({ file, url, name }: RenderAttachmentProps) => {
	switch (file) {
		case 'video':
			return (
				<video
					className='w-[240px] max-w-full rounded-lg bg-black'
					src={url}
					preload='metadata'
					controls
					playsInline
				/>
			);

		case 'image':
			return (
				<a
					href={url}
					target='_blank'
					rel='noopener noreferrer'
					className='block'
				>
					<img
						src={url}
						alt={name || 'Attachment'}
						className='max-h-[220px] w-auto max-w-[240px] rounded-lg object-cover'
					/>
				</a>
			);

		case 'audio':
			return <AudioPlayer url={url} />;

		default: {
			const ext = extensionOf(url, name);
			return (
				<a
					href={url}
					target='_blank'
					rel='noopener noreferrer'
					download={name || true}
					className='flex w-[240px] max-w-full items-center gap-3 rounded-lg border border-purple-100 bg-white/80 p-2.5 text-left no-underline hover:bg-purple-50'
				>
					<span className='flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md bg-[#641368] text-white'>
						<FileText size={20} />
					</span>
					<span className='min-w-0 flex-1'>
						<span className='block truncate text-sm font-medium text-gray-900'>{name || (ext ? `${ext} document` : 'Document')}</span>
						<span className='block text-[11px] text-gray-500'>{ext || 'FILE'} · Tap to open</span>
					</span>
					<Download
						size={16}
						className='flex-shrink-0 text-gray-500'
					/>
				</a>
			);
		}
	}
};

export default RenderAttachment;
