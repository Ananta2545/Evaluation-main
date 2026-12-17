import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';

const HOLD_MS = 450;
const MOVE_TOLERANCE_PX = 10;

/** Touch-and-hold. Moving the finger (scrolling) cancels, and the tap that ends a long press does not open links. */
export const useLongPress = (onLongPress: () => void) => {
	const timer = useRef<ReturnType<typeof setTimeout>>();
	const start = useRef({ x: 0, y: 0 });
	const touching = useRef(false);
	const fired = useRef(false);
	const cancel = () => clearTimeout(timer.current);
	useEffect(() => cancel, []);

	return {
		onPointerDown: (e: PointerEvent) => {
			fired.current = false;
			touching.current = e.pointerType !== 'mouse';
			if (!touching.current) return;
			start.current = { x: e.clientX, y: e.clientY };
			cancel();
			timer.current = setTimeout(() => {
				fired.current = true;
				onLongPress();
			}, HOLD_MS);
		},
		onPointerMove: (e: PointerEvent) => {
			if (Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > MOVE_TOLERANCE_PX) cancel();
		},
		onPointerUp: cancel,
		onPointerCancel: cancel,
		onClickCapture: (e: MouseEvent) => {
			if (!fired.current) return;
			e.preventDefault();
			e.stopPropagation();
		},
		onContextMenu: (e: MouseEvent) => {
			if (touching.current) e.preventDefault();
		},
	};
};
