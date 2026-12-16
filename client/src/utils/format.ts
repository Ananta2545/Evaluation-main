// Compare local calendar days, including days with a daylight saving change.
const dayLabel = (d: Date, longDate = false) => {
	const now = new Date();
	const midnight = (daysAgo: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo);
	if (d >= midnight(0)) return 'Today';
	if (d >= midnight(1)) return 'Yesterday';
	if (d >= midnight(6)) return d.toLocaleDateString([], { weekday: 'long' });
	return d.toLocaleDateString([], longDate
		? { day: 'numeric', month: 'long', year: 'numeric' }
		: { day: '2-digit', month: '2-digit', year: '2-digit' });
};

export const formatClock = (date: string | Date) => new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Time shown in the chat list: the clock today, "Yesterday", the weekday this week, else the date */
export const formatListTime = (date?: string | Date) => {
	if (!date) return '';
	const d = new Date(date);
	const day = dayLabel(d);
	return day === 'Today' ? formatClock(d) : day;
};

/** The label of a day separator inside a conversation */
export const formatDayLabel = (date: string | Date) => dayLabel(new Date(date), true);

export const formatLastSeen = (date?: string | null) => {
	if (!date) return 'Offline';
	const d = new Date(date);
	if (Number.isNaN(d.getTime())) return 'Offline';
	const day = dayLabel(d);
	const when = day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : day;
	return `last seen ${when} at ${formatClock(d)}`;
};

export const formatBytes = (bytes = 0) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export const initials = (name = '') =>
	name
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((w) => w[0]!.toUpperCase())
		.join('') || '?';
