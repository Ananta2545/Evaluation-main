import data from '@emoji-mart/data';
import Picker from '@emoji-mart/react';

/**
 * Full WhatsApp-style emoji browser: search, recents, categories, keyboard
 * navigation. Lazy-loaded so the ~1MB emoji index never touches the main bundle.
 */
const EmojiMartPanel = ({ onPick }: { onPick: (emoji: string) => void }) => (
	<Picker
		data={data}
		onEmojiSelect={(e: { native?: string }) => {
			if (e.native) onPick(e.native);
		}}
		theme='light'
		set='native'
		previewPosition='none'
		skinTonePosition='none'
		navPosition='top'
		perLine={9}
		maxFrequentRows={2}
		autoFocus
	/>
);


export default EmojiMartPanel;
