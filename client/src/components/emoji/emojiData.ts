export interface EmojiCategory {
	id: string;
	label: string;
	icon: string;
	emojis: string[];
}

// Space-separated on purpose: many emojis are several code points, so splitting by character would break them
const category = (id: string, label: string, icon: string, list: string): EmojiCategory => ({ id, label, icon, emojis: list.split(' ') });

export const EMOJI_CATEGORIES: EmojiCategory[] = [
	category('smileys', 'Smileys', '😀', '😀 😃 😄 😁 😆 😅 😂 🤣 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😋 😜 🤪 🤔 🤫 😐 😏 🙄 😴 😎 🥳 😢 😭 😡 😱'),
	category('gestures', 'Gestures', '👍', '👍 👎 👌 🤌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 👋 🤝 👏 🙌 👐 🤲 🙏 💪 ✊ 👊 🤛 🤜 ✍️ 🫶 👀'),
	category('animals', 'Animals and nature', '🐶', '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🦆 🦉 🦄 🐝 🦋 🐢 🐬 🐳 🌸 🌹 🌻 🌳 🌈 ⭐'),
	category('food', 'Food and drink', '🍕', '🍎 🍌 🍉 🍇 🍓 🥭 🍍 🥑 🍅 🌽 🥕 🍞 🧀 🍳 🥞 🍔 🍟 🍕 🌮 🥗 🍜 🍛 🍚 🍣 🍦 🍩 🍪 🎂 🍫 ☕ 🍵 🥤'),
	category('activities', 'Activities and travel', '⚽', '⚽ 🏀 🏏 🎾 🏐 🏓 🏸 🥊 🎯 🎮 🎲 ♟️ 🎨 🎬 🎤 🎧 🎸 🥁 🏆 🥇 🚗 🚕 🚌 🚲 🏍️ ✈️ 🚀 🚆 🚢 🏠 🏖️ ⛰️'),
	category('symbols', 'Objects and symbols', '❤️', '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💕 💯 ✅ ❌ ❓ ❗ ⚠️ 🔥 ✨ 🎉 🎁 🎈 💡 📌 📎 📅 📞 💻 📱 🔒 🔑 ⏰ 💰'),
];
