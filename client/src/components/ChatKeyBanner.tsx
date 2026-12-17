import { Lock, ShieldAlert } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '~/components/ui/dialog';
import { useE2EE, type useChatKeys } from '~/context/E2EEContext';
import type { ChatSummary } from '~/types';

const nameOf = (chat: ChatSummary, userId: string) => (chat.isGroup ? chat.members?.find((m) => m._id === userId)?.name : chat.partner?._id === userId ? chat.partner.name : undefined) || 'Someone';

/** Security codes: two people compare theirs (in person or by phone) to be sure nobody swapped a key in between */
export const SecurityCodeDialog = ({ chat, fingerprints, onClose }: { chat: ChatSummary; fingerprints: Record<string, string>; onClose: () => void }) => {
	const { myFingerprint } = useE2EE();
	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className='max-h-[85dvh] overflow-y-auto rounded-2xl border-purple-100 sm:max-w-md'>
				<DialogTitle className='flex items-center gap-2 text-xl font-bold text-[#641368]'>
					<Lock size={20} /> Encrypted chat
				</DialogTitle>
				<DialogDescription className='text-sm leading-relaxed text-gray-600'>Messages and calls here are end-to-end encrypted: only the people in this chat can read them. To check that nobody is in the middle, compare a security code with the person: it must be the same on both devices. (Files you send are not encrypted yet.)</DialogDescription>
				<ul className='space-y-3'>
					{Object.entries(fingerprints).map(([userId, code]) => (
						<li key={userId}>
							<p className='text-sm font-medium capitalize text-gray-900'>{nameOf(chat, userId)}</p>
							<p className='font-mono text-xs tracking-wide text-gray-600'>{code}</p>
						</li>
					))}
				</ul>
				{myFingerprint && (
					<div className='border-t border-gray-100 pt-3'>
						<p className='text-sm font-medium text-gray-900'>Your code</p>
						<p className='font-mono text-xs tracking-wide text-gray-600'>{myFingerprint}</p>
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
};

/** Above the messages: says when a chat cannot be used yet, or when someone's security code changed */
export const ChatKeyBanner = ({ chat, keys: { status, reason, changed, accept }, onShowCodes }: { chat: ChatSummary; keys: ReturnType<typeof useChatKeys>; onShowCodes: () => void }) => {
	if (status === 'loading') return null;
	const people = changed.map((id) => nameOf(chat, id)).join(', ');
	if (changed.length)
		return (
			<div className='flex items-center gap-2 bg-amber-50 px-4 py-2 text-xs text-amber-900' role='alert'>
				<ShieldAlert size={16} className='shrink-0' />
				<span className='min-w-0 flex-1'>
					The security code of <b>{people}</b> changed (a new phone, or reinstalled the app). Check it with them if you can; until you accept, nothing new is shared with them.
				</span>
				<button type='button' onClick={onShowCodes} className='shrink-0 font-semibold underline'>
					Codes
				</button>
				{changed.map((id) => (
					<button key={id} type='button' onClick={() => accept(id)} className='shrink-0 rounded-full bg-amber-200 px-3 py-1 font-semibold'>
						Accept{changed.length > 1 ? ` ${nameOf(chat, id).split(' ')[0]}` : ''}
					</button>
				))}
			</div>
		);
	if (reason === 'waiting')
		return <div className='bg-purple-50 px-4 py-2 text-center text-xs text-gray-600'>Waiting for someone in this chat to open it and share the key with you. You can't read or send messages until they do.</div>;
	if (reason === 'setting-up') return <div className='bg-purple-50 px-4 py-2 text-center text-xs text-gray-600'>Setting up encryption for this chat…</div>;
	return (
		<button type='button' onClick={onShowCodes} className='flex w-full items-center justify-center gap-1.5 bg-purple-50/60 px-4 py-1 text-[11px] text-gray-500 hover:bg-purple-50'>
			<Lock size={11} /> Messages are end-to-end encrypted
		</button>
	);
};
