/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A card that can be moved by dragging it anywhere but on its buttons, links and fields (a tutorial's step, in the project window and
// in the twin's): put where the person wants it, and kept there, inside the window. `onMove({ left, top })` is told where it goes;
// the caller places it, so that a card it places by itself otherwise (src/renderer/tour.mjs) stops doing so once it is dragged.

const interactive = 'button, a, input, select, textarea, summary, label, [role="button"], [contenteditable="true"]';

export function draggableCard(card, { onMove = ({ left, top }) => Object.assign(card.style, { left: `${left}px`, top: `${top}px`, right: 'auto', bottom: 'auto' }) } = {}) {
    card.classList.add('draggableCard');
    const inside = (left, top, rect) => ({
        left: Math.min(Math.max(0, left), Math.max(0, window.innerWidth - rect.width)),
        top: Math.min(Math.max(0, top), Math.max(0, window.innerHeight - rect.height))
    });
    let placed = null;
    card.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || event.target.closest(interactive)) return;
        const rect = card.getBoundingClientRect();
        const offset = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        const start = { x: event.clientX, y: event.clientY };
        let moving = false;
        const move = (moved) => {
            // A click is not a drag: it starts once the pointer has gone a few pixels.
            if (!moving && Math.hypot(moved.clientX - start.x, moved.clientY - start.y) < 4) return;
            moving = true;
            card.classList.add('dragging');
            placed = inside(moved.clientX - offset.x, moved.clientY - offset.y, rect);
            onMove(placed);
        };
        const stop = () => {
            card.classList.remove('dragging');
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', stop);
            window.removeEventListener('pointercancel', stop);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', stop);
        window.addEventListener('pointercancel', stop);
        event.preventDefault();
    });
    // A window made smaller keeps a card that was put somewhere inside it.
    window.addEventListener('resize', () => {
        if (!placed || !card.getClientRects().length) return;
        placed = inside(placed.left, placed.top, card.getBoundingClientRect());
        onMove(placed);
    });
    return { forget: () => { placed = null; } };
}
