/** Puts `insert` where the cursor is (replacing any selected text) and says where the cursor belongs afterwards */
export const insertAtCursor = (value: string, insert: string, start: number, end: number) => ({
	value: value.slice(0, start) + insert + value.slice(end),
	cursor: start + insert.length,
});
