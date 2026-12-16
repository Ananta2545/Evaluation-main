const DAY = 24 * 60 * 60 * 1000;
const startOfToday = () => {
	const now = new Date();
	return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
};

export const formatClock = (date: string | Date) => new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Time shown in the chat list: the clock today, "Yesterday", the weekday this week, else the date */
export const formatListTime = (date?: string | Date) => {
	if (!date) return '';
	const d = new Date(date);
	const today = startOfToday();
	if (d.getTime() >= today) return formatClock(d);
	if (d.getTime() >= today - DAY) return 'Yesterday';
	if (d.getTime() >= today - 6 * DAY) return d.toLocaleDateString([], { weekday: 'long' });
	return d.toLocaleDateString([], { day: '2-digit', month: '2-digit', year: '2-digit' });
};

/** The label of a day separator inside a conversation */
export const formatDayLabel = (date: string | Date) => {
	const d = new Date(date);
	const today = startOfToday();
	if (d.getTime() >= today) return 'Today';
	if (d.getTime() >= today - DAY) return 'Yesterday';
	if (d.getTime() >= today - 6 * DAY) return d.toLocaleDateString([], { weekday: 'long' });
	return d.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
};

/** Last-seen label for chat header (same day wording as chat list). */
export const formatLastSeen = (date?: string | Date | null) => {
	if (!date) return '';
	const d = new Date(date);
	if (Number.isNaN(d.getTime())) return '';
	const today = startOfToday();
	const time = formatClock(d);
	if (d.getTime() >= today) return `last seen today at ${time}`;
	if (d.getTime() >= today - DAY) return `last seen yesterday at ${time}`;
	if (d.getTime() >= today - 6 * DAY) return `last seen ${d.toLocaleDateString([], { weekday: 'long' }).toLowerCase()} at ${time}`;
	return `last seen ${d.toLocaleDateString([], { day: '2-digit', month: '2-digit', year: '2-digit' })} at ${time}`;
};

export const formatBytes = (bytes = 0) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export const initials = (name = '') =>
	name
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((w) => w[0]!.toUpperCase())
		.join('') || '?';
