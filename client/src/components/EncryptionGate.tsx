import { Loader2, Lock } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useAuth } from '~/context/AuthContext';
import { useE2EE } from '~/context/E2EEContext';
import { MIN_PASSPHRASE_LENGTH } from '~/crypto/e2ee';
import { errorMessage } from '~/lib/api';

const field = 'h-11 w-full rounded-lg border border-gray-200 px-3 text-[15px] outline-none focus:border-purple-300 focus:ring-2 focus:ring-purple-100';
const primary = 'flex w-full items-center justify-center gap-2 rounded-full bg-[#641368] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#7a1a7e] disabled:opacity-50';
const link = 'text-sm font-medium text-[#641368] underline-offset-2 hover:underline';

const Screen = ({ title, children }: { title: string; children: ReactNode }) => {
	const { logout } = useAuth();
	return (
		<div className='flex h-full items-center justify-center bg-gradient-to-b from-purple-50 to-white p-4'>
			<div className='w-full max-w-md rounded-2xl border border-purple-100 bg-white p-6 shadow-sm'>
				<div className='mb-4 flex items-center gap-3'>
					<span className='flex h-10 w-10 items-center justify-center rounded-full bg-purple-100 text-[#641368]'>
						<Lock size={20} />
					</span>
					<h1 className='text-xl font-bold text-[#641368]'>{title}</h1>
				</div>
				{children}
				<button type='button' onClick={logout} className='mt-5 block w-full text-center text-sm text-gray-500 hover:text-gray-700'>
					Log out
				</button>
			</div>
		</div>
	);
};

/** A passphrase and its confirmation, used to protect a key backup */
export const PassphraseFields = ({ onSubmit, label, busy, children }: { onSubmit: (passphrase: string) => void; label: string; busy: boolean; children?: ReactNode }) => {
	const [passphrase, setPassphrase] = useState('');
	const [again, setAgain] = useState('');
	const problem = passphrase.length < MIN_PASSPHRASE_LENGTH ? `At least ${MIN_PASSPHRASE_LENGTH} characters` : passphrase !== again ? 'The two do not match' : null;
	const submit = (e: FormEvent) => {
		e.preventDefault();
		if (!problem) onSubmit(passphrase);
	};
	return (
		<form onSubmit={submit} className='space-y-3'>
			<input type='password' autoFocus autoComplete='new-password' value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder='Recovery passphrase' aria-label='Recovery passphrase' className={field} />
			<input type='password' autoComplete='new-password' value={again} onChange={(e) => setAgain(e.target.value)} placeholder='Repeat the passphrase' aria-label='Repeat the passphrase' className={field} />
			<p className='min-h-4 text-xs text-gray-500'>{passphrase || again ? problem : ''}</p>
			<button type='submit' disabled={!!problem || busy} className={primary}>
				{busy && <Loader2 size={16} className='animate-spin' />}
				{label}
			</button>
			{children}
		</form>
	);
};

const PassphraseAdvice = () => (
	<p className='mb-4 text-sm leading-relaxed text-gray-600'>
		Your messages are end-to-end encrypted: only you and the people in the chat can read them, not even the server. A <b>recovery passphrase</b> lets you get your key back on a new phone or computer. We never see it, so <b>if you forget it, nobody can recover your old messages</b>.
	</p>
);

/** Shows the app only once this person's encryption key is ready on this device */
export const EncryptionGate = ({ children }: { children: ReactNode }) => {
	const { status, canRestore, error, setup, restore, reset } = useE2EE();
	const [busy, setBusy] = useState(false);
	const [passphrase, setPassphrase] = useState('');
	const [wrong, setWrong] = useState(false);
	const [resetting, setResetting] = useState(false);

	const run = async (task: () => Promise<unknown>) => {
		setBusy(true);
		try {
			await task();
		} catch (err) {
			toast.error(errorMessage(err));
		} finally {
			setBusy(false);
		}
	};

	if (status === 'ready') return <>{children}</>;
	if (status === 'loading')
		return (
			<div className='flex h-full items-center justify-center'>
				<Loader2 className='animate-spin text-purple-500' />
			</div>
		);
	if (status === 'error')
		return (
			<Screen title='Encryption'>
				<p className='text-sm text-gray-600'>{error}</p>
				<button type='button' onClick={() => window.location.reload()} className={`${primary} mt-4`}>
					Reload
				</button>
			</Screen>
		);

	if (status === 'setup')
		return (
			<Screen title='Protect your messages'>
				<PassphraseAdvice />
				<PassphraseFields label='Create my keys' busy={busy} onSubmit={(p) => run(() => setup(p))}>
					<button type='button' disabled={busy} onClick={() => run(() => setup(null))} className={`${link} block w-full text-center`}>
						Continue without a backup
					</button>
					<p className='text-center text-xs text-gray-500'>Without a backup, losing this browser's data means losing your old messages.</p>
				</PassphraseFields>
			</Screen>
		);

	// status === 'restore'
	const resetScreen = resetting || !canRestore;
	return (
		<Screen title={resetScreen ? 'Start over with new keys' : 'Welcome back'}>
			{resetScreen ? (
				<div className='space-y-3'>
					<p className='text-sm leading-relaxed text-gray-600'>
						{canRestore ? 'If you cannot remember your recovery passphrase, you can make new keys.' : "Your encryption key is not on this device and you did not make a backup."} <b>Messages from before will stay locked for you.</b> People in your chats will share the current key with you the next time they open the chat, so you can read new messages and the ones sent under it.
					</p>
					<PassphraseFields label='Make new keys' busy={busy} onSubmit={(p) => run(() => reset(p))}>
						<button type='button' disabled={busy} onClick={() => run(() => reset(null))} className={`${link} block w-full text-center`}>
							Make new keys without a backup
						</button>
					</PassphraseFields>
					{canRestore && (
						<button type='button' onClick={() => setResetting(false)} className={`${link} block w-full text-center`}>
							Back
						</button>
					)}
				</div>
			) : (
				<form
					className='space-y-3'
					onSubmit={(e) => {
						e.preventDefault();
						run(async () => setWrong(!(await restore(passphrase))));
					}}
				>
					<p className='text-sm leading-relaxed text-gray-600'>This device does not have your encryption key yet. Enter your recovery passphrase to restore it.</p>
					<input type='password' autoFocus value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder='Recovery passphrase' aria-label='Recovery passphrase' className={field} />
					{wrong && <p className='text-sm text-red-600'>That passphrase does not open your key.</p>}
					<button type='submit' disabled={!passphrase || busy} className={primary}>
						{busy && <Loader2 size={16} className='animate-spin' />}
						Restore my keys
					</button>
					<button type='button' onClick={() => setResetting(true)} className={`${link} block w-full text-center`}>
						I forgot my passphrase
					</button>
				</form>
			)}
		</Screen>
	);
};
