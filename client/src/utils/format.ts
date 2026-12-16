const DAY = 24 * 60 * 60 * 1000;
const startOfToday = () => {
	const now = new Date();
	return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
};

export const formatClock = (date: string | Date) => new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

type DayBucket = 'today' | 'yesterday' | 'week' | 'older';

const dayBucket = (d: Date): DayBucket => {
	const t = d.getTime();
	const today = startOfToday();
	if (t >= today) return 'today';
	if (t >= today - DAY) return 'yesterday';
	if (t >= today - 6 * DAY) return 'week';
	return 'older';
};

const formatWeekday = (d: Date) => d.toLocaleDateString([], { weekday: 'long' });
const formatShortDate = (d: Date) => d.toLocaleDateString([], { day: '2-digit', month: '2-digit', year: '2-digit' });

/** Time shown in the chat list: the clock today, "Yesterday", the weekday this week, else the date */
export const formatListTime = (date?: string | Date) => {
	if (!date) return '';
	const d = new Date(date);
	if (Number.isNaN(d.getTime())) return '';
	switch (dayBucket(d)) {
		case 'today':
			return formatClock(d);
		case 'yesterday':
			return 'Yesterday';
		case 'week':
			return formatWeekday(d);
		case 'older':
			return formatShortDate(d);
	}
};

/** Status line under the partner's name when offline, using the same date wording as the chat list */
export const formatLastSeen = (date?: string | Date | null) => {
	if (!date) return '';
	const d = new Date(date);
	if (Number.isNaN(d.getTime())) return '';
	const time = formatClock(d);
	switch (dayBucket(d)) {
		case 'today':
			return `last seen today at ${time}`;
		case 'yesterday':
			return `last seen yesterday at ${time}`;
		case 'week':
			return `last seen ${formatWeekday(d)} at ${time}`;
		case 'older':
			return `last seen on ${formatShortDate(d)} at ${time}`;
	}
};

/** The label of a day separator inside a conversation */
export const formatDayLabel = (date: string | Date) => {
	const d = new Date(date);
	switch (dayBucket(d)) {
		case 'today':
			return 'Today';
		case 'yesterday':
			return 'Yesterday';
		case 'week':
			return formatWeekday(d);
		case 'older':
			return d.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
	}
};

export const formatBytes = (bytes = 0) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export const initials = (name = '') =>
	name
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((w) => w[0]!.toUpperCase())
		.join('') || '?';
