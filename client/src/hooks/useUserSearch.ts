import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api, errorMessage } from '~/lib/api';
import type { User } from '~/types';

/** Debounced user search for chat creation and group member pickers */
export const useUserSearch = (search: string, enabled = true) => {
	const [users, setUsers] = useState<User[]>([]);
	const [loading, setLoading] = useState(enabled);

	useEffect(() => {
		if (!enabled) return;
		setLoading(true);
		const t = setTimeout(() => {
			api
				.get('/users', { params: { search } })
				.then(({ data }) => setUsers(data.users as User[]))
				.catch((err) => toast.error(errorMessage(err)))
				.finally(() => setLoading(false));
		}, 250);
		return () => clearTimeout(t);
	}, [search, enabled]);

	return { users, loading };
};
