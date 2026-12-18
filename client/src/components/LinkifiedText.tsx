import { splitLinks } from '~/utils/links';

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const renderHighlighted = (text: string, highlight: string, keyPrefix: string) => {
	const needle = highlight.trim();
	if (!needle) return text;
	const parts = text.split(new RegExp(`(${escape(needle)})`, 'ig'));
	return parts.map((part, i) =>
		part.toLowerCase() === needle.toLowerCase() ? (
			<mark key={`${keyPrefix}-${i}`} className="rounded-[2px] bg-yellow-300 px-0.5 text-inherit">
				{part}
			</mark>
		) : (
			<span key={`${keyPrefix}-${i}`}>{part}</span>
		)
	);
};

/** Message text with its links clickable (opens in a new tab). `highlight` marks matching text (B5 search). */
const LinkifiedText = ({
	text,
	className,
	highlight,
}: {
	text: string;
	className?: string;
	highlight?: string;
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
					{renderHighlighted(part.text, highlight || '', `l${i}`)}
				</a>
			) : (
				<span key={i}>{renderHighlighted(part.text, highlight || '', `t${i}`)}</span>
			)
		)}
	</span>
);

export default LinkifiedText;
