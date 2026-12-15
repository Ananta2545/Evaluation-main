import { Fragment } from 'react';
import { splitLinks } from '~/utils/links';

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const renderHighlighted = (text: string, query?: string, active?: boolean) => {
	const q = query?.trim();
	if (!q) return text;
	const parts = text.split(new RegExp(`(${escapeRegExp(q)})`, 'gi'));
	const markClass = active
		? 'rounded bg-amber-300 px-0.5 text-gray-950'
		: 'rounded bg-yellow-200/90 px-0.5 text-gray-900';
	return parts.map((chunk, idx) =>
		idx % 2 === 1 ? (
			<mark key={idx} className={markClass}>
				{chunk}
			</mark>
		) : (
			<Fragment key={idx}>{chunk}</Fragment>
		)
	);
};

/** Message text with its links clickable (opens in a new tab) and optional search-term highlighting */
const LinkifiedText = ({
	text,
	className,
	highlight,
	activeHighlight,
}: {
	text: string;
	className?: string;
	highlight?: string;
	activeHighlight?: boolean;
}) => (
	<span className={className}>
		{splitLinks(text).map((part, i) =>
			part.href ? (
				<a
					key={i}
					href={part.href}
					target='_blank'
					rel='noopener noreferrer'
					className='text-blue-600 underline underline-offset-2 break-all hover:text-blue-800'
					onClick={(e) => e.stopPropagation()}
				>
					{renderHighlighted(part.text, highlight, activeHighlight)}
				</a>
			) : (
				<span key={i}>{renderHighlighted(part.text, highlight, activeHighlight)}</span>
			)
		)}
	</span>
);

export default LinkifiedText;
