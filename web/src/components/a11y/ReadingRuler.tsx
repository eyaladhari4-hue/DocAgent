import { useEffect, useRef } from 'react';

export function ReadingRuler() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    let y = window.innerHeight / 2;
    const place = () => {
      frame = 0;
      if (ref.current) ref.current.style.top = `${Math.round(y - ref.current.offsetHeight / 2)}px`;
    };
    const move = (clientY: number) => {
      y = clientY;
      if (!frame) frame = requestAnimationFrame(place);
    };
    const onPointer = (e: PointerEvent) => move(e.clientY);
    const onTouch = (e: TouchEvent) => {
      if (e.touches[0]) move(e.touches[0].clientY);
    };
    place();
    window.addEventListener('pointermove', onPointer, { passive: true });
    window.addEventListener('touchmove', onTouch, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onPointer);
      window.removeEventListener('touchmove', onTouch);
    };
  }, []);

  return <div ref={ref} className="a11y-ruler" aria-hidden="true" data-a11y-skip />;
}
