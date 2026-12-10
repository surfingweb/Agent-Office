// "Reduce motion" from the operating system: shaking, flashing and spinning alarms become a
// steady colour. Read live (the setting can change while the page is open); safe outside a browser.
const mq = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;
export const reducedMotion = () => !!mq?.matches;
