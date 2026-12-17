import { Check, Loader2, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { User } from '~/types';

interface PeoplePickerProps {
	selected: Map<string, User>;
	onToggle: (person: User) => void;
	/** people who must not be offered (already in the group) */
	exclude?: string[];
}

/** Search people by name (or exact email) and tick any number of them. The parent keeps the selection. */
export const PeoplePicker = ({ selected, onToggle, exclude = [] }: PeoplePickerProps) => {
	const [search, setSearch] = useState('');
	const [people, setPeople] = useState<User[]>([]);
	const [loading, setLoading] = useState(true);

	// search as you type, after a short pause
	useEffect(() => {
		setLoading(true);
		const t = setTimeout(() => {
			api
				.get('/users', { params: { search } })
				.then(({ data }) => setPeople(data.users))
				.catch((err) => toast.error(errorMessage(err)))
				.finally(() => setLoading(false));
		}, 250);
		return () => clearTimeout(t);
	}, [search]);

	const shown = people.filter((p) => !exclude.includes(p._id));

	return (
		<>
			<div className='px-4 pb-2'>
				<label className='flex h-10 items-center gap-3 rounded-full bg-gray-100 px-4 text-gray-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-purple-200'>
					<Search size={18} />
					<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder='Search by name or exact email' aria-label='Search people' className='min-w-0 flex-1 bg-transparent text-[15px] text-gray-900 outline-none placeholder:text-gray-500' />
				</label>
			</div>
			<ul className='min-h-[120px] flex-1 overflow-y-auto pb-2 [scrollbar-width:thin]'>
				{loading ? (
					<li className='flex justify-center py-8'>
						<Loader2 className='animate-spin text-purple-500' />
					</li>
				) : shown.length === 0 ? (
					<li className='px-6 py-8 text-center text-sm text-gray-500'>Nobody found</li>
				) : (
					shown.map((p) => {
						const on = selected.has(p._id);
						return (
							<li key={p._id}>
								<button type='button' role='checkbox' aria-checked={on} onClick={() => onToggle(p)} className='flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-gray-50'>
									<img src={p.avatarUrl ? fileUrl(p.avatarUrl) : '/assets/person.jpg'} alt='' className='h-11 w-11 shrink-0 rounded-full object-cover' />
									<span className='min-w-0 flex-1'>
										<span className='block truncate text-[16px] font-medium capitalize text-gray-900'>{p.name}</span>
										<span className='block truncate text-sm text-gray-500'>{p.about}</span>
									</span>
									<span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${on ? 'border-[#641368] bg-[#641368] text-white' : 'border-gray-300'}`}>{on && <Check size={14} />}</span>
								</button>
							</li>
						);
					})
				)}
			</ul>
		</>
	);
};

/** Toggles a person in a selection (a new Map, so React sees the change) */
export const toggled = (selected: Map<string, User>, person: User) => {
	const next = new Map(selected);
	if (next.has(person._id)) next.delete(person._id);
	else next.set(person._id, person);
	return next;
};
