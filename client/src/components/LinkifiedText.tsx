import { splitLinks } from '~/utils/links';

/** Message text with its links clickable (opens in a new tab) */
const LinkifiedText = ({ text, className, highlight }: { text: string; className?: string; highlight?: string }) => (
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
					{part.text}
				</a>
			) : (
				<span key={i}>{highlight ? part.text.split(new RegExp(`(${highlight.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig')).map((piece, j) => piece.toLowerCase() === highlight.toLowerCase() ? <mark key={j} className='rounded bg-yellow-200 px-0.5'>{piece}</mark> : piece) : part.text}</span>
			)
		)}
	</span>
);

export default LinkifiedText;
